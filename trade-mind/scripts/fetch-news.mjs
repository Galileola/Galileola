// Refreshes the published headline files (docs/trade/news/<SYMBOL>.json) for
// every ticker in tickers.json. The web version reads them; the phone app adds
// them to the headlines it fetches itself. Each file keeps 14 days of news.
//
// Every headline gets a score from the built-in word reader. If the
// ANTHROPIC_API_KEY environment variable is set (a GitHub repository secret in
// the daily job), Claude re-rates the last 3 days of headlines and its scores
// replace the word scores.
//
//   node scripts/fetch-news.mjs [out-dir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchNews, scoreItems, mergeItems } from '../src/news/yahoo.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = path.resolve(process.argv[2] || path.join(root, '..', 'docs', 'trade', 'news'));
const dataDir = path.join(path.dirname(outDir), 'data');
const tickers = JSON.parse(fs.readFileSync(path.join(root, 'tickers.json'), 'utf8')).symbols;
fs.mkdirSync(outDir, { recursive: true });

const fetcher = (url, opts = {}) => fetch(url, { ...opts, headers: { 'User-Agent': 'Mozilla/5.0 (TRADE MIND data job)', ...(opts.headers || {}) } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fileOf = (s) => path.join(outDir, `${s}.json`);
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const keep = ({ id, t, title, pub, link, score, why, rel, by }) => ({ id, t, title, pub, link, score, why, rel, by });

const now = Date.now();
const books = {};
let failed = 0;
for (const symbol of tickers) {
  const name = readJson(path.join(dataDir, `${symbol}.json`))?.n || '';
  const old = readJson(fileOf(symbol));
  let fresh = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { fresh = await fetchNews(symbol, fetcher); break; } catch (e) {
      if (attempt === 3) { failed++; console.log(`${symbol}: ${e.message} (keeping the old file)`); }
      else await sleep(1500 * attempt);
    }
  }
  const items = scoreItems(mergeItems(old?.items || [], fresh, { now }), symbol, name).map(keep);
  books[symbol] = { name, old, items };
  await sleep(250);
}

if (process.env.ANTHROPIC_API_KEY) {
  const { rateHeadlines } = await import('./claude-news.mjs');
  const recent = now / 1000 - 3 * 86400;
  const max = Number(process.env.NEWS_MAX) || 600;
  const entries = [];
  for (const [symbol, b] of Object.entries(books)) {
    for (const it of b.items) if (it.by !== 'claude' && it.t >= recent) entries.push({ key: `${symbol}|${it.id}`, t: it.t, symbol, name: b.name, title: it.title, pub: it.pub });
  }
  entries.sort((x, y) => y.t - x.t); // newest first, so a cap drops the oldest
  const rated = await rateHeadlines(entries.slice(0, max));
  for (const [symbol, b] of Object.entries(books)) {
    b.items = b.items.map((it) => {
      const r = rated.get(`${symbol}|${it.id}`);
      return r ? { ...it, score: r.score, why: r.why, rel: 1, by: 'claude' } : it;
    });
  }
} else {
  console.log('No ANTHROPIC_API_KEY: headlines are scored by the word reader only.');
}

let changed = 0;
for (const [symbol, b] of Object.entries(books)) {
  if (b.old && JSON.stringify(b.old.items) === JSON.stringify(b.items)) continue;
  fs.writeFileSync(fileOf(symbol), JSON.stringify({ v: 1, s: symbol, at: now, items: b.items }));
  changed++;
}
const readers = Object.values(books).flatMap((b) => b.items.map((it) => it.by));
const index = { v: 1, symbols: Object.keys(books), claude: readers.filter((r) => r === 'claude').length, words: readers.filter((r) => r === 'words').length };
const oldIndex = readJson(path.join(outDir, 'index.json'));
if (changed || !oldIndex || JSON.stringify({ ...oldIndex, at: 0 }) !== JSON.stringify({ ...index, at: 0 })) {
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ ...index, at: now }));
}
console.log(`News: ${changed} files changed, ${failed} failed, ${tickers.length} tickers.`);
if (failed > tickers.length / 2) process.exit(1);
