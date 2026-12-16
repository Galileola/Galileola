const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { promisify } = require('util');
const cfg = require('./config/app.json');
const db = require('./lib/db');
const { id, throttle } = db;
const ai = require('./lib/ai');
const { charged, credit, balance } = require('./lib/credits');
const { mentionsMinor } = require('./lib/safety');
const mail = require('./lib/mail');
const emails = require('./lib/emails');

const app = express();
const STRIPE = process.env.STRIPE_SECRET_KEY;
// Free test purchases must never pay for real AI calls: only allowed while the AI is in mock
// mode, or when the owner explicitly opts in for a private test (ALLOW_MOCK_BILLING=1).
const MOCK_BILLING = !STRIPE && (ai.MOCK || process.env.ALLOW_MOCK_BILLING === '1');
const PROD = process.env.NODE_ENV === 'production';
const PORT = process.env.PORT || 3000;
// Links in emails come from PUBLIC_URL, never from the request's Host header: an attacker could
// send a request with their own Host and receive someone else's password reset link.
const PUBLIC_URL = (process.env.PUBLIC_URL || (PROD ? '' : `http://localhost:${PORT}`)).replace(/\/+$/, '');
const SESSION_MS = 30 * 86400000;
const SIGNUP_MS = 24 * 3600000; // sign-up links work for 24 hours
const RESET_MS = 3600000; // password reset links for 1 hour
const MAX_SESSIONS_PER_USER = 10;
const MAX_LINKS_PER_ADDRESS = 3;
const PURCHASE_KEEP_MS = (cfg.purchaseRecordYears || 7) * 365.25 * 86400000;
const LIMITS = { generatePerMinute: 20, generatePerDay: 300, ...cfg.limits };
const IMAGE_MAX_BYTES = 4 * 1024 * 1024;

// Behind a reverse proxy (Render, Fly, Nginx...) set TRUST_PROXY (for example 1) so rate limits
// see the visitor's IP instead of the proxy's, and HTTPS is detected for HSTS.
if (process.env.TRUST_PROXY) {
  const tp = process.env.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp === 'true' ? true : tp);
}

// ---------- security headers ----------
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:",
  "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "object-src 'none'",
  "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': CSP,
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});

// Small bodies everywhere; only /api/generate (screenshots as base64, never stored) gets 8 MB,
// and only after the caller is signed in.
const smallJson = express.json({ limit: '32kb' });
const bigJson = express.json({ limit: '8mb' });
app.use((req, res, next) => (req.path === '/api/generate' ? next() : smallJson(req, res, next)));

// ---------- helpers ----------
// Errors we raise on purpose carry expose=true: their message is safe to show to the user.
const bad = (msg, status = 400, code) => Object.assign(new Error(msg), { status, code, expose: true });
function sendError(res, e) {
  let status = e.status || e.statusCode || 500;
  let msg = e.message, code = e.code;
  if (e.type === 'entity.parse.failed') { msg = 'Invalid JSON'; code = 'bad_request'; }
  else if (e.type === 'entity.too.large') { msg = 'Request too large'; code = 'too_large'; }
  else if (!e.expose) { console.error(e); status = 500; msg = 'Something went wrong'; code = 'server'; }
  if (typeof code !== 'string' || !/^[a-z_]+$/.test(code)) code = undefined; // only our own codes
  if (!res.headersSent) res.status(status).json({ error: msg, ...(code ? { code } : {}) });
}
const wrap = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((e) => sendError(res, e));
const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
const clean = (s, n) => (typeof s === 'string' ? s : '').trim().slice(0, n);
// Look up config by user input only through own keys: cfg.costs['constructor'] is a function.
const own = (obj, key) => typeof key === 'string' && Object.hasOwn(obj, key);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');
const isToken = (t) => typeof t === 'string' && /^[a-f0-9]{64}$/.test(t);

// ---------- CSRF ----------
// The session is a cookie, and browsers also send cookies with requests that other sites trigger.
// So every changing request must carry the X-Flirtuoso header: a form on another site cannot set it,
// and a script on another origin cannot either without a CORS preflight, which this server never
// allows. A foreign Origin header is refused as well. (A future Stripe webhook is the one route to
// exempt: it is authenticated by its signature instead.)
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const OWN_ORIGINS = PUBLIC_URL ? [new URL(PUBLIC_URL).origin] : [];
app.use('/api', (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  const sameOrigin = !origin || OWN_ORIGINS.includes(origin) || origin === `${req.protocol}://${req.get('host')}`;
  if (req.get('x-flirtuoso') !== '1' || !sameOrigin) return sendError(res, bad('Please reload the page and try again', 403, 'csrf'));
  next();
});

const scrypt = promisify(crypto.scrypt); // async: does not block other requests
async function hashPw(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + (await scrypt(pw, salt, 64)).toString('hex');
}
async function checkPw(pw, stored) {
  const [salt, h] = String(stored || '').split(':');
  if (!salt || !h) return false;
  const a = Buffer.from(h, 'hex'), b = await scrypt(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Unknown emails still cost one scrypt, so response time does not reveal who has an account.
const DUMMY_HASH = crypto.randomBytes(16).toString('hex') + ':' + '00'.repeat(64);

// Tables: users; sessions (only a SHA-256 of each token, so a leaked database cannot sign anyone
// in); signups (sign-ups waiting for the email link); resets (password reset links); ledger
// (credit history); favorites; purchases (purchase records kept after an account is deleted);
// hits (rate limits). Rows of the current user are always read fresh: another process may have
// changed them.
const exists = (text, ...p) => !!db.one(text, ...p);
// A credit history row; purchase details are stored as JSON.
const ledgerRow = ({ purchase, ...l }) => (purchase ? { ...l, purchase: JSON.parse(purchase) } : l);
// Drops expired sessions, sign-up and reset links, purchase records past their retention and old
// rate-limit hits (the longest window is a day).
function prune() {
  const now = Date.now();
  db.run('DELETE FROM sessions WHERE at <= ?', now - SESSION_MS);
  db.run('DELETE FROM signups WHERE at <= ?', now - SIGNUP_MS);
  db.run('DELETE FROM resets WHERE at <= ?', now - RESET_MS);
  db.run('DELETE FROM purchases WHERE at <= ?', now - PURCHASE_KEEP_MS);
  db.run('DELETE FROM hits WHERE at <= ?', now - 86400000);
}
// Makes room for one more row of this owner: drops the oldest beyond max - 1. Call inside db.tx.
function makeRoom(table, key, owner, value, max) {
  const rows = db.all(`SELECT ${key} AS k FROM ${table} WHERE ${owner} = ? ORDER BY at, rowid`, value);
  for (const r of rows.slice(0, Math.max(0, rows.length - max + 1))) db.run(`DELETE FROM ${table} WHERE ${key} = ?`, r.k);
}
function newSession(user) {
  prune();
  const token = newToken();
  db.tx(() => {
    makeRoom('sessions', 'tokenHash', 'userId', user.id, MAX_SESSIONS_PER_USER);
    db.insert('sessions', { tokenHash: sha256(token), userId: user.id, at: Date.now() });
  });
  return token;
}
const pub = (u) => ({ id: u.id, email: u.email, credits: u.credits, language: u.language, tone: u.tone, uiLang: u.uiLang || 'en', voice: u.voice || '' });

// The web app keeps the session in an httpOnly cookie: page scripts cannot read it, so even an
// injected script could not steal the token. On HTTPS the __Host- prefix makes browsers refuse a
// cookie of that name set by a subdomain or over plain HTTP. Production always uses HTTPS cookies.
const isSecure = (req) => req.secure || PROD;
const cookieName = (secure) => (secure ? '__Host-fl_session' : 'fl_session');
const cookieOpts = (secure) => ({ httpOnly: true, secure, sameSite: 'strict', path: '/' });
function setSessionCookie(req, res, token) {
  const secure = isSecure(req);
  res.cookie(cookieName(secure), token, { ...cookieOpts(secure), maxAge: SESSION_MS });
}
function clearSessionCookie(req, res) {
  const secure = isSecure(req);
  res.clearCookie(cookieName(secure), cookieOpts(secure));
}
function readCookie(req, name) {
  for (const part of (req.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}
// A bearer token (older app versions, future native apps) or the cookie.
function sessionToken(req) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization') || '');
  const t = m ? m[1] : readCookie(req, cookieName(isSecure(req)));
  return isToken(t) ? t : null;
}
function signIn(req, res, user) {
  setSessionCookie(req, res, newSession(user));
  res.json({ user: pub(user) }); // the token is only in the httpOnly cookie
}

function auth(req, res, next) {
  const token = sessionToken(req);
  const h = token && sha256(token);
  const s = h && db.one('SELECT * FROM sessions WHERE tokenHash = ? AND at > ?', h, Date.now() - SESSION_MS);
  const user = s && db.one('SELECT * FROM users WHERE id = ?', s.userId);
  if (!user) return res.status(401).json({ error: 'Not signed in', code: 'not_signed_in' });
  req.user = user; req.session = s; req.token = token;
  next();
}

// throttle(key, n, windowMs) comes from lib/db.js: the limits hold across all server processes.
setInterval(prune, 10 * 60000).unref();

function ageFrom(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof iso === 'string' ? iso : '');
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < d)) age--;
  return age > 120 ? null : age;
}
// No spaces, commas, quotes or angle brackets: such an "address" could be read as several recipients.
const EMAIL_RE = /^[^\s@,;:<>()[\]"\\]+@[^\s@,;:<>()[\]"\\]+\.[^\s@,;:<>()[\]"\\]+$/;
const emailFrom = (b) => (typeof b.email === 'string' ? b.email : '').trim().toLowerCase();
const passwordFrom = (b, k = 'password') => (typeof b[k] === 'string' ? b[k] : '');
const checkNewPassword = (pw) => { if (pw.length < 8 || pw.length > 200) throw bad('Password must be 8 to 200 characters', 400, 'bad_password'); };
const badLink = () => bad('This link is invalid or has expired', 400, 'bad_link');
const tooMany = () => bad('Too many attempts, try later', 429, 'rate_limited');

// ---------- email ----------
// At most 5 emails per address per hour, so the forms cannot be used to flood someone's inbox.
// Over the limit nothing is sent, and the answer stays the same.
function sendMail(to, lang, kind, token) {
  if (throttle('mail' + to, 5, 3600000)) return;
  if (!PUBLIC_URL) { console.error('Email not sent: set PUBLIC_URL (for example https://flirtuoso.app) so links can be built.'); return; }
  const appUrl = PUBLIC_URL + '/';
  const link = token ? `${appUrl}#/${kind === 'reset' ? 'reset' : 'verify'}/${token}` : '';
  mail.queue({ to, ...emails.render(kind, lang, { app: appUrl, link }) });
}
// A sign-up waits for the link in the email; only then is the account created (and the free
// credits given). The link asks for the password chosen at sign-up, so a link someone else
// requested for your address cannot sign you into an account whose password they know.
function startSignup({ email, pass, uiLang, adultConfirmedAt, termsAcceptedAt }) {
  const token = newToken(), now = Date.now();
  db.tx(() => {
    makeRoom('signups', 'id', 'email', email, MAX_LINKS_PER_ADDRESS);
    db.insert('signups', { id: id('sgn'), tokenHash: sha256(token), email, pass, uiLang, adultConfirmedAt: adultConfirmedAt || now, termsAcceptedAt: termsAcceptedAt || now, at: now, tries: 0 });
  });
  sendMail(email, uiLang, 'verify', token);
}
const IMAGE_MAGIC = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

// ---------- public ----------
app.get('/api/config', (req, res) => res.json({ costs: cfg.costs, signupCredits: cfg.signupCredits, uiLangs: cfg.uiLangs, tones: cfg.tones, languages: cfg.languages, packs: cfg.packs, mock: { ai: ai.MOCK, billing: MOCK_BILLING, mail: mail.MOCK }, billing: MOCK_BILLING }));

// DEBUG_PROXY=1 shows what the proxy chain hands the app (the caller's own address only), to
// choose TRUST_PROXY on a new host. Leave it off otherwise.
if (process.env.DEBUG_PROXY === '1') {
  app.get('/api/debug/proxy', (req, res) => res.json({ ip: req.ip, ips: req.ips, forwardedFor: req.get('x-forwarded-for') || null, protocol: req.protocol, secure: req.secure }));
}

app.post('/api/register', wrap(async (req, res) => {
  if (throttle('reg-try' + req.ip, 30, 3600000)) throw bad('Too many sign-ups, try later', 429, 'rate_limited');
  const b = body(req);
  const email = emailFrom(b);
  const pw = passwordFrom(b);
  if (email.length > 120 || !EMAIL_RE.test(email)) throw bad('Valid email required', 400, 'bad_email');
  checkNewPassword(pw);
  const age = ageFrom(b.birthDate);
  if (age === null) throw bad('Enter your date of birth', 400, 'bad_dob');
  if (age < 18) throw bad('You must be 18 or older to use Flirtuoso', 403, 'underage');
  if (b.acceptTerms !== true) throw bad('Please accept the terms', 400, 'terms');
  // 10 sign-ups per IP per hour (each confirmed account gets free credits).
  if (throttle('reg-ok' + req.ip, 10, 3600000)) throw bad('Too many sign-ups, try later', 429, 'rate_limited');
  const uiLang = own(cfg.uiLangs, b.uiLang) ? b.uiLang : 'en';
  const pass = await hashPw(pw); // also for a known address, so both take the same time
  // Date of birth is checked and then discarded; we only keep the fact that the person confirmed they are an adult.
  const user = db.one('SELECT uiLang FROM users WHERE email = ?', email);
  if (user) sendMail(email, user.uiLang || 'en', 'exists'); // tells the owner; changes nothing
  else startSignup({ email, pass, uiLang });
  // The same answer either way, so the form does not reveal who has an account.
  res.status(202).json({ ok: true });
}));

// Opening the link from the sign-up email: creates the account and signs in.
app.post('/api/verify', wrap(async (req, res) => {
  if (throttle('verify' + req.ip, 30, 900000)) throw tooMany();
  const b = body(req);
  const pw = passwordFrom(b);
  const s = isToken(b.token) && db.one('SELECT * FROM signups WHERE tokenHash = ? AND at > ?', sha256(b.token), Date.now() - SIGNUP_MS);
  if (!s) throw badLink();
  if (pw.length > 200 || !(await checkPw(pw, s.pass))) {
    db.tx(() => {
      db.run('UPDATE signups SET tries = tries + 1 WHERE id = ?', s.id);
      db.run('DELETE FROM signups WHERE id = ? AND tries >= 5', s.id); // five wrong passwords end the link
    });
    throw bad('Wrong password', 403, 'wrong_password');
  }
  const now = Date.now();
  const language = cfg.languages.includes(cfg.uiLangs[s.uiLang]) ? cfg.uiLangs[s.uiLang] : 'English';
  const user = { id: id('usr'), email: s.email, pass: s.pass, credits: cfg.signupCredits, language, tone: 'flirty', uiLang: s.uiLang, adultConfirmedAt: s.adultConfirmedAt, termsAcceptedAt: s.termsAcceptedAt, emailVerifiedAt: now, createdAt: now };
  const created = db.tx(() => {
    // The link may have been used (or the address confirmed with another link) while we checked.
    if (!exists('SELECT 1 FROM signups WHERE id = ?', s.id) || exists('SELECT 1 FROM users WHERE email = ?', s.email)) return false;
    db.insert('users', user);
    db.run('DELETE FROM signups WHERE email = ?', s.email); // other links for this address stop working
    db.insert('ledger', { id: id('led'), userId: user.id, delta: cfg.signupCredits, reason: 'signup bonus', at: now });
    return true;
  });
  if (!created) throw badLink();
  signIn(req, res, user);
}));

app.post('/api/login', wrap(async (req, res) => {
  const b = body(req);
  const email = emailFrom(b).slice(0, 200);
  if (throttle('login-ip' + req.ip, 50, 900000) || throttle('login' + req.ip + email, 10, 900000)) throw tooMany();
  const pw = passwordFrom(b);
  const user = db.one('SELECT * FROM users WHERE email = ?', email);
  // No account yet: check against the newest sign-up for this address that was never confirmed.
  const pending = user ? null : db.one('SELECT * FROM signups WHERE email = ? AND at > ? ORDER BY at DESC, rowid DESC LIMIT 1', email, Date.now() - SIGNUP_MS);
  const ok = await checkPw(pw.length <= 200 ? pw : '', user ? user.pass : pending ? pending.pass : DUMMY_HASH);
  if (!ok || pw.length > 200 || !(user || pending)) throw bad('Wrong email or password', 401, 'bad_login');
  if (!user) {
    // The right password, but the email was never confirmed: send a fresh link. Only someone who
    // knows the password learns this.
    if (!exists('SELECT 1 FROM users WHERE email = ?', email)) startSignup(pending);
    throw bad('Please confirm your email first. We sent you a new link.', 403, 'unverified');
  }
  signIn(req, res, user);
}));

// Ends this session on the server and removes the cookie (works with an expired session too).
app.post('/api/logout', (req, res) => {
  const token = sessionToken(req);
  if (token) db.run('DELETE FROM sessions WHERE tokenHash = ?', sha256(token));
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// Forgotten password: always the same answer, whether or not the address has an account.
app.post('/api/password/forgot', wrap(async (req, res) => {
  if (throttle('forgot' + req.ip, 10, 900000)) throw tooMany();
  const email = emailFrom(body(req));
  if (email.length > 120 || !EMAIL_RE.test(email)) throw bad('Valid email required', 400, 'bad_email');
  const user = db.one('SELECT id, uiLang FROM users WHERE email = ?', email);
  if (user) {
    const token = newToken();
    db.tx(() => {
      makeRoom('resets', 'tokenHash', 'userId', user.id, MAX_LINKS_PER_ADDRESS);
      db.insert('resets', { tokenHash: sha256(token), userId: user.id, at: Date.now() });
    });
    sendMail(email, user.uiLang || 'en', 'reset', token);
  }
  res.status(202).json({ ok: true });
}));

// Opening the reset link: sets the new password, signs out every other session, signs in here.
app.post('/api/password/reset', wrap(async (req, res) => {
  if (throttle('reset' + req.ip, 30, 900000)) throw tooMany();
  const b = body(req);
  const r = isToken(b.token) && db.one('SELECT * FROM resets WHERE tokenHash = ? AND at > ?', sha256(b.token), Date.now() - RESET_MS);
  const user = r && db.one('SELECT * FROM users WHERE id = ?', r.userId);
  if (!user) throw badLink();
  const pw = passwordFrom(b);
  checkNewPassword(pw);
  const pass = await hashPw(pw);
  const done = db.tx(() => {
    if (!exists('SELECT 1 FROM resets WHERE tokenHash = ?', r.tokenHash) || !exists('SELECT 1 FROM users WHERE id = ?', user.id)) return false; // used while we hashed
    db.run('UPDATE users SET pass = ? WHERE id = ?', pass, user.id);
    db.run('DELETE FROM resets WHERE userId = ?', user.id); // each link works once
    db.run('DELETE FROM sessions WHERE userId = ?', user.id);
    return true;
  });
  if (!done) throw badLink();
  signIn(req, res, { ...user, pass });
}));

// ---------- authed ----------
app.use('/api', auth);

// Moves a session from an older app version (token kept in localStorage) into the httpOnly cookie.
app.post('/api/session/cookie', (req, res) => {
  setSessionCookie(req, res, req.token);
  res.json(pub(req.user));
});

app.get('/api/me', (req, res) => res.json(pub(req.user)));

// Change password: needs the current one; signs out every other session and tells the owner by email.
app.post('/api/me/password', wrap(async (req, res) => {
  if (throttle('pw' + req.user.id, 5, 900000)) throw tooMany();
  const b = body(req);
  const current = passwordFrom(b, 'current'), pw = passwordFrom(b);
  checkNewPassword(pw);
  if (current.length > 200 || !(await checkPw(current, req.user.pass))) throw bad('Wrong password', 403, 'wrong_password');
  const pass = await hashPw(pw);
  const done = db.tx(() => {
    if (!exists('SELECT 1 FROM users WHERE id = ?', req.user.id)) return false; // deleted meanwhile
    db.run('UPDATE users SET pass = ? WHERE id = ?', pass, req.user.id);
    db.run('DELETE FROM resets WHERE userId = ?', req.user.id);
    db.run('DELETE FROM sessions WHERE userId = ? AND tokenHash != ?', req.user.id, req.session.tokenHash);
    return true;
  });
  if (!done) throw bad('Not signed in', 401, 'not_signed_in');
  sendMail(req.user.email, req.user.uiLang || 'en', 'changed');
  res.json({ ok: true });
}));
app.patch('/api/me', wrap(async (req, res) => {
  const b = body(req);
  if (b.language !== undefined && !cfg.languages.includes(b.language)) throw bad('Unknown language');
  if (b.tone !== undefined && !cfg.tones.includes(b.tone)) throw bad('Unknown tone');
  if (b.uiLang !== undefined && !own(cfg.uiLangs, b.uiLang)) throw bad('Unknown interface language');
  if (b.voice !== undefined && typeof b.voice !== 'string') throw bad('Invalid voice samples');
  // Validate everything first, then apply, so a bad field does not leave a half-saved change.
  const f = {};
  if (b.language !== undefined) f.language = b.language;
  if (b.tone !== undefined) f.tone = b.tone;
  if (b.uiLang !== undefined) f.uiLang = b.uiLang;
  if (b.voice !== undefined) f.voice = clean(b.voice, 1500); // the user's own past messages, used only to match their style
  db.update('users', req.user.id, f);
  res.json(pub({ ...req.user, ...f }));
}));

// Data export (GDPR right of access / portability). Everything we hold about the user except the password hash.
app.get('/api/me/export', (req, res) => {
  const { pass, ...account } = req.user;
  const uid = req.user.id;
  res.set('Content-Disposition', 'attachment; filename="flirtuoso-my-data.json"');
  res.json({
    exportedAt: new Date().toISOString(),
    account,
    sessions: db.all('SELECT at FROM sessions WHERE userId = ? ORDER BY at', uid).map((s) => ({ signedInAt: new Date(s.at).toISOString() })),
    favorites: db.all('SELECT id, text, at FROM favorites WHERE userId = ? ORDER BY rowid', uid),
    ledger: db.all('SELECT * FROM ledger WHERE userId = ? ORDER BY rowid', uid).map(ledgerRow).map(({ userId, ...l }) => l),
  });
});

app.post('/api/generate', bigJson, wrap(async (req, res) => {
  const b = body(req);
  const mode = b.mode;
  if (!own(cfg.costs, mode)) throw bad('Unknown mode');
  if (throttle('gen' + req.user.id, LIMITS.generatePerMinute, 60000)) throw bad('Slow down a little', 429, 'rate_limited');
  if (throttle('genday' + req.user.id, LIMITS.generatePerDay, 86400000)) throw bad('Daily limit reached, try again tomorrow', 429, 'daily_limit');
  const tone = cfg.tones.includes(b.tone) ? b.tone : req.user.tone || 'flirty';
  const language = cfg.languages.includes(b.language) ? b.language : req.user.language || 'English';
  const context = clean(b.context, 4000);

  let image = null;
  if (b.image) {
    const m = typeof b.image === 'string' && /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(b.image);
    const ok = m && (m[2].length * 3) / 4 <= IMAGE_MAX_BYTES && IMAGE_MAGIC[m[1]](Buffer.from(m[2].slice(0, 24), 'base64'));
    if (!ok) throw bad('Image must be a JPEG, PNG or WebP under 4 MB', 400, 'bad_image');
    image = { type: m[1], data: m[2] };
  }
  if (!context && !image) throw bad(mode === 'openers' ? 'Describe who you are messaging, or upload their profile' : mode === 'replies' ? 'Paste the chat or upload a screenshot' : 'Paste the profile text or upload a screenshot', 400, 'need_input');
  if (mentionsMinor(context)) throw bad('Flirtuoso only helps with conversations between adults (18+).', 400, 'minor');

  const count = Math.max(1, Math.min(5, Math.floor(Number(b.count)) || 3));
  const uiLang = own(cfg.uiLangs, req.user.uiLang) ? req.user.uiLang : 'en';
  const result = await charged(req.user, cfg.costs[mode], mode, async () => {
    const r = await ai.generate({
      mode, tone, language, context, image, count,
      meaningLanguage: cfg.uiLangs[uiLang],
      voice: b.useVoice === false ? '' : (req.user.voice || ''),
      userId: req.user.id,
    });
    // Refusals are refunded by charged(). A refusal with the model's own reason (written in the
    // user's language) is shown as is; a refusal without one gets the translated generic text.
    if (r.refused) throw r.reason ? bad(r.reason, 422) : bad('This request cannot be helped with.', 422, 'refused');
    return r;
  });
  res.json({ ...result, credits: balance(req.user) });
}));

// Favorites
app.get('/api/favorites', (req, res) => res.json(db.all('SELECT * FROM favorites WHERE userId = ? ORDER BY rowid DESC', req.user.id)));
app.post('/api/favorites', wrap(async (req, res) => {
  const text = clean(body(req).text, 400);
  if (!text) throw bad('Nothing to save');
  const f = { id: id('fav'), userId: req.user.id, text, at: Date.now() };
  const saved = db.tx(() => {
    if (db.one('SELECT COUNT(*) AS c FROM favorites WHERE userId = ?', req.user.id).c >= 200) return false;
    db.insert('favorites', f);
    return true;
  });
  if (!saved) throw bad('Favorites are full (200)', 400, 'favorites_full');
  res.json(f);
}));
app.delete('/api/favorites/:id', wrap(async (req, res) => {
  if (!db.run('DELETE FROM favorites WHERE id = ? AND userId = ?', String(req.params.id), req.user.id).changes) throw bad('Not found', 404, 'not_found');
  res.json({ ok: true });
}));

// Credits
app.get('/api/ledger', (req, res) => res.json(db.all('SELECT * FROM ledger WHERE userId = ? ORDER BY rowid DESC LIMIT 50', req.user.id).map(ledgerRow)));
app.post('/api/billing/checkout', wrap(async (req, res) => {
  const pack = cfg.packs.find((p) => p.id === body(req).packId);
  if (!pack) throw bad('Unknown pack');
  if (STRIPE) throw bad('Live payments are not wired yet', 501, 'billing_off');
  if (!MOCK_BILLING) throw bad('Buying credits is not available yet', 503, 'billing_off');
  credit(req.user, pack.credits, 'mock purchase ' + pack.id, { purchase: { pack: pack.id, price: pack.price, currency: 'EUR', mock: true } });
  res.json({ mock: true, credits: balance(req.user) });
}));

// Account deletion (own data only). Asks for the password, so a stolen token alone cannot delete the account.
app.delete('/api/me', wrap(async (req, res) => {
  if (throttle('del' + req.user.id, 5, 900000)) throw bad('Too many attempts, try later', 429, 'rate_limited');
  const pw = body(req).password;
  if (typeof pw !== 'string' || pw.length > 200 || !(await checkPw(pw, req.user.pass))) throw bad('Wrong password', 403, 'wrong_password');
  const uid = req.user.id, email = req.user.email, now = Date.now();
  // Tax law requires keeping purchase records: they stay (cfg.purchaseRecordYears), without the
  // email address or account id. Everything else of this user is removed.
  db.tx(() => {
    for (const l of db.all('SELECT * FROM ledger WHERE userId = ? AND purchase IS NOT NULL', uid)) {
      db.insert('purchases', { id: l.id, at: l.at, credits: l.delta, data: l.purchase, accountDeletedAt: now });
    }
    for (const t of ['sessions', 'ledger', 'favorites', 'resets']) db.run(`DELETE FROM ${t} WHERE userId = ?`, uid);
    db.run('DELETE FROM users WHERE id = ?', uid);
    db.run('DELETE FROM signups WHERE email = ?', email);
  });
  clearSessionCookie(req, res);
  res.json({ ok: true });
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found', code: 'not_found' }));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, file) => { if (file.endsWith('sw.js')) res.set('Cache-Control', 'no-cache'); },
}));
app.use((req, res) => res.status(404).json({ error: 'Not found', code: 'not_found' }));
// Last: JSON errors (bad JSON, body too large...) instead of Express's HTML page with a stack trace.
app.use((err, req, res, next) => sendError(res, err)); // eslint-disable-line no-unused-vars

// Started directly (node server.js), or by Hostinger's LiteSpeed loader, which loads this file with
// require() and sets LSNODE_SOCKET (it routes listen() to its own socket). Tests require the app
// without starting it.
if (require.main === module || process.env.LSNODE_SOCKET) {
  const server = app.listen(PORT, () => console.log(`Flirtuoso on http://localhost:${PORT}` + (ai.MOCK ? ' (AI mock mode)' : ` (AI: ${ai.MODEL})`) + (MOCK_BILLING ? ' (test purchases on)' : '') + (mail.MODE ? ` (${mail.MODE})` : '')));
  if (PROD && !process.env.TRUST_PROXY) console.warn('Warning: TRUST_PROXY is not set. Behind a proxy, every visitor shares one rate limit.');
  if (PROD && mail.MOCK) console.warn('Warning: email is not set up (' + mail.MODE + '). Sign-up and password reset emails are not sent, so nobody can sign up.');
  mail.check();
  if (PROD && !process.env.DB_FILE) console.warn('Warning: DB_FILE is not set, so all accounts are stored inside the app folder (data/flirtuoso.db). On many hosts a redeploy replaces that folder: set DB_FILE to a path outside it.');
  if (PROD && !process.env.PUBLIC_URL) console.warn('Warning: PUBLIC_URL is not set (for example https://flirtuoso.app). Emails cannot contain links, and behind an HTTPS proxy the site\'s own requests may be refused.');
  const stop = () => { server.close(); db.close(); process.exit(0); };
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, stop);
}
module.exports = app;
