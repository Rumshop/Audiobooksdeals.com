const crypto = require('crypto');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const pool = require('./db/pool');

// Backblaze B2 speaks the S3-compatible API, so the standard @aws-sdk/client-s3
// works unchanged — only the endpoint/region/credentials differ.
// Find your endpoint and region in B2 → Buckets → your bucket → "Endpoint"
// (e.g. s3.us-west-004.backblazeb2.com → region us-west-004).
const s3 = new S3Client({
  endpoint: `https://${process.env.B2_ENDPOINT}`,
  region: process.env.B2_REGION,
  credentials: {
    accessKeyId: process.env.B2_KEY_ID,        // Application Key ID
    secretAccessKey: process.env.B2_APPLICATION_KEY // Application Key
  },
  forcePathStyle: true // Backblaze B2 requires path-style requests (bucket in the path, not a subdomain)
});

const TTL_HOURS = Number(process.env.DOWNLOAD_LINK_TTL_HOURS || 72);

/**
 * Creates a unique download-link record for an order and returns a public
 * URL like /api/download/:token, which later resolves to a presigned S3/B2
 * URL — the underlying file key is never exposed to the client.
 */
async function createDownloadLink(orderId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + TTL_HOURS * 3600 * 1000);

  await pool.query(
    `INSERT INTO download_links (order_id, token, expires_at) VALUES ($1, $2, $3)`,
    [orderId, token, expiresAt]
  );

  return {
    token,
    expiresAt,
    publicUrl: `${process.env.APP_URL}/api/download/${token}`
  };
}

/**
 * Validates the token, its expiry, and download-count limit, then issues a
 * short-lived presigned URL straight to the file in Backblaze B2 (valid for a few minutes).
 */
async function resolveDownloadToken(token) {
  const { rows } = await pool.query(
    `SELECT dl.*, o.book_id FROM download_links dl
     JOIN orders o ON o.id = dl.order_id
     WHERE dl.token = $1`,
    [token]
  );
  const link = rows[0];
  if (!link) return { error: 'not_found' };
  if (new Date(link.expires_at) < new Date()) return { error: 'expired' };
  if (link.download_count >= link.max_downloads) return { error: 'limit_reached' };

  const { rows: bookRows } = await pool.query('SELECT file_key, title FROM books WHERE id = $1', [link.book_id]);
  const book = bookRows[0];

  const signedUrl = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: process.env.B2_BUCKET, Key: book.file_key }),
    { expiresIn: 300 } // 5 minutes for the actual file
  );

  await pool.query('UPDATE download_links SET download_count = download_count + 1 WHERE id = $1', [link.id]);

  return { signedUrl, bookTitle: book.title };
}

module.exports = { createDownloadLink, resolveDownloadToken };
