const { Pool } = require('pg');

// Parameterized queries (see pool.query(text, params) usage throughout the codebase)
// protect against SQL injection — values are never interpolated into the query string directly.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

module.exports = pool;
