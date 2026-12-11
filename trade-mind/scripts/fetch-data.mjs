// Downloads 10 years of daily prices for every ticker in tickers.json and
// writes the web version's data files: one <SYMBOL>.json each, plus index.json.
//   node scripts/fetch-data.mjs [output folder]   (default: ../docs/trade/data)
// Run daily by .github/workflows/trade-mind-data.yml after the US close.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchYahoo } from '../src/data/yahoo.js';
import { pack } from '../src/data/pack.js';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(app, '..', 'docs', 'trade', 'data'));
const { symbols } = JSON.parse(fs.readFileSync(path.join(app, 'tickers.json'), 'utf8'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Yahoo rejects requests without a browser-like user agent.
const fetcher = (url, opts = {}) => fetch(url, { ...opts, headers: { ...(opts.headers || {}), 'User-Agent': 'Mozilla/5.0' } });

fs.mkdirSync(out, { recursive: true });
const index = [];
const failed = [];
for (const symbol of symbols) {
  let bars = null;
  for (let attempt = 1; attempt <= 3 && !bars; attempt++) {
    try { bars = await fetchYahoo(symbol, fetcher); } catch (e) {
      if (attempt === 3) failed.push(`${symbol} (${e.message})`); else await wait(2000 * attempt);
    }
  }
  if (bars) {
    // Closing prices only: a live intraday price would be stale by the time anyone reads it.
    fs.writeFileSync(path.join(out, `${symbol}.json`), JSON.stringify(pack({ ...bars, live: null })));
    index.push({ s: symbol, n: bars.name, cur: bars.currency, ex: bars.exchange });
    console.log(`${symbol.padEnd(10)} ${bars.c.length} days, last close ${bars.c[bars.c.length - 1]} ${bars.currency}`);
  }
  await wait(400);
}
// Keep tickers that failed today in the index if yesterday's file is still there.
for (const f of failed) {
  const symbol = f.split(' ')[0];
  if (fs.existsSync(path.join(out, `${symbol}.json`))) {
    const p = JSON.parse(fs.readFileSync(path.join(out, `${symbol}.json`), 'utf8'));
    index.push({ s: symbol, n: p.n, cur: p.cur, ex: p.ex });
  }
}
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ updated: new Date().toISOString(), symbols: index }));
console.log(`\nWrote ${index.length} tickers to ${out}`);
if (failed.length) console.log('Failed:', failed.join(', '));
if (index.length === 0) process.exit(1);
