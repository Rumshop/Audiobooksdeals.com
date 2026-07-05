require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');

const pool = require('./db/pool');
const { sendDownloadLinkEmail, sendPasswordResetEmail } = require('./mailer');
const { createDownloadLink, resolveDownloadToken } = require('./downloads');
const { createPayPalOrder, capturePayPalOrder } = require('./paypal');

const app = express();

/* ---------------- Application-level security ---------------- */
app.use(helmet());                 // secure HTTP headers (CSP, HSTS, etc.)
app.use(cors({ origin: process.env.APP_URL, credentials: true }));
app.use(express.json());
app.use(cookieParser());

// Rate limiting — protects sensitive endpoints from brute-force and abuse
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 100 });
app.use('/api', apiLimiter);

/* ---------------- Helpers ---------------- */
function signToken(userId) {
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN });
}

function authRequired(req, res, next) {
  const token = req.cookies.token;
  if (!token) return res.status(401).json({ message: 'You need to log in' });
  try {
    req.userId = jwt.verify(token, process.env.JWT_SECRET).sub;
    next();
  } catch {
    return res.status(401).json({ message: 'Your session has expired' });
  }
}

function setAuthCookie(res, token) {
  res.cookie('token', token, {
    httpOnly: true,          // not accessible from JS — mitigates XSS
    secure: process.env.NODE_ENV === 'production', // HTTPS only in production
    sameSite: 'lax',         // basic CSRF protection
    maxAge: 7 * 24 * 3600 * 1000
  });
}

/* =========================================================
   AUTHENTICATION
   ========================================================= */
app.post('/api/auth/register', authLimiter,
  body('email').isEmail(), body('password').isLength({ min: 8 }), body('name').trim().notEmpty(),
  async (req, res) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ message: 'Please check your details' });
    const { name, email, password } = req.body;
    try {
      const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
      if (existing.rows.length) return res.status(409).json({ message: 'That email is already registered' });

      const hash = await bcrypt.hash(password, 12);
      const { rows } = await pool.query(
        'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id',
        [name, email.toLowerCase(), hash]
      );
      setAuthCookie(res, signToken(rows[0].id));
      res.status(201).json({ ok: true });
    } catch (e) {
      res.status(500).json({ message: 'Server error' });
    }
  });

app.post('/api/auth/login', authLimiter,
  body('email').isEmail(), body('password').notEmpty(),
  async (req, res) => {
    const { email, password } = req.body;
    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]);
    const user = rows[0];
    // Same error message regardless of the cause — avoids revealing whether an email exists
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ message: 'Incorrect email or password' });
    }
    setAuthCookie(res, signToken(user.id));
    res.json({ ok: true });
  });

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ ok: true });
});

app.post('/api/auth/reset-password', authLimiter, body('email').isEmail(), async (req, res) => {
  const { email } = req.body;
  const { rows } = await pool.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
  // Respond 200 even if the user isn't found — prevents enumerating registered emails
  if (rows[0]) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await pool.query(
      `INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')`,
      [rows[0].id, tokenHash]
    );
    await sendPasswordResetEmail({ to: email, resetUrl: `${process.env.APP_URL}/reset.html?token=${rawToken}` });
  }
  res.json({ ok: true });
});

app.post('/api/auth/reset-password/confirm',
  body('token').notEmpty(), body('password').isLength({ min: 8 }),
  async (req, res) => {
    const { token, password } = req.body;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const { rows } = await pool.query(
      `SELECT * FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
      [tokenHash]
    );
    if (!rows[0]) return res.status(400).json({ message: 'This link is invalid or has expired' });

    const hash = await bcrypt.hash(password, 12);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, rows[0].user_id]);
    await pool.query('UPDATE password_resets SET used_at = now() WHERE id = $1', [rows[0].id]);
    res.json({ ok: true });
  });

app.get('/api/me', authRequired, async (req, res) => {
  const { rows } = await pool.query('SELECT id, name, email FROM users WHERE id = $1', [req.userId]);
  if (!rows[0]) return res.status(401).json({ message: 'User not found' });
  res.json(rows[0]);
});

/* =========================================================
   CATALOG
   ========================================================= */
app.get('/api/books', async (req, res) => {
  const { q = '', genre = 'all', id } = req.query;
  let sql = 'SELECT id, title, author, genre, duration_sec, price_cents, currency, cover_url FROM books WHERE 1=1';
  const params = [];

  if (id) { params.push(id); sql += ` AND id = $${params.length}`; }
  if (genre && genre !== 'all') { params.push(genre); sql += ` AND genre = $${params.length}`; }
  if (q) { params.push(`%${q}%`); sql += ` AND (title ILIKE $${params.length} OR author ILIKE $${params.length})`; }

  sql += ' ORDER BY created_at DESC LIMIT 60';
  const { rows } = await pool.query(sql, params);

  const books = rows.map(b => ({
    id: b.id, title: b.title, author: b.author, genre: b.genre,
    duration: formatDuration(b.duration_sec),
    price: b.price_cents / 100
  }));
  res.json({ books });
});

function formatDuration(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${h} hr ${m} min`;
}

/* =========================================================
   ORDERS + PAYPAL
   ========================================================= */

// Step 1: create the order in our DB (status=pending) and in PayPal. Price comes only from the DB.
app.post('/api/orders', body('bookId').isInt(), body('email').isEmail(), async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ message: 'Invalid request data' });
  const { bookId, email } = req.body;

  const { rows } = await pool.query('SELECT id, title, price_cents, currency FROM books WHERE id = $1', [bookId]);
  const book = rows[0];
  if (!book) return res.status(404).json({ message: 'Book not found' });

  const paypalOrderId = await createPayPalOrder({
    amount: book.price_cents / 100,
    currency: book.currency,
    description: book.title
  });

  // Link the order to the signed-in user, if any (optional — guest checkout is allowed)
  let userId = null;
  try { userId = jwt.verify(req.cookies.token, process.env.JWT_SECRET).sub; } catch { /* guest checkout */ }

  await pool.query(
    `INSERT INTO orders (user_id, book_id, email, amount_cents, currency, paypal_order_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, book.id, email.toLowerCase(), book.price_cents, book.currency, paypalOrderId]
  );

  res.json({ paypalOrderId });
});

// Step 2: the buyer approved payment in the PayPal widget — confirm it server-side
app.post('/api/orders/:paypalOrderId/capture', async (req, res) => {
  const { paypalOrderId } = req.params;
  try {
    const capture = await capturePayPalOrder(paypalOrderId);
    if (capture.status !== 'COMPLETED') {
      return res.json({ success: false });
    }

    const { rows } = await pool.query(
      `UPDATE orders SET status = 'paid', paid_at = now(), paypal_capture_id = $1
       WHERE paypal_order_id = $2 RETURNING id, book_id, email`,
      [capture.purchase_units[0].payments.captures[0].id, paypalOrderId]
    );
    const order = rows[0];
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

    // Generate a unique download link and email it to the buyer
    const { publicUrl, expiresAt } = await createDownloadLink(order.id);
    const { rows: bookRows } = await pool.query('SELECT title FROM books WHERE id = $1', [order.book_id]);

    await sendDownloadLinkEmail({
      to: order.email,
      bookTitle: bookRows[0].title,
      downloadUrl: publicUrl,
      expiresAt
    });

    res.json({ success: true, orderId: order.id });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, message: 'Could not confirm the payment' });
  }
});

app.get('/api/orders/:orderId', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT o.id, o.email, b.title AS "bookTitle", dl.token
     FROM orders o
     JOIN books b ON b.id = o.book_id
     LEFT JOIN download_links dl ON dl.order_id = o.id
     WHERE o.id = $1`,
    [req.params.orderId]
  );
  const order = rows[0];
  if (!order) return res.status(404).json({ message: 'Order not found' });
  res.json({
    id: order.id,
    email: order.email,
    bookTitle: order.bookTitle,
    downloadUrl: `/api/download/${order.token}`
  });
});

/* =========================================================
   DOWNLOAD (via the unique token from the email)
   ========================================================= */
app.get('/api/download/:token', async (req, res) => {
  const result = await resolveDownloadToken(req.params.token);
  if (result.error === 'expired') return res.status(410).send('This link has expired. Please check your account.');
  if (result.error === 'limit_reached') return res.status(429).send('Download limit reached for this link.');
  if (result.error) return res.status(404).send('Link not found.');
  res.redirect(result.signedUrl); // temporary presigned URL straight to the file in storage
});

/* =========================================================
   ACCOUNT — user's library
   ========================================================= */
app.get('/api/me/library', authRequired, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT o.id AS order_id, b.title, b.author, o.paid_at, dl.token
     FROM orders o
     JOIN books b ON b.id = o.book_id
     LEFT JOIN download_links dl ON dl.order_id = o.id
     WHERE o.user_id = $1 AND o.status = 'paid'
     ORDER BY o.paid_at DESC`,
    [req.userId]
  );
  res.json({
    items: rows.map(r => ({
      title: r.title,
      author: r.author,
      purchasedAt: new Date(r.paid_at).toLocaleDateString('en-US'),
      downloadUrl: `/api/download/${r.token}`
    }))
  });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Audioscape API listening on port ${PORT}`));
