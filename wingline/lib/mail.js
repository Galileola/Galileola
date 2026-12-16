// Outgoing email (sign-up confirmation, password reset). Three modes:
// - SMTP_URL set (for example smtps://user:pass@smtp.provider.com:465): real email through any provider's SMTP
// - MAIL_FILE set: each email is appended to that file as one JSON line (local tests)
// - neither: development prints each email to the console; production only logs that it was not sent
const fs = require('fs');
const nodemailer = require('nodemailer');

const SMTP = process.env.SMTP_URL;
const FILE = process.env.MAIL_FILE;
const FROM = process.env.MAIL_FROM || 'Flirtuoso <no-reply@localhost>';
const PROD = process.env.NODE_ENV === 'production';
const MOCK = !SMTP;

let transport = null;
async function send({ to, subject, text }) {
  if (SMTP) {
    transport = transport || nodemailer.createTransport(SMTP);
    // An address object: nodemailer does not parse it, so it can never become a list of recipients.
    await transport.sendMail({ from: FROM, to: { name: '', address: to }, subject, text });
  } else if (FILE) {
    fs.appendFileSync(FILE, JSON.stringify({ to, subject, text, at: Date.now() }) + '\n', { mode: 0o600 });
  } else if (PROD) {
    console.error(`Email not sent (SMTP_URL is not set): "${subject}"`);
  } else {
    console.log(`\n--- email to ${to} ---\nSubject: ${subject}\n\n${text}\n--- end of email ---\n`);
  }
}

// Fire and forget: an answer must never wait for the mail server, or its timing would show
// whether an email went out (and so whether an account exists).
function queue(msg) {
  send(msg).catch((e) => console.error('Email to ' + msg.to + ' failed:', e.message));
}

// For the start-up line.
const MODE = SMTP ? '' : FILE ? `emails written to ${FILE}` : PROD ? 'emails NOT sent: set SMTP_URL' : 'emails printed here, not sent';

module.exports = { queue, MOCK, MODE };
