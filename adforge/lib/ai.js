const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const { Anthropic } = require('@anthropic-ai/sdk');
const { state, save, id } = require('./db');

const MOCK = !process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const EFFORT = process.env.ANTHROPIC_EFFORT || ''; // low | medium | high | xhigh | max; empty = model default
// Models that accept server-side refusal fallbacks (`fallbacks: "default"`).
const FALLBACK_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-mythos-5-2', 'claude-mythos-5-1'];

const userError = (code, msg, vars) => Object.assign(new Error(msg), { status: 400, code, vars });

// ---------- safe product page fetch (SSRF guarded) ----------
// Private, loopback, link-local, carrier-grade NAT, documentation, multicast and reserved ranges.
// BlockList checks IPv4-mapped IPv6 (::ffff:a.b.c.d) against the IPv4 rules. Do NOT add ::ffff:0:0/96 here:
// BlockList also matches every plain IPv4 address against it, which would block all links.
const BLOCKED = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) BLOCKED.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) BLOCKED.addSubnet(a, p, 'ipv6');
function isPrivate(ip) {
  const type = net.isIPv6(ip) ? 'ipv6' : net.isIPv4(ip) ? 'ipv4' : null;
  return !type || BLOCKED.check(ip, type);
}

// DNS lookup used for the actual connection, so the address that is checked is the one connected to
// (no gap between check and connect for DNS rebinding).
function safeLookup(hostname, opts, cb) {
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    if (!addrs.length || addrs.some((a) => isPrivate(a.address))) return cb(userError('url_blocked', 'URL not allowed'));
    if (opts && opts.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

const MAX_PAGE = 400000;
function getPage(u, hops = 0) {
  if (!['http:', 'https:'].includes(u.protocol)) return Promise.reject(userError('url_scheme', 'Only http/https URLs'));
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivate(host)) return Promise.reject(userError('url_blocked', 'URL not allowed')); // literal IPs skip lookup
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).get(u, { lookup: safeLookup, timeout: 8000, headers: { 'user-agent': 'AdForgeBot/0.2', accept: 'text/html' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (hops >= 3) return reject(userError('url_redirects', 'Too many redirects, paste the final URL'));
        let next;
        try { next = new URL(res.headers.location, u); } catch { return reject(userError('url_invalid', 'Invalid URL')); }
        return getPage(next, hops + 1).then(resolve, reject);
      }
      if (res.statusCode >= 400) { res.resume(); return reject(userError('url_http_error', 'That link returned an error (' + res.statusCode + ')', { status: String(res.statusCode) })); }
      let size = 0;
      const chunks = [];
      res.on('data', (c) => {
        chunks.push(c);
        size += c.length;
        if (size >= MAX_PAGE) res.destroy();
      });
      res.on('close', () => resolve(Buffer.concat(chunks).toString('utf8').slice(0, MAX_PAGE)));
      res.on('error', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('timeout', () => req.destroy(userError('url_timeout', 'That link took too long to answer')));
    req.on('error', (e) => reject(e.status ? e : userError('url_unreachable', 'Could not open that link')));
  });
}

async function fetchProductInfo(url) {
  let u;
  try { u = new URL(url); } catch { throw userError('url_invalid', 'Invalid URL'); }
  const html = await getPage(u);
  const pick = (re) => (html.match(re) || [])[1];
  const title = pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) || pick(/<title>([^<]+)/i) || '';
  const desc = pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i) || pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i) || '';
  return { title: title.trim(), description: desc.trim() };
}

// ---------- LLM (Claude via the official SDK, structured JSON output) ----------
let client;
async function llmJson(system, user, schema) {
  client = client || new Anthropic(); // reads ANTHROPIC_API_KEY (and ANTHROPIC_BASE_URL if set)
  const withFallback = FALLBACK_MODELS.includes(MODEL);
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    system,
    messages: [{ role: 'user', content: user }],
    output_config: { format: { type: 'json_schema', schema }, ...(EFFORT ? { effort: EFFORT } : {}) },
    // If a safety classifier declines, Anthropic re-runs the request on its recommended fallback model.
    ...(withFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
  }, { timeout: 120000 });
  if (res.stop_reason === 'refusal') throw userError('ai_declined', 'The AI declined to write this ad. Try rewording the product description.');
  if (res.stop_reason === 'max_tokens') throw new Error('AI reply was cut off');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}

const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const SCHEMAS = {
  copy: obj({ variants: { type: 'array', items: obj({ headline: { type: 'string' }, text: { type: 'string' }, cta: { type: 'string' } }) } }),
  script: obj({ script: { type: 'string' } }),
  page: obj({
    hero: { type: 'string' }, sub: { type: 'string' }, benefits: { type: 'array', items: { type: 'string' } },
    faq: { type: 'array', items: obj({ q: { type: 'string' }, a: { type: 'string' } }) }, cta: { type: 'string' },
  }),
};

function brief(p, market) {
  return `Product: ${p.name}\nDetails: ${p.description}\nAudience: ${p.audience || 'general'}\nTone: ${p.tone || 'friendly'}\nMarket: ${market.name}\nWrite ALL customer-facing text in ${market.language}. Currency: ${market.currency}.`;
}

async function generateCopy(p, market) {
  if (MOCK) {
    return {
      variants: [1, 2, 3].map((n) => ({
        headline: `${p.name}: option ${n}`,
        text: `[${market.language} copy placeholder ${n}] ${String(p.description).slice(0, 90)}`,
        cta: ['Shop now', 'Learn more', 'Get offer'][n - 1],
      })),
    };
  }
  const j = await llmJson(
    'You are a direct-response ad copywriter for Facebook and Instagram ads. Write exactly 3 different variants. Each headline is at most 40 characters, each text at most 125 characters, each cta 2-3 words. Never invent prices, discounts or claims not in the brief.',
    brief(p, market),
    SCHEMAS.copy
  );
  if (!Array.isArray(j.variants) || !j.variants.length) throw new Error('Bad copy output');
  return { variants: j.variants.slice(0, 3) };
}

async function generateVideoScript(p, market) {
  if (MOCK) return { script: `[${market.language} script] Hook, problem, ${p.name}, call to action.`, avatar: 'avatar_1', voice: 'voice_1' };
  const j = await llmJson(
    'Write a 20-second UGC-style video ad script: only the words the presenter speaks. Never invent claims.',
    brief(p, market),
    SCHEMAS.script
  );
  return { script: j.script, avatar: 'avatar_1', voice: 'voice_1' };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- images ----------
const SIZES = [
  { key: 'feed', w: 1080, h: 1080 },
  { key: 'story', w: 1080, h: 1920 },
  { key: 'post', w: 1080, h: 1350 },
];

function hueOf(hex, seed) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return (seed * 47) % 360;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 220;
  const hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((hh * 60 + 360) % 360);
}

function mockSvg(w, h, headline, seed, brand) {
  const hue = hueOf(brand, seed);
  const fs = Math.round(w / 12);
  const words = esc(headline).split(' ');
  const lines = [];
  let cur = '';
  for (const wd of words) { if ((cur + ' ' + wd).length > 16) { lines.push(cur); cur = wd; } else cur = (cur + ' ' + wd).trim(); }
  if (cur) lines.push(cur);
  const t = lines.map((l, i) => `<text x="${w / 2}" y="${h / 2 + i * fs * 1.2 - (lines.length * fs) / 2}" font-size="${fs}" font-family="sans-serif" font-weight="700" fill="#fff" text-anchor="middle">${l}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,45%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},70%,30%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>${t}</svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

async function generateImages(p, copy, brandColor) {
  const headline = (copy && copy.headline) || p.name;
  const seed = [...headline].reduce((a, c) => a + c.charCodeAt(0), 0);
  if (!process.env.IMAGE_API_URL) {
    return SIZES.map((s) => ({ size: s.key, w: s.w, h: s.h, url: mockSvg(s.w, s.h, headline, seed, brandColor), mock: true }));
  }
  // Pluggable provider: POST {prompt,width,height} -> {url}
  const out = [];
  for (const s of SIZES) {
    const res = await fetch(process.env.IMAGE_API_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (process.env.IMAGE_API_KEY || '') },
      body: JSON.stringify({ prompt: `Advertising photo for ${p.name}. ${p.description}. Clean, no text. Brand color ${brandColor || 'none'}.`, width: s.w, height: s.h }),
      signal: AbortSignal.timeout(90000),
    });
    if (!res.ok) throw new Error('Image provider error ' + res.status);
    const j = await res.json();
    out.push({ size: s.key, w: s.w, h: s.h, url: j.url });
  }
  return out;
}

// ---------- video jobs ----------
function createVideoJob(userId, plan) {
  const job = { id: id('job'), userId, type: 'video', status: 'queued', plan, resultUrl: null, error: null, createdAt: Date.now() };
  state.jobs.push(job);
  save();
  if (!process.env.VIDEO_API_URL) {
    setTimeout(() => { job.status = 'running'; save(); }, 800);
    setTimeout(() => { job.status = 'done'; job.resultUrl = 'mock://video/' + job.id + '.mp4'; save(); }, 2500);
  } else {
    runRealVideo(job).catch((e) => { job.status = 'failed'; job.error = e.message; save(); job.onFail && job.onFail(); });
  }
  return job;
}
async function runRealVideo(job) {
  job.status = 'running';
  const res = await fetch(process.env.VIDEO_API_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (process.env.VIDEO_API_KEY || '') },
    body: JSON.stringify({ script: job.plan.script, avatar: job.plan.avatar, voice: job.plan.voice }),
  });
  if (!res.ok) throw new Error('Video provider error ' + res.status);
  const j = await res.json();
  job.resultUrl = j.url;
  job.status = 'done';
  save();
}

// ---------- sales page ----------
async function generatePageContent(p, market) {
  if (MOCK) {
    return {
      hero: p.name,
      sub: `[${market.language}] ${String(p.description).slice(0, 140)}`,
      benefits: ['Benefit one', 'Benefit two', 'Benefit three'],
      faq: [{ q: 'Question one?', a: 'Answer one.' }, { q: 'Question two?', a: 'Answer two.' }],
      cta: 'Order now',
    };
  }
  return llmJson(
    'Write sales page content: a hero headline, a subtitle, 3 to 5 benefits, 2 to 4 FAQ entries and a short call-to-action button text. Never invent prices, reviews or guarantees.',
    brief(p, market),
    SCHEMAS.page
  );
}

function renderPage(c, opts = {}) {
  const color = /^#[0-9a-f]{6}$/i.test(opts.color || '') ? opts.color : '#6c7bff';
  const link = /^https?:\/\//i.test(opts.orderUrl || '') ? opts.orderUrl : '#';
  return `<!doctype html><html lang="${esc(opts.lang || 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.hero)}</title>
<style>body{margin:0;font-family:system-ui,sans-serif;color:#1b1d2a}header{background:${color};color:#fff;padding:64px 24px;text-align:center}h1{margin:0 0 12px;font-size:2.2rem}main{max-width:720px;margin:0 auto;padding:32px 24px}li{margin:8px 0}a.cta{display:inline-block;background:#fff;color:${color};padding:14px 28px;border-radius:999px;font-weight:700;text-decoration:none;margin-top:16px}details{border-bottom:1px solid #ddd;padding:12px 0}</style></head><body>
<header><h1>${esc(c.hero)}</h1><p>${esc(c.sub)}</p><a class="cta" href="${esc(link)}">${esc(c.cta)}</a></header>
<main><ul>${(c.benefits || []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>${(c.faq || []).map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}</main></body></html>`;
}

module.exports = { MOCK, isPrivate, fetchProductInfo, generateCopy, generateVideoScript, generateImages, createVideoJob, generatePageContent, renderPage };
