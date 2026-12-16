// Outgoing email (sign-up confirmation, password reset). Modes:
// - SMTP_HOST + SMTP_USER + SMTP_PASS (SMTP_PORT, default 465): real email through any provider's
//   SMTP; the password is its own setting, so it needs no URL-encoding
// - SMTP_URL (for example smtps://user:pass@smtp.provider.com:465): the same in one setting
// - MAIL_FILE set: each email is appended to that file as one JSON line (local tests)
// - none: development prints each email to the console; production only logs that it was not sent
const fs = require('fs');
const nodemailer = require('nodemailer');

const { SMTP_URL, SMTP_HOST, SMTP_USER, SMTP_PASS } = process.env;
const SMTP_PORT = Number(process.env.SMTP_PORT) || 465;
const SMTP = SMTP_URL
  || (SMTP_HOST && SMTP_USER && SMTP_PASS
    ? { host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465, auth: { user: SMTP_USER, pass: SMTP_PASS } }
    : null);
const FILE = process.env.MAIL_FILE;
// Most providers (Hostinger too) only send mail "from" the mailbox that signs in.
const FROM = process.env.MAIL_FROM || (SMTP_USER ? `Flirtuoso <${SMTP_USER}>` : 'Flirtuoso <no-reply@localhost>');
const PROD = process.env.NODE_ENV === 'production';
const MOCK = !SMTP;
const MISSING = SMTP_HOST && !SMTP ? ['SMTP_USER', 'SMTP_PASS'].filter((k) => !process.env[k]).join(' and ') : '';

let transport = null;
const getTransport = () => (transport = transport || nodemailer.createTransport(SMTP));
async function send({ to, subject, text }) {
  if (SMTP) {
    // An address object: nodemailer does not parse it, so it can never become a list of recipients.
    await getTransport().sendMail({ from: FROM, to: { name: '', address: to }, subject, text });
  } else if (FILE) {
    fs.appendFileSync(FILE, JSON.stringify({ to, subject, text, at: Date.now() }) + '\n', { mode: 0o600 });
  } else if (PROD) {
    console.error(`Email not sent (SMTP is not set up): "${subject}"`);
  } else {
    console.log(`\n--- email to ${to} ---\nSubject: ${subject}\n\n${text}\n--- end of email ---\n`);
  }
}

// Fire and forget: an answer must never wait for the mail server, or its timing would show
// whether an email went out (and so whether an account exists).
function queue(msg) {
  send(msg).catch((e) => console.error('Email to ' + msg.to + ' failed:', e.message));
}

// At start-up: signs in to the SMTP server once and logs the result, so a wrong password shows in
// the log right away instead of at the first sign-up. Never logs the password.
function check() {
  if (!SMTP) return;
  getTransport().verify().then(
    () => console.log('SMTP ready, sending as ' + FROM),
    (e) => console.error('SMTP check failed (emails will not arrive): ' + e.message),
  );
}

// For the start-up line.
const MODE = SMTP ? '' : FILE ? `emails written to ${FILE}` : MISSING ? `emails NOT sent: set ${MISSING}`
  : PROD ? 'emails NOT sent: set SMTP_HOST, SMTP_USER and SMTP_PASS' : 'emails printed here, not sent';

module.exports = { queue, check, MOCK, MODE };
