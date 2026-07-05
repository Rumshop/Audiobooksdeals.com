const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT),
  secure: false,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});

async function sendDownloadLinkEmail({ to, bookTitle, downloadUrl, expiresAt }) {
  const expiresText = new Date(expiresAt).toLocaleString('en-US');
  await transporter.sendMail({
    from: process.env.MAIL_FROM,
    to,
    subject: `Your audiobook "${bookTitle}" is ready to download`,
    html: `
      <div style="font-family:sans-serif; max-width:480px;">
        <h2>Thanks for your purchase!</h2>
        <p>"<strong>${bookTitle}</strong>" is ready to download.</p>
        <p><a href="${downloadUrl}" style="display:inline-block;padding:12px 20px;background:#E3A44B;color:#1A1305;border-radius:6px;text-decoration:none;font-weight:600;">Download your book</a></p>
        <p style="color:#888; font-size:13px;">This link expires on ${expiresText}. After that, the book will still be available in your account on the website.</p>
      </div>`
  });
}

async function sendPasswordResetEmail({ to, resetUrl }) {
  await transporter.sendMail({
    from: process.env.MAIL_FROM,
    to,
    subject: 'Reset your password — Audioscape',
    html: `
      <div style="font-family:sans-serif; max-width:480px;">
        <h2>Reset your password</h2>
        <p>Follow this link to set a new password. It expires in 1 hour.</p>
        <p><a href="${resetUrl}">${resetUrl}</a></p>
        <p style="color:#888; font-size:13px;">If you didn't request a password reset, you can safely ignore this email.</p>
      </div>`
  });
}

module.exports = { sendDownloadLinkEmail, sendPasswordResetEmail };
