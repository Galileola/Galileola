const express = require('express');
const crypto = require('crypto');
const path = require('path');
const cfg = require('./config/markets.json');
const { state, save, flush, id } = require('./lib/db');
const ai = require('./lib/ai');
const meta = require('./lib/meta');
const { charged, credit, verifyStripeSig } = require('./lib/credits');
const { decide } = require('./lib/optimizer');
const { advise } = require('./lib/coach');

const app = express();
const BASE = process.env.PUBLIC_BASE_URL || 'http://localhost:' + (process.env.PORT || 3000);
const STRIPE = process.env.STRIPE_SECRET_KEY;
const SIGNUP_CREDITS = +process.env.SIGNUP_CREDITS || 30;
const OPT_EVERY = Math.max(5, +process.env.OPTIMIZE_EVERY_MIN || cfg.optimizer.everyMinutes);

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
  next();
});

// Stripe webhook needs the raw body, so register it before express.json().
app.post('/api/billing/webhook', express.raw({ type: '*/*' }), (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !verifyStripeSig(req.body.toString('utf8'), req.get('stripe-signature'), secret)) return res.status(400).end();
  const ev = JSON.parse(req.body.toString('utf8'));
  if (ev.type === 'checkout.session.completed') {
    const s = ev.data.object;
    const user = state.users.find((u) => u.id === (s.metadata && s.metadata.userId));
    const done = state.ledger.some((l) => l.reason === 'stripe:' + s.id);
    if (user && !done) credit(user, +s.metadata.credits, 'stripe:' + s.id);
  }
  res.json({ received: true });
});

app.use(express.json({ limit: '200kb' }));

// ---------- helpers ----------
// Errors carry a stable `code` (+ `vars`) that the app translates; `error` stays as English text for logs/API users.
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  const status = e.status || 500;
  if (status === 500) console.error(e);
  res.status(status).json(status === 500 ? { error: 'Something went wrong', code: 'server_error' } : { error: e.message, code: e.code, vars: e.vars });
});
const bad = (code, msg, status = 400, vars) => Object.assign(new Error(msg), { code, status, vars });

function hash(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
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
const pub = (u) => ({ id: u.id, email: u.email, business: u.business, market: u.market, language: u.language, currency: u.currency, credits: u.credits, plan: u.plan, brandColor: u.brandColor || '#6c7bff', uiLang: u.uiLang || null });
const uiLangOf = (v) => (cfg.uiLanguages.includes(v) ? v : null);

function auth(req, res, next) {
  const t = (req.get('authorization') || '').replace(/^Bearer /, '');
  const s = state.sessions.find((x) => x.token === t && Date.now() - x.at < 30 * 86400000);
  const user = s && state.users.find((u) => u.id === s.userId);
  if (!user) return res.status(401).json({ error: 'Not signed in', code: 'not_signed_in' });
  req.user = user;
  next();
}
function marketOf(user) {
  const base = cfg.markets[user.market] || cfg.markets[cfg.defaults.market];
  return { ...base, language: user.language || base.language, currency: user.currency || base.currency };
}
function ownCampaign(req) {
  const c = state.campaigns.find((x) => x.id === req.params.id && x.userId === req.user.id);
  if (!c) throw bad('campaign_not_found', 'Campaign not found', 404);
  return c;
}
const clean = (s, n) => String(s || '').trim().slice(0, n);

// A pack is charged in the client's currency when the pack lists a price for it, otherwise in the billing currency.
// (Amounts are sent to Stripe in cents, which is right for EUR/GBP/USD; zero-decimal currencies would need care.)
function priceFor(pack, currency) {
  const cur = pack.prices[currency] != null ? currency : cfg.billingCurrency;
  return { currency: cur, amount: pack.prices[cur] };
}

// Tiny login throttle (per IP+email, 10 tries / 15 min)
const tries = new Map();
function throttled(key) {
  const now = Date.now();
  const arr = (tries.get(key) || []).filter((t) => now - t < 900000);
  tries.set(key, arr);
  if (arr.length >= 10) return true;
  arr.push(now);
  return false;
}

// ---------- public ----------
app.get('/api/config', (req, res) => res.json({ ...cfg, mock: { ai: ai.MOCK, meta: !meta.REAL, billing: !STRIPE } }));

app.post('/api/register', wrap(async (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  const pw = String(req.body.password || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('email_invalid', 'Valid email required');
  if (pw.length < 8) throw bad('password_short', 'Password must be at least 8 characters', 400, { min: 8 });
  if (state.users.some((u) => u.email === email)) throw bad('email_taken', 'Email already registered', 409);
  const user = { id: id('usr'), email, pass: hash(pw), business: '', market: cfg.defaults.market, language: null, currency: null, credits: SIGNUP_CREDITS, plan: null, uiLang: uiLangOf(req.body.uiLang), createdAt: Date.now() };
  state.users.push(user);
  state.ledger.push({ id: id('led'), userId: user.id, delta: SIGNUP_CREDITS, reason: 'signup bonus', at: Date.now() });
  res.json({ token: newSession(user), user: pub(user) });
}));

app.post('/api/login', wrap(async (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  if (throttled(req.ip + email)) throw bad('too_many_attempts', 'Too many attempts, try later', 429);
  const user = state.users.find((u) => u.email === email);
  if (!user || !checkPw(String(req.body.password || ''), user.pass)) throw bad('wrong_login', 'Wrong email or password', 401);
  res.json({ token: newSession(user), user: pub(user) });
}));

// Public sales page
app.get('/p/:id', (req, res) => {
  const c = state.campaigns.find((x) => x.id === req.params.id && x.page);
  if (!c) return res.status(404).send('Not found');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:");
  res.type('html').send(c.page.html);
});

// ---------- authed ----------
app.use('/api', auth);

app.get('/api/me', (req, res) => res.json(pub(req.user)));
app.patch('/api/me', wrap(async (req, res) => {
  const u = req.user, b = req.body;
  if (b.business !== undefined) u.business = clean(b.business, 80);
  if (b.market !== undefined) { if (!cfg.markets[b.market]) throw bad('unknown_market', 'Unknown market'); u.market = b.market; }
  if (b.uiLang !== undefined) { if (!uiLangOf(b.uiLang)) throw bad('unknown_language', 'Unknown app language'); u.uiLang = b.uiLang; }
  if (b.language !== undefined) u.language = clean(b.language, 40) || null;
  if (b.currency !== undefined) u.currency = /^[A-Z]{3}$/.test(b.currency) ? b.currency : null;
  if (b.brandColor !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(b.brandColor)) throw bad('brand_color_invalid', 'Brand color must look like #1a2b3c'); u.brandColor = b.brandColor; }
  save();
  res.json(pub(u));
}));

app.get('/api/ledger', (req, res) => res.json(state.ledger.filter((l) => l.userId === req.user.id).slice(-50).reverse()));

// Campaigns
app.get('/api/campaigns', (req, res) => res.json(state.campaigns.filter((c) => c.userId === req.user.id).map(({ page, ...c }) => ({ ...c, hasPage: !!page })).reverse()));
app.get('/api/campaigns/:id', wrap(async (req, res) => res.json(ownCampaign(req))));

app.post('/api/campaigns', wrap(async (req, res) => {
  let name = clean(req.body.name, 80), description = clean(req.body.description, 1500);
  const url = clean(req.body.url, 500);
  if (url) {
    const info = await ai.fetchProductInfo(url);
    name = name || info.title.slice(0, 80);
    description = description || info.description.slice(0, 1500);
  }
  if (!name || !description) throw bad('product_missing', 'Give a product link or a name and description');
  const c = {
    id: id('cmp'), userId: req.user.id, name, description, url: url || null, audience: clean(req.body.audience, 200), tone: clean(req.body.tone, 40) || 'friendly',
    copy: [], images: [], video: null, page: null, launch: null, createdAt: Date.now(),
  };
  state.campaigns.push(c);
  save();
  res.json(c);
}));

app.post('/api/campaigns/:id/copy', wrap(async (req, res) => {
  const c = ownCampaign(req);
  const out = await charged(req.user, cfg.creditCosts.copy, 'copy', () => ai.generateCopy(c, marketOf(req.user)));
  c.copy = out.variants.map((v) => ({ headline: clean(v.headline, 80), text: clean(v.text, 250), cta: clean(v.cta, 30) }));
  save();
  res.json({ copy: c.copy, credits: req.user.credits });
}));

app.post('/api/campaigns/:id/images', wrap(async (req, res) => {
  const c = ownCampaign(req);
  const idx = Math.max(0, Math.min((c.copy.length || 1) - 1, +req.body.copyIndex || 0));
  c.images = await charged(req.user, cfg.creditCosts.images, 'images', () => ai.generateImages(c, c.copy[idx], req.user.brandColor));
  save();
  res.json({ images: c.images, credits: req.user.credits });
}));

app.post('/api/campaigns/:id/video', wrap(async (req, res) => {
  const c = ownCampaign(req);
  const plan = await charged(req.user, cfg.creditCosts.video, 'video', () => ai.generateVideoScript(c, marketOf(req.user)));
  const job = ai.createVideoJob(req.user.id, plan);
  job.onFail = () => credit(req.user, cfg.creditCosts.video, 'refund: video');
  c.video = { jobId: job.id, script: plan.script };
  save();
  res.json({ job: { id: job.id, status: job.status }, script: plan.script, credits: req.user.credits });
}));

app.get('/api/jobs/:id', wrap(async (req, res) => {
  const j = state.jobs.find((x) => x.id === req.params.id && x.userId === req.user.id);
  if (!j) throw bad('job_not_found', 'Job not found', 404);
  res.json({ id: j.id, status: j.status, resultUrl: j.resultUrl, error: j.error });
}));

app.post('/api/campaigns/:id/page', wrap(async (req, res) => {
  const c = ownCampaign(req);
  const m = marketOf(req.user);
  const content = await charged(req.user, cfg.creditCosts.salesPage, 'sales page', () => ai.generatePageContent(c, m));
  c.page = { content, orderUrl: c.url || '', color: req.user.brandColor || '#6c7bff', lang: m.langCode, html: '' };
  c.page.html = ai.renderPage(content, c.page);
  save();
  res.json({ page: { content, orderUrl: c.page.orderUrl, color: c.page.color }, url: BASE + '/p/' + c.id, credits: req.user.credits });
}));

app.patch('/api/campaigns/:id/page', wrap(async (req, res) => {
  const c = ownCampaign(req);
  if (!c.page) throw bad('page_missing', 'Generate the page first');
  const b = req.body, ct = c.page.content;
  for (const k of ['hero', 'sub', 'cta']) if (typeof b[k] === 'string') ct[k] = clean(b[k], 300);
  if (Array.isArray(b.benefits)) ct.benefits = b.benefits.slice(0, 8).map((x) => clean(x, 200));
  if (typeof b.orderUrl === 'string') c.page.orderUrl = clean(b.orderUrl, 500);
  if (typeof b.color === 'string' && /^#[0-9a-f]{6}$/i.test(b.color)) c.page.color = b.color;
  c.page.html = ai.renderPage(ct, c.page);
  save();
  res.json({ page: { content: ct, orderUrl: c.page.orderUrl, color: c.page.color }, url: BASE + '/p/' + c.id });
}));

// Launch
app.post('/api/campaigns/:id/launch', wrap(async (req, res) => {
  const c = ownCampaign(req);
  if (c.launch) throw bad('already_launched', 'Already launched', 409);
  const m = marketOf(req.user);
  const daily = +req.body.dailyBudget, days = Math.floor(+req.body.days);
  if (!(daily >= 1 && daily <= 500)) throw bad('budget_range', 'Daily budget must be between 1 and 500 ' + m.currency, 400, { min: 1, max: 500, currency: m.currency });
  if (!(days >= 1 && days <= 30)) throw bad('days_range', 'Days must be between 1 and 30', 400, { min: 1, max: 30 });
  const link = (c.page && BASE + '/p/' + c.id) || c.url;
  if (!link) throw bad('link_missing', 'Add a product link or generate a sales page first');
  const picks = (Array.isArray(req.body.copyIndexes) ? req.body.copyIndexes : [0]).filter((i) => c.copy[i]);
  if (!picks.length) throw bad('copy_missing', 'Generate and select at least one ad copy');
  if (!c.images.length) throw bad('images_missing', 'Generate images first');
  const countries = (Array.isArray(req.body.countries) && req.body.countries.length ? req.body.countries : [m.metaCountry]).filter((x) => /^[A-Z]{2}$/.test(x)).slice(0, 20);
  if (!countries.length) throw bad('countries_missing', 'Pick at least one country');
  const feed = c.images.find((i) => i.size === 'feed') || c.images[0];
  const r = await meta.launch({
    name: c.name.slice(0, 60), dailyBudgetMinor: Math.round(daily * 100), days, countries, link,
    creatives: picks.map((i) => ({ ...c.copy[i], copyIndex: i, imageUrl: feed.url })),
  });
  c.launch = { ...r, dailyBudget: daily, days, countries, currency: m.currency, totalBudget: daily * days, launchedAt: Date.now(), autoOptimize: false, optimizerLog: [] };
  save();
  res.json({ launch: c.launch });
}));

app.get('/api/campaigns/:id/analytics', wrap(async (req, res) => {
  const c = launched(req);
  res.json(await meta.insights({ id: c.id, ...c.launch }));
}));

// ---------- auto-optimizer (only pauses ads; never activates or raises budget) ----------
function launched(req) {
  const c = ownCampaign(req);
  if (!c.launch) throw bad('not_launched', 'Not launched yet');
  return c;
}
const endOf = (l) => l.launchedAt + l.days * 86400000;
async function optimizerState(c) {
  const l = c.launch;
  const ads = await meta.adReport(l);
  return { ads, recommendation: decide(ads, cfg.optimizer), autoOptimize: !!l.autoOptimize, everyMinutes: OPT_EVERY, log: (l.optimizerLog || []).slice().reverse() };
}
async function optimizeOnce(c, by) {
  const l = c.launch;
  const rec = decide(await meta.adReport(l), cfg.optimizer);
  if (rec.action !== 'pause') return rec;
  await meta.pauseAd(l, rec.adId);
  const ad = (l.ads || []).find((a) => a.id === rec.adId);
  if (ad) { ad.status = 'PAUSED'; ad.pausedAt = Date.now(); }
  l.optimizerLog = [...(l.optimizerLog || []), { at: Date.now(), by, adId: rec.adId, headline: rec.headline, reason: rec.reason }].slice(-50);
  save();
  return rec;
}

app.get('/api/campaigns/:id/ads', wrap(async (req, res) => res.json(await optimizerState(launched(req)))));

// ---------- results and beginner advice ----------
async function totalsOf(c) {
  const tot = await meta.insights({ id: c.id, ...c.launch });
  return { ...tot, cpc: tot.clicks ? +(tot.spend / tot.clicks).toFixed(2) : null };
}
const launchedBy = (userId) => state.campaigns.filter((x) => x.userId === userId && x.launch).sort((a, b) => b.launch.launchedAt - a.launch.launchedAt);

// Everything the Analytics tab shows: totals, per-ad results, optimizer, and "what to do now" advice that compares
// the campaign with the client's own ads and own earlier campaigns (never with industry averages).
app.get('/api/campaigns/:id/report', wrap(async (req, res) => {
  const c = launched(req);
  const earlierCs = launchedBy(req.user.id).filter((x) => x.launch.launchedAt < c.launch.launchedAt).slice(0, 10);
  const [totals, opt, earlier] = await Promise.all([
    totalsOf(c), optimizerState(c), Promise.all(earlierCs.map((x) => totalsOf(x).catch(() => null))),
  ]);
  const coach = advise({ launch: c.launch, totals, ads: opt.ads, rec: opt.recommendation, earlier: earlier.filter(Boolean), rules: cfg.optimizer });
  const ads = opt.ads.map((a) => ({ ...a, best: a.id === coach.bestAdId }));
  res.json({ ...opt, ads, totals, advice: coach.items, ended: Date.now() > endOf(c.launch) });
}));

// The client's launched campaigns over time, newest first.
app.get('/api/results', wrap(async (req, res) => {
  const rows = await Promise.all(launchedBy(req.user.id).slice(0, 20).map(async (x) => {
    try {
      return { id: x.id, name: x.name, launchedAt: x.launch.launchedAt, days: x.launch.days, currency: x.launch.currency, ended: Date.now() > endOf(x.launch), ...(await totalsOf(x)) };
    } catch (e) { return null; }
  }));
  res.json(rows.filter(Boolean));
}));
app.post('/api/campaigns/:id/optimize', wrap(async (req, res) => {
  const c = launched(req);
  const rec = await optimizeOnce(c, 'you');
  res.json({ applied: rec.action === 'pause', ...(await optimizerState(c)) });
}));
app.patch('/api/campaigns/:id/optimizer', wrap(async (req, res) => {
  const c = launched(req);
  if (typeof req.body.auto !== 'boolean') throw bad('auto_invalid', 'auto must be true or false');
  c.launch.autoOptimize = req.body.auto;
  save();
  res.json({ autoOptimize: c.launch.autoOptimize });
}));

// Runs every OPT_EVERY minutes for campaigns with auto-optimize on that have not ended.
let optimizing = false;
async function runAutoOptimizer(now = Date.now()) {
  if (optimizing) return [];
  optimizing = true;
  const results = [];
  try {
    for (const c of state.campaigns) {
      const l = c.launch;
      if (!l || !l.autoOptimize || !(l.ads || []).length || now > endOf(l)) continue;
      try { results.push({ id: c.id, ...(await optimizeOnce(c, 'auto')) }); } catch (e) { console.error('optimizer', c.id, e.message); }
    }
  } finally { optimizing = false; }
  return results;
}

// Billing
app.post('/api/billing/checkout', wrap(async (req, res) => {
  const pack = cfg.packs.find((p) => p.id === req.body.packId);
  if (!pack) throw bad('unknown_pack', 'Unknown pack');
  const price = priceFor(pack, marketOf(req.user).currency);
  if (!STRIPE) {
    credit(req.user, pack.credits, 'mock purchase ' + pack.id);
    return res.json({ mock: true, credits: req.user.credits });
  }
  const form = new URLSearchParams({
    mode: 'payment', success_url: BASE + '/?paid=1', cancel_url: BASE + '/',
    'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': price.currency.toLowerCase(),
    'line_items[0][price_data][unit_amount]': String(Math.round(price.amount * 100)),
    'line_items[0][price_data][product_data][name]': pack.credits + ' credits',
    'metadata[userId]': req.user.id, 'metadata[credits]': String(pack.credits),
  });
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { authorization: 'Bearer ' + STRIPE, 'content-type': 'application/x-www-form-urlencoded' }, body: form, signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  if (!r.ok) throw bad('payment_error', 'Payment provider error', 502);
  res.json({ url: j.url });
}));

app.use(express.static(path.join(__dirname, 'public')));
app.use((req, res) => res.status(404).json({ error: 'Not found', code: 'not_found' }));

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('AdForge on http://localhost:' + port + (ai.MOCK ? ' (AI mock mode)' : '')));
  setInterval(() => runAutoOptimizer(), OPT_EVERY * 60000).unref();
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { flush(); process.exit(0); });
}
module.exports = app;
module.exports.runAutoOptimizer = runAutoOptimizer;
