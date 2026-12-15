const express = require('express');
const crypto = require('crypto');
const path = require('path');
const cfg = require('./config/app.json');
const { state, save, flush, id } = require('./lib/db');
const ai = require('./lib/ai');
const { charged, credit } = require('./lib/credits');

const app = express();
state.favorites = state.favorites || [];
const STRIPE = process.env.STRIPE_SECRET_KEY;

app.disable('x-powered-by');
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' }); next(); });
app.use(express.json({ limit: '8mb' })); // screenshots arrive as base64 and are never stored

// ---------- helpers ----------
const bad = (msg, status = 400) => { const e = new Error(msg); e.status = status; return e; };
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  const status = e.status || 500;
  if (status === 500) console.error(e);
  res.status(status).json({ error: status === 500 ? 'Something went wrong' : e.message });
});
const clean = (s, n) => String(s || '').trim().slice(0, n);
const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
function checkPw(pw, stored) {
  const [salt, h] = stored.split(':');
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function newSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  state.sessions.push({ token, userId: user.id, at: Date.now() });
  save();
  return token;
}
const pub = (u) => ({ id: u.id, email: u.email, credits: u.credits, language: u.language, tone: u.tone, uiLang: u.uiLang || 'en', voice: u.voice || '' });

function auth(req, res, next) {
  const t = (req.get('authorization') || '').replace(/^Bearer /, '');
  const s = state.sessions.find((x) => x.token === t && Date.now() - x.at < 30 * 86400000);
  const user = s && state.users.find((u) => u.id === s.userId);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  req.user = user;
  next();
}

// Simple per-key throttle: max n hits per windowMs.
const hits = new Map();
function throttle(key, n, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= n) { hits.set(key, arr); return true; }
  arr.push(now); hits.set(key, arr);
  return false;
}

function ageFrom(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < d)) age--;
  return age;
}
// Cheap local check; the model also refuses. Catches "she is 16", "he's 15 yo", "I'm 14".
const MINOR_RE = /\b(?:i['’]?m|i am|she(?:['’]s| is)|he(?:['’]s| is)|they(?:['’]re| are)|age[: ]+)\s*(?:only\s*)?(?:1[0-7]|[1-9])\b(?!\s*(?:%|\$|€|km|kg|min|hours?|days?|years? (?:ago|later)))/i;
const MINOR_RE2 = /\b(?:1[0-7]|[1-9])\s*(?:y\/?o|yo|years?[- ]old)\b/i;

// ---------- public ----------
app.get('/api/config', (req, res) => res.json({ costs: cfg.costs, uiLangs: cfg.uiLangs, tones: cfg.tones, languages: cfg.languages, packs: cfg.packs, mock: { ai: ai.MOCK, billing: !STRIPE } }));

app.post('/api/register', wrap(async (req, res) => {
  if (throttle('reg' + req.ip, 10, 3600000)) throw bad('Too many sign-ups, try later', 429);
  const email = clean(req.body.email, 120).toLowerCase();
  const pw = String(req.body.password || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Valid email required');
  if (pw.length < 8) throw bad('Password must be at least 8 characters');
  const age = ageFrom(req.body.birthDate);
  if (age === null) throw bad('Enter your date of birth');
  if (age < 18) throw bad('You must be 18 or older to use Wingline', 403);
  if (req.body.acceptTerms !== true) throw bad('Please accept the terms');
  if (state.users.some((u) => u.email === email)) throw bad('Email already registered', 409);
  // Date of birth is checked and then discarded; we only keep the fact that the person confirmed they are an adult.
  const user = { id: id('usr'), email, pass: hash(pw), credits: cfg.signupCredits, language: 'English', tone: 'flirty', adultConfirmedAt: Date.now(), createdAt: Date.now() };
  state.users.push(user);
  state.ledger.push({ id: id('led'), userId: user.id, delta: cfg.signupCredits, reason: 'signup bonus', at: Date.now() });
  res.json({ token: newSession(user), user: pub(user) });
}));

app.post('/api/login', wrap(async (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  if (throttle('login' + req.ip + email, 10, 900000)) throw bad('Too many attempts, try later', 429);
  const user = state.users.find((u) => u.email === email);
  if (!user || !checkPw(String(req.body.password || ''), user.pass)) throw bad('Wrong email or password', 401);
  res.json({ token: newSession(user), user: pub(user) });
}));

// ---------- authed ----------
app.use('/api', auth);

app.get('/api/me', (req, res) => res.json(pub(req.user)));
app.patch('/api/me', wrap(async (req, res) => {
  const b = req.body;
  if (b.language !== undefined) { if (!cfg.languages.includes(b.language)) throw bad('Unknown language'); req.user.language = b.language; }
  if (b.tone !== undefined) { if (!cfg.tones.includes(b.tone)) throw bad('Unknown tone'); req.user.tone = b.tone; }
  if (b.uiLang !== undefined) { if (!cfg.uiLangs[b.uiLang]) throw bad('Unknown interface language'); req.user.uiLang = b.uiLang; }
  if (b.voice !== undefined) req.user.voice = clean(b.voice, 1500); // the user's own past messages, used only to match their style
  save();
  res.json(pub(req.user));
}));

app.post('/api/generate', wrap(async (req, res) => {
  const b = req.body;
  const mode = b.mode;
  if (!cfg.costs[mode]) throw bad('Unknown mode');
  if (throttle('gen' + req.user.id, 20, 60000)) throw bad('Slow down a little', 429);
  const tone = cfg.tones.includes(b.tone) ? b.tone : 'flirty';
  const language = cfg.languages.includes(b.language) ? b.language : 'English';
  const context = clean(b.context, 4000);

  let image = null;
  if (b.image) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image));
    if (!m || m[2].length > 6000000) throw bad('Image must be a JPEG, PNG or WebP under 4 MB');
    image = { type: m[1], data: m[2] };
  }
  if (mode !== 'openers' && !context && !image) throw bad(mode === 'replies' ? 'Paste the chat or upload a screenshot' : 'Paste the profile text or upload a screenshot');
  if (mode === 'openers' && !context && !image) throw bad('Describe who you are messaging, or upload their profile');
  if (MINOR_RE.test(context) || MINOR_RE2.test(context)) throw bad('Wingline only helps with conversations between adults (18+).', 400);

  const count = Math.max(1, Math.min(5, Math.floor(+b.count) || 3));
  const result = await charged(req.user, cfg.costs[mode], mode, async () => {
    const r = await ai.generate({
      mode, tone, language, context, image, count,
      meaningLanguage: cfg.uiLangs[req.user.uiLang || 'en'],
      voice: b.useVoice === false ? '' : (req.user.voice || ''),
    });
    if (r.refused) { const e = new Error(r.reason); e.status = 422; throw e; } // refusals are refunded by charged()
    return r;
  });
  res.json({ ...result, credits: req.user.credits });
}));

// Favorites
app.get('/api/favorites', (req, res) => res.json(state.favorites.filter((f) => f.userId === req.user.id).reverse()));
app.post('/api/favorites', wrap(async (req, res) => {
  const text = clean(req.body.text, 400);
  if (!text) throw bad('Nothing to save');
  if (state.favorites.filter((f) => f.userId === req.user.id).length >= 200) throw bad('Favorites are full (200)');
  const f = { id: id('fav'), userId: req.user.id, text, at: Date.now() };
  state.favorites.push(f);
  save();
  res.json(f);
}));
app.delete('/api/favorites/:id', wrap(async (req, res) => {
  const i = state.favorites.findIndex((f) => f.id === req.params.id && f.userId === req.user.id);
  if (i < 0) throw bad('Not found', 404);
  state.favorites.splice(i, 1);
  save();
  res.json({ ok: true });
}));

// Credits
app.get('/api/ledger', (req, res) => res.json(state.ledger.filter((l) => l.userId === req.user.id).slice(-50).reverse()));
app.post('/api/billing/checkout', wrap(async (req, res) => {
  const pack = cfg.packs.find((p) => p.id === req.body.packId);
  if (!pack) throw bad('Unknown pack');
  if (STRIPE) throw bad('Live payments are not wired yet', 501);
  credit(req.user, pack.credits, 'mock purchase ' + pack.id);
  res.json({ mock: true, credits: req.user.credits });
}));

// Account deletion (own data only)
app.delete('/api/me', wrap(async (req, res) => {
  const uid = req.user.id;
  for (const k of ['users', 'sessions', 'ledger', 'favorites', 'jobs']) state[k] = (state[k] || []).filter((x) => (k === 'users' ? x.id : x.userId) !== uid);
  save();
  res.json({ ok: true });
}));

app.use(express.static(path.join(__dirname, 'public')));
app.use((req, res) => res.status(404).json({ error: 'Not found' }));

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('Wingline on http://localhost:' + port + (ai.MOCK ? ' (AI mock mode)' : '')));
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { flush(); process.exit(0); });
}
module.exports = app;
