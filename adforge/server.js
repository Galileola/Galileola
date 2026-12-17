const express = require('express');
const crypto = require('crypto');
const path = require('path');
const cfg = require('./config/markets.json');
const { createStore, newId } = require('./lib/store');
const ai = require('./lib/ai');
const meta = require('./lib/meta');
const { charged, verifyStripeSig } = require('./lib/credits');
const { decide } = require('./lib/optimizer');
const { advise } = require('./lib/coach');
const log = require('./lib/log');

const store = createStore();
const ready = store.init();
const app = express();
const BASE = process.env.PUBLIC_BASE_URL || 'http://localhost:' + (process.env.PORT || 3000);
const STRIPE = process.env.STRIPE_SECRET_KEY;
const SIGNUP_CREDITS = +process.env.SIGNUP_CREDITS || 30;
const OPT_EVERY = Math.max(5, +process.env.OPTIMIZE_EVERY_MIN || cfg.optimizer.everyMinutes);
const SESSION_MS = 30 * 86400000;
// The host stops the app after a few idle minutes, so timers inside it cannot be relied on. A scheduled job on the
// host calls POST /internal/cron with this key (header x-cron-key) to run the auto-optimizer and clean up.
const CRON_KEY = process.env.CRON_KEY || '';

app.disable('x-powered-by');
// Behind a hosting proxy (Hostinger), set TRUST_PROXY=1 so req.ip is the visitor's address (login throttle).
if (process.env.TRUST_PROXY) app.set('trust proxy', +process.env.TRUST_PROXY || process.env.TRUST_PROXY);
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
  next();
});

// ---------- helpers ----------
// Errors carry a stable `code` (+ `vars`) that the app translates; `error` stays as English text for logs/API users.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  const status = e.status || 500;
  if (status === 500) log.error(req.method, req.path, e);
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
const pub = (u) => ({ id: u.id, email: u.email, business: u.business, market: u.market, language: u.language, currency: u.currency, credits: u.credits, plan: u.plan, brandColor: u.brandColor || '#6c7bff', uiLang: u.uiLang || null });
const uiLangOf = (v) => (cfg.uiLanguages.includes(v) ? v : null);

function marketOf(user) {
  const base = cfg.markets[user.market] || cfg.markets[cfg.defaults.market];
  return { ...base, language: user.language || base.language, currency: user.currency || base.currency };
}
async function ownCampaign(req) {
  const c = await store.campaigns.get(req.params.id);
  if (!c || c.userId !== req.user.id) throw bad('campaign_not_found', 'Campaign not found', 404);
  return c;
}
async function launched(req) {
  const c = await ownCampaign(req);
  if (!c.launch) throw bad('not_launched', 'Not launched yet');
  return c;
}
// Change the request's own campaign; fn(doc) runs on a fresh copy and may throw to cancel.
const updateOwn = (c, fn) => store.campaigns.update(c.id, fn);
const clean = (s, n) => String(s || '').trim().slice(0, n);

// A pack is charged in the client's currency when the pack lists a price for it, otherwise in the billing currency.
// (Amounts are sent to Stripe in cents, which is right for EUR/GBP/USD; zero-decimal currencies would need care.)
function priceFor(pack, currency) {
  const cur = pack.prices[currency] != null ? currency : cfg.billingCurrency;
  return { currency: cur, amount: pack.prices[cur] };
}

// Tiny login throttle (per IP+email, 10 tries / 15 min, per app process)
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
// Stripe webhook needs the raw body, so it is registered before express.json(). A payment is credited once (ref).
app.post('/api/billing/webhook', express.raw({ type: '*/*' }), wrap(async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !verifyStripeSig(req.body.toString('utf8'), req.get('stripe-signature'), secret)) return res.status(400).end();
  const ev = JSON.parse(req.body.toString('utf8'));
  if (ev.type === 'checkout.session.completed') {
    const s = ev.data.object;
    if (s.metadata && s.metadata.userId) await store.credit(s.metadata.userId, +s.metadata.credits, 'stripe purchase', 'stripe:' + s.id);
  }
  res.json({ received: true });
}));

app.use(express.json({ limit: '200kb' }));

app.get('/healthz', wrap(async (req, res) => {
  await ready;
  res.json({ ok: true, store: store.kind, mock: { ai: ai.MOCK, meta: !meta.REAL, billing: !STRIPE } });
}));
app.get('/api/config', (req, res) => res.json({ ...cfg, mock: { ai: ai.MOCK, meta: !meta.REAL, billing: !STRIPE } }));

app.post('/api/register', wrap(async (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  const pw = String(req.body.password || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('email_invalid', 'Valid email required');
  if (pw.length < 8) throw bad('password_short', 'Password must be at least 8 characters', 400, { min: 8 });
  const user = await store.users.create({ id: newId('usr'), email, pass: hash(pw), business: '', market: cfg.defaults.market, language: null, currency: null, plan: null, uiLang: uiLangOf(req.body.uiLang), createdAt: Date.now() });
  user.credits = await store.credit(user.id, SIGNUP_CREDITS, 'signup bonus');
  res.json({ token: await store.sessions.create(user.id), user: pub(user) });
}));

app.post('/api/login', wrap(async (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  if (throttled(req.ip + email)) throw bad('too_many_attempts', 'Too many attempts, try later', 429);
  const user = await store.users.byEmail(email);
  if (!user || !checkPw(String(req.body.password || ''), user.pass)) throw bad('wrong_login', 'Wrong email or password', 401);
  res.json({ token: await store.sessions.create(user.id), user: pub(user) });
}));

// Public sales page
app.get('/p/:id', wrap(async (req, res) => {
  const c = await store.campaigns.get(req.params.id);
  if (!c || !c.page) return res.status(404).send('Not found');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:");
  res.type('html').send(c.page.html);
}));

// ---------- signed in ----------
app.use('/api', wrap(async (req, res, next) => {
  const token = (req.get('authorization') || '').replace(/^Bearer /, '');
  const user = token && (await store.sessions.user(token, SESSION_MS));
  if (!user) return res.status(401).json({ error: 'Not signed in', code: 'not_signed_in' });
  req.user = user;
  next();
}));

app.get('/api/me', (req, res) => res.json(pub(req.user)));
app.patch('/api/me', wrap(async (req, res) => {
  const b = req.body, f = {};
  if (b.business !== undefined) f.business = clean(b.business, 80);
  if (b.market !== undefined) { if (!cfg.markets[b.market]) throw bad('unknown_market', 'Unknown market'); f.market = b.market; }
  if (b.uiLang !== undefined) { if (!uiLangOf(b.uiLang)) throw bad('unknown_language', 'Unknown app language'); f.uiLang = b.uiLang; }
  if (b.language !== undefined) f.language = clean(b.language, 40) || null;
  if (b.currency !== undefined) f.currency = /^[A-Z]{3}$/.test(b.currency) ? b.currency : null;
  if (b.brandColor !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(b.brandColor)) throw bad('brand_color_invalid', 'Brand color must look like #1a2b3c'); f.brandColor = b.brandColor; }
  res.json(pub(await store.users.update(req.user.id, f)));
}));

// Delete the account and all its campaigns, sales pages and sessions (password required). Ads already created in
// the client's Meta ad account stay there. The credit ledger has no personal data and is kept for bookkeeping.
app.delete('/api/me', wrap(async (req, res) => {
  if (!checkPw(String(req.body.password || ''), req.user.pass)) throw bad('wrong_password', 'Wrong password', 403);
  await store.users.delete(req.user.id);
  res.json({ deleted: true });
}));

app.get('/api/ledger', wrap(async (req, res) => res.json(await store.ledger(req.user.id, 50))));

// Campaigns
app.get('/api/campaigns', wrap(async (req, res) => {
  res.json((await store.campaigns.list(req.user.id)).map(({ page, ...c }) => ({ ...c, hasPage: !!page })));
}));
app.get('/api/campaigns/:id', wrap(async (req, res) => res.json(await ownCampaign(req))));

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
    id: newId('cmp'), userId: req.user.id, name, description, url: url || null, audience: clean(req.body.audience, 200), tone: clean(req.body.tone, 40) || 'friendly',
    copy: [], images: [], video: null, page: null, launch: null, createdAt: Date.now(),
  };
  res.json(await store.campaigns.create(c));
}));

app.post('/api/campaigns/:id/copy', wrap(async (req, res) => {
  const c = await ownCampaign(req);
  const { result, credits } = await charged(store, req.user.id, cfg.creditCosts.copy, 'copy', () => ai.generateCopy(c, marketOf(req.user)));
  const copy = result.variants.map((v) => ({ headline: clean(v.headline, 80), text: clean(v.text, 250), cta: clean(v.cta, 30) }));
  await updateOwn(c, (d) => { d.copy = copy; });
  res.json({ copy, credits });
}));

app.post('/api/campaigns/:id/images', wrap(async (req, res) => {
  const c = await ownCampaign(req);
  const idx = Math.max(0, Math.min((c.copy.length || 1) - 1, +req.body.copyIndex || 0));
  const { result: images, credits } = await charged(store, req.user.id, cfg.creditCosts.images, 'images', () => ai.generateImages(c, c.copy[idx], req.user.brandColor));
  await updateOwn(c, (d) => { d.images = images; });
  res.json({ images, credits });
}));

// The video is made in the background; the job record shows its progress. A failed video refunds its credits.
async function startVideoJob(userId, plan) {
  const job = await store.jobs.create({ id: newId('job'), userId, type: 'video', status: 'queued', resultUrl: null, error: null, createdAt: Date.now() });
  ai.renderVideo(plan, { jobId: job.id, onRunning: () => store.jobs.update(job.id, { status: 'running' }) })
    .then((url) => store.jobs.update(job.id, { status: 'done', resultUrl: url }))
    .catch(async (e) => {
      await store.jobs.update(job.id, { status: 'failed', error: e.message }).catch(() => {});
      await store.credit(userId, cfg.creditCosts.video, 'refund: video').catch((err) => log.error('video refund failed', err.message));
    });
  return job;
}

app.post('/api/campaigns/:id/video', wrap(async (req, res) => {
  const c = await ownCampaign(req);
  const { result: plan, credits } = await charged(store, req.user.id, cfg.creditCosts.video, 'video', () => ai.generateVideoScript(c, marketOf(req.user)));
  const job = await startVideoJob(req.user.id, plan);
  await updateOwn(c, (d) => { d.video = { jobId: job.id, script: plan.script }; });
  res.json({ job: { id: job.id, status: job.status }, script: plan.script, credits });
}));

app.get('/api/jobs/:id', wrap(async (req, res) => {
  const j = await store.jobs.get(req.params.id);
  if (!j || j.userId !== req.user.id) throw bad('job_not_found', 'Job not found', 404);
  res.json({ id: j.id, status: j.status, resultUrl: j.resultUrl, error: j.error });
}));

app.post('/api/campaigns/:id/page', wrap(async (req, res) => {
  const c = await ownCampaign(req);
  const m = marketOf(req.user);
  const { result: content, credits } = await charged(store, req.user.id, cfg.creditCosts.salesPage, 'sales page', () => ai.generatePageContent(c, m));
  const page = { content, orderUrl: c.url || '', color: req.user.brandColor || '#6c7bff', lang: m.langCode, html: '' };
  page.html = ai.renderPage(content, page);
  await updateOwn(c, (d) => { d.page = page; });
  res.json({ page: { content, orderUrl: page.orderUrl, color: page.color }, url: BASE + '/p/' + c.id, credits });
}));

app.patch('/api/campaigns/:id/page', wrap(async (req, res) => {
  const c = await ownCampaign(req);
  const b = req.body;
  const d = await updateOwn(c, (doc) => {
    if (!doc.page) throw bad('page_missing', 'Generate the page first');
    const ct = doc.page.content;
    for (const k of ['hero', 'sub', 'cta']) if (typeof b[k] === 'string') ct[k] = clean(b[k], 300);
    if (Array.isArray(b.benefits)) ct.benefits = b.benefits.slice(0, 8).map((x) => clean(x, 200));
    if (typeof b.orderUrl === 'string') doc.page.orderUrl = clean(b.orderUrl, 500);
    if (typeof b.color === 'string' && /^#[0-9a-f]{6}$/i.test(b.color)) doc.page.color = b.color;
    doc.page.html = ai.renderPage(ct, doc.page);
  });
  res.json({ page: { content: d.page.content, orderUrl: d.page.orderUrl, color: d.page.color }, url: BASE + '/p/' + c.id });
}));

// Launch. A "launching" mark is set first, so a double click can never create two real campaigns in Meta.
app.post('/api/campaigns/:id/launch', wrap(async (req, res) => {
  const c = await ownCampaign(req);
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
  const mark = Date.now();
  await updateOwn(c, (d) => {
    if (d.launch) throw bad('already_launched', 'Already launched', 409);
    if (d.launching && mark - d.launching < 5 * 60000) throw bad('already_launched', 'Launch already in progress', 409);
    d.launching = mark;
  });
  try {
    const feed = c.images.find((i) => i.size === 'feed') || c.images[0];
    const r = await meta.launch({
      name: c.name.slice(0, 60), dailyBudgetMinor: Math.round(daily * 100), days, countries, link,
      creatives: picks.map((i) => ({ ...c.copy[i], copyIndex: i, imageUrl: feed.url })),
    });
    const launch = { ...r, dailyBudget: daily, days, countries, currency: m.currency, totalBudget: daily * days, launchedAt: Date.now(), autoOptimize: false, optimizerLog: [] };
    await updateOwn(c, (d) => { d.launch = launch; delete d.launching; });
    res.json({ launch });
  } catch (e) {
    await updateOwn(c, (d) => { delete d.launching; }).catch(() => {});
    throw e;
  }
}));

app.get('/api/campaigns/:id/analytics', wrap(async (req, res) => {
  const c = await launched(req);
  res.json(await meta.insights({ id: c.id, ...c.launch }));
}));

// ---------- auto-optimizer (only pauses ads; never activates or raises budget) ----------
const endOf = (l) => l.launchedAt + l.days * 86400000;
async function optimizerState(c) {
  const l = c.launch;
  const ads = await meta.adReport(l);
  return { ads, recommendation: decide(ads, cfg.optimizer), autoOptimize: !!l.autoOptimize, everyMinutes: OPT_EVERY, log: (l.optimizerLog || []).slice().reverse() };
}
async function optimizeOnce(c, by) {
  const rec = decide(await meta.adReport(c.launch), cfg.optimizer);
  if (rec.action !== 'pause') return rec;
  await meta.pauseAd(c.launch, rec.adId);
  await store.campaigns.update(c.id, (d) => {
    const ad = (d.launch.ads || []).find((a) => a.id === rec.adId);
    if (!ad || ad.status === 'PAUSED') return false; // another run already paused it
    ad.status = 'PAUSED';
    ad.pausedAt = Date.now();
    d.launch.optimizerLog = [...(d.launch.optimizerLog || []), { at: Date.now(), by, adId: rec.adId, headline: rec.headline, reason: rec.reason }].slice(-50);
  });
  return rec;
}

app.get('/api/campaigns/:id/ads', wrap(async (req, res) => res.json(await optimizerState(await launched(req)))));
app.post('/api/campaigns/:id/optimize', wrap(async (req, res) => {
  const c = await launched(req);
  const rec = await optimizeOnce(c, 'you');
  res.json({ applied: rec.action === 'pause', ...(await optimizerState(await store.campaigns.get(c.id))) });
}));
app.patch('/api/campaigns/:id/optimizer', wrap(async (req, res) => {
  const c = await launched(req);
  if (typeof req.body.auto !== 'boolean') throw bad('auto_invalid', 'auto must be true or false');
  const d = await updateOwn(c, (doc) => { doc.launch.autoOptimize = req.body.auto; });
  res.json({ autoOptimize: d.launch.autoOptimize });
}));

// Runs every OPT_EVERY minutes for campaigns with auto-optimize on that have not ended.
let optimizing = false;
async function runAutoOptimizer(now = Date.now()) {
  if (optimizing) return [];
  optimizing = true;
  const results = [];
  try {
    for (const c of await store.campaigns.autoOptimized()) {
      const l = c.launch;
      if (!(l.ads || []).length || now > endOf(l)) continue;
      try { results.push({ id: c.id, ...(await optimizeOnce(c, 'auto')) }); } catch (e) { log.error('optimizer', c.id, e.message); }
    }
  } finally { optimizing = false; }
  return results;
}

// Scheduled work, called by the host's cron job. Unknown or missing key: 404, as if the address did not exist.
app.post('/internal/cron', wrap(async (req, res) => {
  const key = String(req.get('x-cron-key') || '');
  const ok = CRON_KEY.length >= 16 && key.length === CRON_KEY.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(CRON_KEY));
  if (!ok) return res.status(404).json({ error: 'Not found', code: 'not_found' });
  await ready;
  const started = Date.now();
  const optimized = await runAutoOptimizer();
  await store.sessions.prune(SESSION_MS);
  const paused = optimized.filter((r) => r.action === 'pause').length;
  log.info(`cron: checked ${optimized.length} campaign(s), paused ${paused} ad(s) in ${Date.now() - started} ms`);
  res.json({ ok: true, checked: optimized.length, paused });
}));

// ---------- results and beginner advice ----------
async function totalsOf(c) {
  const tot = await meta.insights({ id: c.id, ...c.launch });
  return { ...tot, cpc: tot.clicks ? +(tot.spend / tot.clicks).toFixed(2) : null };
}

// Everything the Analytics tab shows: totals, per-ad results, optimizer, and "what to do now" advice that compares
// the campaign with the client's own ads and own earlier campaigns (never with industry averages).
app.get('/api/campaigns/:id/report', wrap(async (req, res) => {
  const c = await launched(req);
  const earlierCs = (await store.campaigns.launched(req.user.id)).filter((x) => x.launch.launchedAt < c.launch.launchedAt).slice(0, 10);
  const [totals, opt, earlier] = await Promise.all([
    totalsOf(c), optimizerState(c), Promise.all(earlierCs.map((x) => totalsOf(x).catch(() => null))),
  ]);
  const coach = advise({ launch: c.launch, totals, ads: opt.ads, rec: opt.recommendation, earlier: earlier.filter(Boolean), rules: cfg.optimizer });
  const ads = opt.ads.map((a) => ({ ...a, best: a.id === coach.bestAdId }));
  res.json({ ...opt, ads, totals, advice: coach.items, ended: Date.now() > endOf(c.launch) });
}));

// The client's launched campaigns over time, newest first.
app.get('/api/results', wrap(async (req, res) => {
  const rows = await Promise.all((await store.campaigns.launched(req.user.id)).slice(0, 20).map(async (x) => {
    try {
      return { id: x.id, name: x.name, launchedAt: x.launch.launchedAt, days: x.launch.days, currency: x.launch.currency, ended: Date.now() > endOf(x.launch), ...(await totalsOf(x)) };
    } catch (e) { return null; }
  }));
  res.json(rows.filter(Boolean));
}));

// Billing
app.post('/api/billing/checkout', wrap(async (req, res) => {
  const pack = cfg.packs.find((p) => p.id === req.body.packId);
  if (!pack) throw bad('unknown_pack', 'Unknown pack');
  const price = priceFor(pack, marketOf(req.user).currency);
  if (!STRIPE) return res.json({ mock: true, credits: await store.credit(req.user.id, pack.credits, 'mock purchase ' + pack.id) });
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

async function start() {
  await ready;
  const port = process.env.PORT || 3000;
  app.listen(port, () => log.info(`AdForge started on port ${port} (storage: ${store.kind}${ai.MOCK ? ', AI mock mode' : ''}${CRON_KEY ? '' : ', no CRON_KEY: auto-optimizer only runs while the app is awake'})`));
  setInterval(() => runAutoOptimizer(), OPT_EVERY * 60000).unref();
  setInterval(() => store.sessions.prune(SESSION_MS).catch(() => {}), 3600000).unref();
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await store.close().catch(() => {}); process.exit(0); });
}
if (require.main === module) start().catch((e) => { log.error('AdForge failed to start:', e.message); process.exit(1); });

module.exports = app;
module.exports.ready = ready;
module.exports.store = store;
module.exports.runAutoOptimizer = runAutoOptimizer;
