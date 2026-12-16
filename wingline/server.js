const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { promisify } = require('util');
const cfg = require('./config/app.json');
const { state, save, flush, id } = require('./lib/db');
const ai = require('./lib/ai');
const { charged, credit } = require('./lib/credits');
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

// signups: sign-ups waiting for the email link; resets: password reset links;
// purchases: purchase records kept for accounting after an account is deleted.
for (const k of ['users', 'sessions', 'ledger', 'favorites', 'signups', 'resets', 'purchases']) state[k] = state[k] || [];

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
// So every changing request must carry the X-Wingline header: a form on another site cannot set it,
// and a script on another origin cannot either without a CORS preflight, which this server never
// allows. A foreign Origin header is refused as well. (A future Stripe webhook is the one route to
// exempt: it is authenticated by its signature instead.)
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const OWN_ORIGINS = PUBLIC_URL ? [new URL(PUBLIC_URL).origin] : [];
app.use('/api', (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  const sameOrigin = !origin || OWN_ORIGINS.includes(origin) || origin === `${req.protocol}://${req.get('host')}`;
  if (req.get('x-wingline') !== '1' || !sameOrigin) return sendError(res, bad('Please reload the page and try again', 403, 'csrf'));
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

// Sessions: only a SHA-256 of each token is stored, so a leaked db.json cannot sign anyone in.
let migrated = false;
for (const s of state.sessions) if (s.token) { s.tokenHash = sha256(s.token); delete s.token; migrated = true; }
if (migrated) save();
// Drops expired sessions, sign-up and reset links, and purchase records past their retention.
function prune() {
  const now = Date.now();
  let changed = false;
  const keep = (k, fresh) => { const n = state[k].length; state[k] = state[k].filter(fresh); changed = changed || state[k].length !== n; };
  keep('sessions', (s) => now - s.at < SESSION_MS);
  keep('signups', (s) => now - s.at < SIGNUP_MS);
  keep('resets', (r) => now - r.at < RESET_MS);
  keep('purchases', (p) => now - p.at < PURCHASE_KEEP_MS);
  return changed;
}
function newSession(user) {
  prune();
  const mine = state.sessions.filter((s) => s.userId === user.id).sort((a, b) => a.at - b.at);
  if (mine.length >= MAX_SESSIONS_PER_USER) {
    const drop = new Set(mine.slice(0, mine.length - MAX_SESSIONS_PER_USER + 1));
    state.sessions = state.sessions.filter((s) => !drop.has(s));
  }
  const token = newToken();
  state.sessions.push({ tokenHash: sha256(token), userId: user.id, at: Date.now() });
  save();
  return token;
}
const pub = (u) => ({ id: u.id, email: u.email, credits: u.credits, language: u.language, tone: u.tone, uiLang: u.uiLang || 'en', voice: u.voice || '' });

// The web app keeps the session in an httpOnly cookie: page scripts cannot read it, so even an
// injected script could not steal the token. On HTTPS the __Host- prefix makes browsers refuse a
// cookie of that name set by a subdomain or over plain HTTP. Production always uses HTTPS cookies.
const isSecure = (req) => req.secure || PROD;
const cookieName = (secure) => (secure ? '__Host-wl_session' : 'wl_session');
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
  const s = h && state.sessions.find((x) => x.tokenHash === h && Date.now() - x.at < SESSION_MS);
  const user = s && state.users.find((u) => u.id === s.userId);
  if (!user) return res.status(401).json({ error: 'Not signed in', code: 'not_signed_in' });
  req.user = user; req.session = s; req.token = token;
  next();
}

// Simple per-key throttle: max n hits per windowMs (record=false only checks). Old keys are
// swept so the map cannot grow forever.
const hits = new Map();
function throttle(key, n, windowMs, record = true) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= n) { hits.set(key, arr); return true; }
  if (record) { arr.push(now); hits.set(key, arr); }
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of hits) if (!arr.length || now - arr[arr.length - 1] > 86400000) hits.delete(k);
  if (prune()) save();
}, 10 * 60000).unref();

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
  if (!PUBLIC_URL) { console.error('Email not sent: set PUBLIC_URL (for example https://wingline.example) so links can be built.'); return; }
  const appUrl = PUBLIC_URL + '/';
  const link = token ? `${appUrl}#/${kind === 'reset' ? 'reset' : 'verify'}/${token}` : '';
  mail.queue({ to, ...emails.render(kind, lang, { app: appUrl, link }) });
}
// A sign-up waits for the link in the email; only then is the account created (and the free
// credits given). The link asks for the password chosen at sign-up, so a link someone else
// requested for your address cannot sign you into an account whose password they know.
function startSignup({ email, pass, uiLang, adultConfirmedAt, termsAcceptedAt }) {
  const token = newToken(), now = Date.now();
  const mine = state.signups.filter((s) => s.email === email);
  if (mine.length >= MAX_LINKS_PER_ADDRESS) {
    const drop = new Set(mine.slice(0, mine.length - MAX_LINKS_PER_ADDRESS + 1));
    state.signups = state.signups.filter((s) => !drop.has(s));
  }
  state.signups.push({ id: id('sgn'), tokenHash: sha256(token), email, pass, uiLang, adultConfirmedAt: adultConfirmedAt || now, termsAcceptedAt: termsAcceptedAt || now, at: now, tries: 0 });
  save();
  sendMail(email, uiLang, 'verify', token);
}
const IMAGE_MAGIC = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

// ---------- public ----------
app.get('/api/config', (req, res) => res.json({ costs: cfg.costs, uiLangs: cfg.uiLangs, tones: cfg.tones, languages: cfg.languages, packs: cfg.packs, mock: { ai: ai.MOCK, billing: MOCK_BILLING, mail: mail.MOCK }, billing: MOCK_BILLING }));

app.post('/api/register', wrap(async (req, res) => {
  if (throttle('reg-try' + req.ip, 30, 3600000)) throw bad('Too many sign-ups, try later', 429, 'rate_limited');
  const b = body(req);
  const email = emailFrom(b);
  const pw = passwordFrom(b);
  if (email.length > 120 || !EMAIL_RE.test(email)) throw bad('Valid email required', 400, 'bad_email');
  checkNewPassword(pw);
  const age = ageFrom(b.birthDate);
  if (age === null) throw bad('Enter your date of birth', 400, 'bad_dob');
  if (age < 18) throw bad('You must be 18 or older to use Wingline', 403, 'underage');
  if (b.acceptTerms !== true) throw bad('Please accept the terms', 400, 'terms');
  // 10 sign-ups per IP per hour (each confirmed account gets free credits).
  if (throttle('reg-ok' + req.ip, 10, 3600000)) throw bad('Too many sign-ups, try later', 429, 'rate_limited');
  const uiLang = own(cfg.uiLangs, b.uiLang) ? b.uiLang : 'en';
  const pass = await hashPw(pw); // also for a known address, so both take the same time
  // Date of birth is checked and then discarded; we only keep the fact that the person confirmed they are an adult.
  const user = state.users.find((u) => u.email === email);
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
  const s = isToken(b.token) && state.signups.find((x) => x.tokenHash === sha256(b.token) && Date.now() - x.at < SIGNUP_MS);
  if (!s) throw badLink();
  if (pw.length > 200 || !(await checkPw(pw, s.pass))) {
    if (++s.tries >= 5) state.signups = state.signups.filter((x) => x !== s); // five wrong passwords end the link
    save();
    throw bad('Wrong password', 403, 'wrong_password');
  }
  // The link may have been used (or the address confirmed with another link) while we checked.
  if (!state.signups.includes(s) || state.users.some((u) => u.email === s.email)) throw badLink();
  const now = Date.now();
  const language = cfg.languages.includes(cfg.uiLangs[s.uiLang]) ? cfg.uiLangs[s.uiLang] : 'English';
  const user = { id: id('usr'), email: s.email, pass: s.pass, credits: cfg.signupCredits, language, tone: 'flirty', uiLang: s.uiLang, adultConfirmedAt: s.adultConfirmedAt, termsAcceptedAt: s.termsAcceptedAt, emailVerifiedAt: now, createdAt: now };
  state.users.push(user);
  state.signups = state.signups.filter((x) => x.email !== s.email); // other links for this address stop working
  state.ledger.push({ id: id('led'), userId: user.id, delta: cfg.signupCredits, reason: 'signup bonus', at: now });
  signIn(req, res, user);
}));

app.post('/api/login', wrap(async (req, res) => {
  const b = body(req);
  const email = emailFrom(b).slice(0, 200);
  if (throttle('login-ip' + req.ip, 50, 900000) || throttle('login' + req.ip + email, 10, 900000)) throw tooMany();
  const pw = passwordFrom(b);
  const user = state.users.find((u) => u.email === email);
  // No account yet: check against the newest sign-up for this address that was never confirmed.
  const pending = user ? null : state.signups.filter((s) => s.email === email && Date.now() - s.at < SIGNUP_MS).pop();
  const ok = await checkPw(pw.length <= 200 ? pw : '', user ? user.pass : pending ? pending.pass : DUMMY_HASH);
  if (!ok || pw.length > 200 || !(user || pending)) throw bad('Wrong email or password', 401, 'bad_login');
  if (!user) {
    // The right password, but the email was never confirmed: send a fresh link. Only someone who
    // knows the password learns this.
    if (!state.users.some((u) => u.email === email)) startSignup(pending);
    throw bad('Please confirm your email first. We sent you a new link.', 403, 'unverified');
  }
  signIn(req, res, user);
}));

// Ends this session on the server and removes the cookie (works with an expired session too).
app.post('/api/logout', (req, res) => {
  const token = sessionToken(req);
  if (token) {
    const h = sha256(token);
    state.sessions = state.sessions.filter((s) => s.tokenHash !== h);
    save();
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// Forgotten password: always the same answer, whether or not the address has an account.
app.post('/api/password/forgot', wrap(async (req, res) => {
  if (throttle('forgot' + req.ip, 10, 900000)) throw tooMany();
  const email = emailFrom(body(req));
  if (email.length > 120 || !EMAIL_RE.test(email)) throw bad('Valid email required', 400, 'bad_email');
  const user = state.users.find((u) => u.email === email);
  if (user) {
    const token = newToken();
    const mine = state.resets.filter((r) => r.userId === user.id);
    if (mine.length >= MAX_LINKS_PER_ADDRESS) state.resets = state.resets.filter((r) => r !== mine[0]);
    state.resets.push({ tokenHash: sha256(token), userId: user.id, at: Date.now() });
    save();
    sendMail(email, user.uiLang || 'en', 'reset', token);
  }
  res.status(202).json({ ok: true });
}));

// Opening the reset link: sets the new password, signs out every other session, signs in here.
app.post('/api/password/reset', wrap(async (req, res) => {
  if (throttle('reset' + req.ip, 30, 900000)) throw tooMany();
  const b = body(req);
  const r = isToken(b.token) && state.resets.find((x) => x.tokenHash === sha256(b.token) && Date.now() - x.at < RESET_MS);
  const user = r && state.users.find((u) => u.id === r.userId);
  if (!user) throw badLink();
  const pw = passwordFrom(b);
  checkNewPassword(pw);
  const pass = await hashPw(pw);
  if (!state.resets.includes(r) || !state.users.includes(user)) throw badLink(); // used while we hashed
  user.pass = pass;
  state.resets = state.resets.filter((x) => x.userId !== user.id); // each link works once
  state.sessions = state.sessions.filter((s) => s.userId !== user.id);
  signIn(req, res, user);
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
  if (!state.users.includes(req.user)) throw bad('Not signed in', 401, 'not_signed_in'); // deleted meanwhile
  req.user.pass = pass;
  state.resets = state.resets.filter((x) => x.userId !== req.user.id);
  state.sessions = state.sessions.filter((s) => s.userId !== req.user.id || s === req.session);
  save();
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
  if (b.language !== undefined) req.user.language = b.language;
  if (b.tone !== undefined) req.user.tone = b.tone;
  if (b.uiLang !== undefined) req.user.uiLang = b.uiLang;
  if (b.voice !== undefined) req.user.voice = clean(b.voice, 1500); // the user's own past messages, used only to match their style
  save();
  res.json(pub(req.user));
}));

// Data export (GDPR right of access / portability). Everything we hold about the user except the password hash.
app.get('/api/me/export', (req, res) => {
  const { pass, ...account } = req.user;
  const mine = (list) => list.filter((x) => x.userId === req.user.id);
  res.set('Content-Disposition', 'attachment; filename="wingline-my-data.json"');
  res.json({
    exportedAt: new Date().toISOString(),
    account,
    sessions: mine(state.sessions).map((s) => ({ signedInAt: new Date(s.at).toISOString() })),
    favorites: mine(state.favorites).map(({ userId, ...f }) => f),
    ledger: mine(state.ledger).map(({ userId, ...l }) => l),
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
  if (mentionsMinor(context)) throw bad('Wingline only helps with conversations between adults (18+).', 400, 'minor');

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
  res.json({ ...result, credits: req.user.credits });
}));

// Favorites
app.get('/api/favorites', (req, res) => res.json(state.favorites.filter((f) => f.userId === req.user.id).reverse()));
app.post('/api/favorites', wrap(async (req, res) => {
  const text = clean(body(req).text, 400);
  if (!text) throw bad('Nothing to save');
  if (state.favorites.filter((f) => f.userId === req.user.id).length >= 200) throw bad('Favorites are full (200)', 400, 'favorites_full');
  const f = { id: id('fav'), userId: req.user.id, text, at: Date.now() };
  state.favorites.push(f);
  save();
  res.json(f);
}));
app.delete('/api/favorites/:id', wrap(async (req, res) => {
  const i = state.favorites.findIndex((f) => f.id === req.params.id && f.userId === req.user.id);
  if (i < 0) throw bad('Not found', 404, 'not_found');
  state.favorites.splice(i, 1);
  save();
  res.json({ ok: true });
}));

// Credits
app.get('/api/ledger', (req, res) => res.json(state.ledger.filter((l) => l.userId === req.user.id).slice(-50).reverse()));
app.post('/api/billing/checkout', wrap(async (req, res) => {
  const pack = cfg.packs.find((p) => p.id === body(req).packId);
  if (!pack) throw bad('Unknown pack');
  if (STRIPE) throw bad('Live payments are not wired yet', 501, 'billing_off');
  if (!MOCK_BILLING) throw bad('Buying credits is not available yet', 503, 'billing_off');
  credit(req.user, pack.credits, 'mock purchase ' + pack.id, { purchase: { pack: pack.id, price: pack.price, currency: 'EUR', mock: true } });
  res.json({ mock: true, credits: req.user.credits });
}));

// Account deletion (own data only). Asks for the password, so a stolen token alone cannot delete the account.
app.delete('/api/me', wrap(async (req, res) => {
  if (throttle('del' + req.user.id, 5, 900000)) throw bad('Too many attempts, try later', 429, 'rate_limited');
  const pw = body(req).password;
  if (typeof pw !== 'string' || pw.length > 200 || !(await checkPw(pw, req.user.pass))) throw bad('Wrong password', 403, 'wrong_password');
  const uid = req.user.id, email = req.user.email, now = Date.now();
  // Tax law requires keeping purchase records: they stay (cfg.purchaseRecordYears), without the
  // email address or account id. Everything else of this user is removed.
  for (const l of state.ledger) {
    if (l.userId === uid && l.purchase) state.purchases.push({ id: l.id, at: l.at, credits: l.delta, ...l.purchase, accountDeletedAt: now });
  }
  for (const k of ['users', 'sessions', 'ledger', 'favorites', 'resets']) state[k] = state[k].filter((x) => (k === 'users' ? x.id : x.userId) !== uid);
  state.signups = state.signups.filter((x) => x.email !== email);
  save();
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

if (require.main === module) {
  const server = app.listen(PORT, () => console.log(`Wingline on http://localhost:${PORT}` + (ai.MOCK ? ' (AI mock mode)' : ` (AI: ${ai.MODEL})`) + (MOCK_BILLING ? ' (test purchases on)' : '') + (mail.MODE ? ` (${mail.MODE})` : '')));
  if (PROD && !process.env.TRUST_PROXY) console.warn('Warning: TRUST_PROXY is not set. Behind a proxy, every visitor shares one rate limit.');
  if (PROD && !process.env.SMTP_URL) console.warn('Warning: SMTP_URL is not set. Sign-up and password reset emails are not sent, so nobody can sign up.');
  if (PROD && !process.env.DB_FILE) console.warn('Warning: DB_FILE is not set, so all accounts are stored inside the app folder (data/db.json). On many hosts a redeploy replaces that folder: set DB_FILE to a path outside it.');
  if (PROD && !process.env.PUBLIC_URL) console.warn('Warning: PUBLIC_URL is not set (for example https://wingline.example). Emails cannot contain links, and behind an HTTPS proxy the site\'s own requests may be refused.');
  const stop = () => { server.close(); flush(); process.exit(0); };
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, stop);
}
module.exports = app;
