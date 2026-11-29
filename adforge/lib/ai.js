const dns = require('dns').promises;
const net = require('net');
const { state, save, id } = require('./db');

const MOCK = !process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5';

// ---------- safe product page fetch (SSRF guarded) ----------
function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const l = ip.toLowerCase();
  return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:');
}

async function fetchProductInfo(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('Invalid URL'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http/https URLs');
  const addrs = await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivate(a.address))) throw new Error('URL not allowed');
  const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'AdForgeBot/0.1' } });
  if (res.status >= 300 && res.status < 400) throw new Error('Redirects are not followed, paste the final URL');
  const html = (await res.text()).slice(0, 400000);
  const pick = (re) => (html.match(re) || [])[1];
  const title = pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) || pick(/<title>([^<]+)/i) || '';
  const desc = pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i) || pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i) || '';
  return { title: title.trim(), description: desc.trim() };
}

// ---------- LLM ----------
async function llm(system, user) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 2000, system, messages: [{ role: 'user', content: user }] }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error('LLM error ' + res.status);
  const j = await res.json();
  return j.content.map((c) => c.text || '').join('');
}
function parseJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Model did not return JSON');
  return JSON.parse(m[0]);
}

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
  const out = await llm(
    'You are a direct-response ad copywriter. Reply with JSON only: {"variants":[{"headline":"max 40 chars","text":"max 125 chars","cta":"2-3 words"}]}. Exactly 3 variants. Never invent prices, discounts or claims not in the brief.',
    brief(p, market)
  );
  const j = parseJson(out);
  if (!Array.isArray(j.variants) || !j.variants.length) throw new Error('Bad copy output');
  return { variants: j.variants.slice(0, 3) };
}

async function generateVideoScript(p, market) {
  if (MOCK) return { script: `[${market.language} script] Hook, problem, ${p.name}, call to action.`, avatar: 'avatar_1', voice: 'voice_1' };
  const out = await llm(
    'Write a 20-second UGC-style video ad script. Reply with JSON only: {"script":"spoken text"}. Never invent claims.',
    brief(p, market)
  );
  return { script: parseJson(out).script, avatar: 'avatar_1', voice: 'voice_1' };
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
  const out = await llm(
    'Write sales page content. JSON only: {"hero":"","sub":"","benefits":["","",""],"faq":[{"q":"","a":""}],"cta":""}. Never invent prices, reviews or guarantees.',
    brief(p, market)
  );
  return parseJson(out);
}

function renderPage(c, opts = {}) {
  const color = /^#[0-9a-f]{6}$/i.test(opts.color || '') ? opts.color : '#6c7bff';
  const link = /^https?:\/\//i.test(opts.orderUrl || '') ? opts.orderUrl : '#';
  return `<!doctype html><html lang="${esc(opts.lang || 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.hero)}</title>
<style>body{margin:0;font-family:system-ui,sans-serif;color:#1b1d2a}header{background:${color};color:#fff;padding:64px 24px;text-align:center}h1{margin:0 0 12px;font-size:2.2rem}main{max-width:720px;margin:0 auto;padding:32px 24px}li{margin:8px 0}a.cta{display:inline-block;background:#fff;color:${color};padding:14px 28px;border-radius:999px;font-weight:700;text-decoration:none;margin-top:16px}details{border-bottom:1px solid #ddd;padding:12px 0}</style></head><body>
<header><h1>${esc(c.hero)}</h1><p>${esc(c.sub)}</p><a class="cta" href="${esc(link)}">${esc(c.cta)}</a></header>
<main><ul>${(c.benefits || []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>${(c.faq || []).map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}</main></body></html>`;
}

module.exports = { MOCK, fetchProductInfo, generateCopy, generateVideoScript, generateImages, createVideoJob, generatePageContent, renderPage };
