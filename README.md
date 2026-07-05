# Audioscape — Audiobook Store

A complete plan and working prototype: 5 frontend pages + a backend API (Node.js/Express) + a PostgreSQL schema + PayPal integration + emailed download links.

## Project structure

```
audiobook-site/
├── index.html                 # Homepage
├── catalog.html                # Catalog with search and filters
├── checkout.html               # Checkout + PayPal
├── account.html                # Log in / sign up / password reset / dashboard
├── order-confirmation.html     # Order confirmation + download link
├── assets/
│   ├── css/style.css           # All styling, design tokens, responsiveness
│   └── js/main.js              # Frontend logic, API calls
└── backend/
    ├── server.js               # Express server, all API routes
    ├── paypal.js                # Creating/capturing PayPal orders
    ├── downloads.js             # Generating and validating unique download links
    ├── mailer.js                 # Sending emails (Nodemailer)
    ├── db/schema.sql             # PostgreSQL schema
    ├── db/pool.js                 # Database connection
    ├── package.json
    └── .env.example               # Environment variables
```

## How it works, step by step

1. The **catalog** (`catalog.html`) calls `/api/books` with genre filters and a text search.
2. The buyer lands on **checkout.html?book=ID**. The page fetches the price from the server (never from the URL — so the price can't be tampered with).
3. The buyer enters their email and clicks the PayPal button:
   - `POST /api/orders` creates an order in the DB (`status = pending`) and a corresponding order in PayPal — the amount is taken from the DB.
   - Once the buyer approves payment in the PayPal widget, `POST /api/orders/:id/capture` is called, which confirms the payment **server-side** via the PayPal API.
   - If the payment is confirmed (`status = COMPLETED`), a unique download token (`download_links`) is generated and emailed to the buyer.
4. The buyer lands on **order-confirmation.html**, sees the same link, and can download immediately.
5. The link from the email points to `/api/download/:token` — the server checks its expiry and download-count limit, then returns a **short-lived presigned URL** to the file in Backblaze B2. There's no permanent public URL to the file itself.
6. In the **account dashboard** (`account.html`), every purchased book stays available forever via `/api/me/library`, even after the emailed link expires.

## Why it's built this way

- **The price is always resolved server-side**, never taken from data the browser sends — otherwise a buyer could submit any amount they wanted.
- **Book files are never publicly accessible** — only a presigned URL with a short lifetime (5 minutes), generated after the token is validated.
- **The emailed download link is time- and use-limited** (`download_links.expires_at`, `max_downloads`), but the purchase itself stays in the account dashboard forever.
- **Passwords are hashed with bcrypt** (12 rounds), and password-reset tokens are stored hashed — a database leak alone doesn't grant account access.
- **The JWT lives in an httpOnly cookie**, not localStorage — it's unreadable from JavaScript, which reduces XSS risk.

## Getting it running

### 1. Database
```bash
createdb audioscape
psql audioscape < backend/db/schema.sql
```

### 2. Backend
```bash
cd backend
cp .env.example .env   # fill in real values
npm install
npm run dev
```

### 3. Frontend
The static files (`index.html`, etc.) can be opened directly or served through Nginx or any static host (Netlify, Cloudflare Pages). Don't forget to:
- put your real `client-id` into `<script src="https://www.paypal.com/sdk/js?client-id=...">` in `checkout.html`;
- keep the frontend and backend on the same domain (or subdomains) in production, with CORS configured accordingly.

### 4. SSL
Use HTTPS everywhere in production: a Let's Encrypt certificate behind Nginx/Caddy, or SSL "out of the box" on Vercel/Netlify/Cloudflare. `helmet()` in `server.js` already sets HSTS and other secure headers — they only take real effect once the site is served over HTTPS.

## Before going to production

- [ ] Register an app in the [PayPal Developer Dashboard](https://developer.paypal.com), grab the `client_id`/`secret`, and test in `sandbox` mode first.
- [ ] Create a private (not public) bucket in Backblaze B2, generate an Application Key scoped to just that bucket, and upload your audio files there.
- [ ] Set up transactional email (SendGrid/Mailgun/Postmark) — plain SMTP tends to land in spam.
- [ ] Add a PayPal webhook (`PAYMENT.CAPTURE.COMPLETED`) as a fallback in case `onApprove` never reaches the server (e.g. the buyer's connection drops).
- [ ] Set up database backups and error logging/monitoring (e.g. Sentry).
- [ ] Build a `reset.html` page — a form to set a new password using the token from the email (the `/api/auth/reset-password/confirm` endpoint is already in place).

## Design

The theme is quiet evening listening. The signature accent is a warm amber (#E3A44B, reading-lamp light) on a dark background; the recurring visual motif is an audio waveform — used as the logo, section dividers, and decoration on book covers. Typefaces: Fraunces (headings, literary character) + Inter (interface text) + IBM Plex Mono (prices, duration, technical details).
