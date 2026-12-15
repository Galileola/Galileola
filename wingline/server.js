const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { promisify } = require('util');
const cfg = require('./config/app.json');
const { state, save, flush, id } = require('./lib/db');
const ai = require('./lib/ai');
const { charged, credit } = require('./lib/credits');
const { mentionsMinor } = require('./lib/safety');

const app = express();
const STRIPE = process.env.STRIPE_SECRET_KEY;
// Free test purchases must never pay for real AI calls: only allowed while the AI is in mock
// mode, or when the owner explicitly opts in for a private test (ALLOW_MOCK_BILLING=1).
const MOCK_BILLING = !STRIPE && (ai.MOCK || process.env.ALLOW_MOCK_BILLING === '1');
const SESSION_MS = 30 * 86400000;
const MAX_SESSIONS_PER_USER = 10;
const LIMITS = { generatePerMinute: 20, generatePerDay: 300, ...cfg.limits };
const IMAGE_MAX_BYTES = 4 * 1024 * 1024;

for (const k of ['users', 'sessions', 'ledger', 'favorites']) state[k] = state[k] || [];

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
function pruneSessions() {
  const now = Date.now(), before = state.sessions.length;
  state.sessions = state.sessions.filter((s) => now - s.at < SESSION_MS);
  return state.sessions.length !== before;
}
function newSession(user) {
  pruneSessions();
  const mine = state.sessions.filter((s) => s.userId === user.id).sort((a, b) => a.at - b.at);
  if (mine.length >= MAX_SESSIONS_PER_USER) {
    const drop = new Set(mine.slice(0, mine.length - MAX_SESSIONS_PER_USER + 1));
    state.sessions = state.sessions.filter((s) => !drop.has(s));
  }
  const token = crypto.randomBytes(32).toString('hex');
  state.sessions.push({ tokenHash: sha256(token), userId: user.id, at: Date.now() });
  save();
  return token;
}
const pub = (u) => ({ id: u.id, email: u.email, credits: u.credits, language: u.language, tone: u.tone, uiLang: u.uiLang || 'en', voice: u.voice || '' });

function auth(req, res, next) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization') || '');
  const h = m && sha256(m[1]);
  const s = h && state.sessions.find((x) => x.tokenHash === h && Date.now() - x.at < SESSION_MS);
  const user = s && state.users.find((u) => u.id === s.userId);
  if (!user) return res.status(401).json({ error: 'Not signed in', code: 'not_signed_in' });
  req.user = user; req.session = s;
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
  if (pruneSessions()) save();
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
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const IMAGE_MAGIC = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

// ---------- public ----------
app.get('/api/config', (req, res) => res.json({ costs: cfg.costs, uiLangs: cfg.uiLangs, tones: cfg.tones, languages: cfg.languages, packs: cfg.packs, mock: { ai: ai.MOCK, billing: MOCK_BILLING }, billing: MOCK_BILLING }));

app.post('/api/register', wrap(async (req, res) => {
  // 30 attempts and 10 new accounts per hour per IP (each account gets free credits).
  if (throttle('reg-try' + req.ip, 30, 3600000) || throttle('reg-new' + req.ip, 10, 3600000, false)) throw bad('Too many sign-ups, try later', 429, 'rate_limited');
  const b = body(req);
  const email = (typeof b.email === 'string' ? b.email : '').trim().toLowerCase();
  const pw = typeof b.password === 'string' ? b.password : '';
  if (email.length > 120 || !EMAIL_RE.test(email)) throw bad('Valid email required', 400, 'bad_email');
  if (pw.length < 8 || pw.length > 200) throw bad('Password must be 8 to 200 characters', 400, 'bad_password');
  const age = ageFrom(b.birthDate);
  if (age === null) throw bad('Enter your date of birth', 400, 'bad_dob');
  if (age < 18) throw bad('You must be 18 or older to use Wingline', 403, 'underage');
  if (b.acceptTerms !== true) throw bad('Please accept the terms', 400, 'terms');
  if (state.users.some((u) => u.email === email)) throw bad('Email already registered', 409, 'email_taken');
  const pass = await hashPw(pw);
  // Check again: another sign-up with this email may have finished while we were hashing.
  if (state.users.some((u) => u.email === email)) throw bad('Email already registered', 409, 'email_taken');
  // Date of birth is checked and then discarded; we only keep the fact that the person confirmed they are an adult.
  const now = Date.now();
  const user = { id: id('usr'), email, pass, credits: cfg.signupCredits, language: 'English', tone: 'flirty', adultConfirmedAt: now, termsAcceptedAt: now, createdAt: now };
  state.users.push(user);
  state.ledger.push({ id: id('led'), userId: user.id, delta: cfg.signupCredits, reason: 'signup bonus', at: now });
  throttle('reg-new' + req.ip, 10, 3600000);
  res.json({ token: newSession(user), user: pub(user) });
}));

app.post('/api/login', wrap(async (req, res) => {
  const b = body(req);
  const email = (typeof b.email === 'string' ? b.email : '').trim().toLowerCase().slice(0, 200);
  if (throttle('login-ip' + req.ip, 50, 900000) || throttle('login' + req.ip + email, 10, 900000)) throw bad('Too many attempts, try later', 429, 'rate_limited');
  const pw = typeof b.password === 'string' ? b.password : '';
  const user = state.users.find((u) => u.email === email);
  const ok = await checkPw(pw.length <= 200 ? pw : '', user ? user.pass : DUMMY_HASH);
  if (!user || !ok || pw.length > 200) throw bad('Wrong email or password', 401, 'bad_login');
  res.json({ token: newSession(user), user: pub(user) });
}));

// ---------- authed ----------
app.use('/api', auth);

app.post('/api/logout', (req, res) => {
  state.sessions = state.sessions.filter((s) => s !== req.session);
  save();
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => res.json(pub(req.user)));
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
  credit(req.user, pack.credits, 'mock purchase ' + pack.id);
  res.json({ mock: true, credits: req.user.credits });
}));

// Account deletion (own data only). Asks for the password, so a stolen token alone cannot delete the account.
app.delete('/api/me', wrap(async (req, res) => {
  if (throttle('del' + req.user.id, 5, 900000)) throw bad('Too many attempts, try later', 429, 'rate_limited');
  const pw = body(req).password;
  if (typeof pw !== 'string' || pw.length > 200 || !(await checkPw(pw, req.user.pass))) throw bad('Wrong password', 403, 'wrong_password');
  const uid = req.user.id;
  for (const k of ['users', 'sessions', 'ledger', 'favorites']) state[k] = state[k].filter((x) => (k === 'users' ? x.id : x.userId) !== uid);
  save();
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
  const port = process.env.PORT || 3000;
  const server = app.listen(port, () => console.log(`Wingline on http://localhost:${port}` + (ai.MOCK ? ' (AI mock mode)' : ` (AI: ${ai.MODEL})`) + (MOCK_BILLING ? ' (test purchases on)' : '')));
  if (process.env.NODE_ENV === 'production' && !process.env.TRUST_PROXY) console.warn('Warning: TRUST_PROXY is not set. Behind a proxy, every visitor shares one rate limit.');
  const stop = () => { server.close(); flush(); process.exit(0); };
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, stop);
}
module.exports = app;
