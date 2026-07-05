/* =========================================================
   AUDIOSCAPE — shared client-side logic
   All requests go to the backend API (see /backend).
   Replace API_BASE with your production server address.
   ========================================================= */

const API_BASE = window.location.origin.includes('localhost')
  ? 'http://localhost:4000/api'
  : '/api';

/* ---------- Mobile menu ---------- */
document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.querySelector('.nav-toggle');
  const nav = document.querySelector('.nav-links');
  if (toggle && nav) {
    toggle.addEventListener('click', () => nav.classList.toggle('open'));
  }
  renderMiniBars();
  initCatalogFilters();
  initCheckoutPage();
  initAccountPage();
  initAuthForms();
});

/* ---------- Decorative "waveform" bars on covers (generated once) ---------- */
function renderMiniBars() {
  document.querySelectorAll('.mini-bars').forEach(el => {
    const bars = 10;
    for (let i = 0; i < bars; i++) {
      const span = document.createElement('span');
      span.style.height = (10 + Math.random() * 24) + 'px';
      el.appendChild(span);
    }
  });
  document.querySelectorAll('.bars').forEach(el => {
    for (let i = 0; i < 14; i++) {
      const span = document.createElement('span');
      span.style.height = (20 + Math.random() * 60) + '%';
      span.style.animationDelay = (i * 0.08) + 's';
      el.appendChild(span);
    }
  });
  document.querySelectorAll('.wave-divider').forEach(el => {
    for (let i = 0; i < 60; i++) {
      const span = document.createElement('span');
      span.style.height = (4 + Math.random() * 24) + 'px';
      el.appendChild(span);
    }
  });
}

/* =========================================================
   CATALOG — search and filters (catalog.html)
   ========================================================= */
async function fetchBooks(params = {}) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${API_BASE}/books?${qs}`);
  if (!res.ok) throw new Error('Failed to load catalog');
  return res.json();
}

function bookCardHTML(book) {
  return `
    <a class="book-card" href="checkout.html?book=${book.id}">
      <div class="book-cover"><div class="mini-bars"></div></div>
      <div class="book-body">
        <div class="book-title">${book.title}</div>
        <div class="book-author">${book.author}</div>
        <div class="book-meta">
          <span class="book-duration">${book.duration}</span>
          <span class="book-price">$${book.price.toFixed(2)}</span>
        </div>
      </div>
    </a>`;
}

function initCatalogFilters() {
  const grid = document.getElementById('book-grid');
  if (!grid) return; // not the catalog page

  const searchInput = document.getElementById('search-input');
  const chips = document.querySelectorAll('.chip');
  let activeGenre = 'all';

  async function load() {
    grid.innerHTML = '<p>Loading…</p>';
    try {
      const data = await fetchBooks({
        q: searchInput ? searchInput.value : '',
        genre: activeGenre
      });
      grid.innerHTML = data.books.length
        ? data.books.map(bookCardHTML).join('')
        : '<p>No results found. Try a different search.</p>';
    } catch (e) {
      grid.innerHTML = '<p>Could not load the catalog. Please refresh the page.</p>';
    }
  }

  chips.forEach(chip => {
    chip.addEventListener('click', () => {
      chips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      activeGenre = chip.dataset.genre;
      load();
    });
  });

  let debounce;
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(load, 300);
    });
  }

  load();
}

/* =========================================================
   CHECKOUT (checkout.html) + PayPal
   ========================================================= */
function initCheckoutPage() {
  const summaryEl = document.getElementById('order-summary');
  if (!summaryEl) return; // not the checkout page

  const params = new URLSearchParams(window.location.search);
  const bookId = params.get('book');

  let currentBook = null;

  fetchBooks({ id: bookId }).then(data => {
    currentBook = data.books[0];
    if (!currentBook) {
      summaryEl.innerHTML = '<p>Book not found.</p>';
      return;
    }
    summaryEl.innerHTML = `
      <div class="order-line">
        <span class="item-name">${currentBook.title} — ${currentBook.author}</span>
        <span class="item-price">$${currentBook.price.toFixed(2)}</span>
      </div>
      <div class="order-line">
        <span class="item-name">Platform fee</span>
        <span class="item-price">$0.00</span>
      </div>
      <div class="order-line total">
        <span class="item-name">Total</span>
        <span class="item-price">$${currentBook.price.toFixed(2)}</span>
      </div>`;
    renderPayPalButton(currentBook);
  });

  function renderPayPalButton(book) {
    const container = document.getElementById('paypal-button-container');
    if (!container) return;

    // Requires the PayPal SDK to be loaded in <head> of checkout.html:
    // <script src="https://www.paypal.com/sdk/js?client-id=YOUR_CLIENT_ID&currency=USD"></script>
    if (typeof paypal === 'undefined') {
      container.innerHTML = '<p class="form-error" style="display:block">PayPal SDK is not loaded. See the comment in the code.</p>';
      return;
    }

    paypal.Buttons({
      style: { layout: 'vertical', color: 'black', shape: 'rect', label: 'paypal' },

      // 1. Create the order on the SERVER (amount is never taken from the client — prevents price tampering)
      createOrder: async () => {
        const email = document.getElementById('checkout-email').value.trim();
        if (!validateEmail(email)) {
          showFieldError('checkout-email', 'Enter a valid email address');
          return Promise.reject('invalid-email');
        }
        const res = await fetch(`${API_BASE}/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bookId: book.id, email })
        });
        const data = await res.json();
        return data.paypalOrderId;
      },

      // 2. After the buyer approves payment — the server verifies it with PayPal
      onApprove: async (data) => {
        const res = await fetch(`${API_BASE}/orders/${data.orderID}/capture`, {
          method: 'POST'
        });
        const result = await res.json();
        if (result.success) {
          window.location.href = `order-confirmation.html?order=${result.orderId}`;
        } else {
          alert('Payment could not be confirmed. Please try again or contact support.');
        }
      },

      onError: () => {
        alert('Something went wrong during payment. Please try again.');
      }
    }).render('#paypal-button-container');
  }
}

/* =========================================================
   ACCOUNT DASHBOARD (account.html)
   ========================================================= */
function initAccountPage() {
  const tabs = document.querySelectorAll('.account-nav a[data-tab]');
  if (!tabs.length) return;

  tabs.forEach(tab => {
    tab.addEventListener('click', (e) => {
      e.preventDefault();
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('.account-panel').forEach(p => p.style.display = 'none');
      document.getElementById(tab.dataset.tab).style.display = 'block';
    });
  });

  loadLibrary();
}

async function loadLibrary() {
  const list = document.getElementById('library-list');
  if (!list) return;
  try {
    const res = await fetch(`${API_BASE}/me/library`, { credentials: 'include' });
    if (res.status === 401) {
      window.location.href = 'account.html?mode=login';
      return;
    }
    const data = await res.json();
    list.innerHTML = data.items.map(item => `
      <div class="library-item">
        <div class="library-cover"></div>
        <div class="library-info">
          <div class="t">${item.title}</div>
          <div class="a">${item.author} · purchased ${item.purchasedAt}</div>
        </div>
        <span class="badge">Download</span>
        <a class="btn btn-secondary" href="${item.downloadUrl}">Download</a>
      </div>`).join('');
  } catch (e) {
    list.innerHTML = '<p>Could not load your library.</p>';
  }
}

/* =========================================================
   AUTH — sign up / log in / password reset
   ========================================================= */
function initAuthForms() {
  bindForm('login-form', async (payload) => {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error((await res.json()).message || 'Incorrect email or password');
    window.location.href = 'account.html';
  });

  bindForm('register-form', async (payload) => {
    if (payload.password.length < 8) throw new Error('Password must be at least 8 characters');
    const res = await fetch(`${API_BASE}/auth/register`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error((await res.json()).message || 'Could not create your account');
    window.location.href = 'account.html';
  });

  bindForm('reset-form', async (payload) => {
    const res = await fetch(`${API_BASE}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error('Could not send the reset email');
    const note = document.getElementById('reset-note');
    if (note) note.textContent = 'If that email is registered, a reset link has been sent.';
  });
}

function bindForm(id, handler) {
  const form = document.getElementById(id);
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(form).entries());
    const btn = form.querySelector('button[type=submit]');
    const errorEl = form.querySelector('.form-error');
    if (errorEl) errorEl.style.display = 'none';
    btn.disabled = true;
    try {
      await handler(payload);
    } catch (err) {
      if (errorEl) {
        errorEl.textContent = err.message;
        errorEl.style.display = 'block';
      }
    } finally {
      btn.disabled = false;
    }
  });
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function showFieldError(fieldId, message) {
  const field = document.getElementById(fieldId);
  const err = field?.parentElement.querySelector('.form-error');
  if (err) { err.textContent = message; err.style.display = 'block'; }
}
