-- =========================================================
-- AUDIOSCAPE — database schema (PostgreSQL)
-- =========================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Users
CREATE TABLE users (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name           VARCHAR(120) NOT NULL,
  email          VARCHAR(255) UNIQUE NOT NULL,
  password_hash  VARCHAR(255) NOT NULL,   -- bcrypt hash; never store plaintext passwords
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Password reset tokens (single-use, time-limited)
CREATE TABLE password_resets (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(255) NOT NULL,      -- store a hash of the token, so a DB leak alone isn't enough to reset a password
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Book catalog
CREATE TABLE books (
  id            SERIAL PRIMARY KEY,
  title         VARCHAR(255) NOT NULL,
  author        VARCHAR(255) NOT NULL,
  genre         VARCHAR(50) NOT NULL,
  description   TEXT,
  duration_sec  INTEGER NOT NULL,          -- duration in seconds
  price_cents   INTEGER NOT NULL,          -- price in cents — avoids floating point rounding errors
  currency      VARCHAR(3) NOT NULL DEFAULT 'USD',
  cover_url     VARCHAR(500),
  file_key      VARCHAR(500) NOT NULL,     -- object key in Backblaze B2, never exposed to the client directly
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Orders
CREATE TABLE orders (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id            UUID REFERENCES users(id) ON DELETE SET NULL, -- nullable to support guest checkout
  book_id            INTEGER NOT NULL REFERENCES books(id),
  email              VARCHAR(255) NOT NULL,        -- where the download link is sent
  amount_cents       INTEGER NOT NULL,
  currency           VARCHAR(3) NOT NULL DEFAULT 'USD',
  paypal_order_id    VARCHAR(64) UNIQUE NOT NULL,   -- PayPal order ID
  paypal_capture_id  VARCHAR(64),                   -- PayPal capture ID once payment is confirmed
  status             VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending | paid | failed | refunded
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at            TIMESTAMPTZ
);

-- Unique download links (issued after successful payment)
CREATE TABLE download_links (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id    UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  token       VARCHAR(128) UNIQUE NOT NULL,   -- random string, part of the public link
  expires_at  TIMESTAMPTZ NOT NULL,           -- expiry (e.g. 72 hours)
  download_count INTEGER NOT NULL DEFAULT 0,
  max_downloads  INTEGER NOT NULL DEFAULT 5,  -- caps how many times a link can be used
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_orders_email ON orders(email);
CREATE INDEX idx_orders_user ON orders(user_id);
CREATE INDEX idx_download_links_token ON download_links(token);
CREATE INDEX idx_books_genre ON books(genre);
