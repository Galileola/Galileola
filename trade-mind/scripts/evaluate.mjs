// Runs the AI over saved price files and prints an honest scorecard: the AI's
// out-of-sample results next to simply buying and holding.
//   npm run evaluate                         (the web data in ../docs/trade/data)
//   npm run evaluate -- <folder> style=active cost=0.002
// The folder may hold the web data files (<SYMBOL>.json) or raw Yahoo
// downloads named raw_<SYMBOL>.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYahoo } from '../src/data/yahoo.js';
import { unpack } from '../src/data/pack.js';
import { analyze } from '../src/engine/index.js';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dir = args[0] && !args[0].includes('=') ? args.shift() : path.join(app, '..', 'docs', 'trade', 'data');
const options = Object.fromEntries(args.map((a) => a.split('=')).map(([k, v]) => [k, Number.isNaN(Number(v)) ? v : Number(v)]));
const raw = fs.readdirSync(dir).some((f) => f.startsWith('raw_'));
const fileOf = (s) => path.join(dir, raw ? `raw_${s}.json` : `${s}.json`);
const load = (s) => {
  const json = JSON.parse(fs.readFileSync(fileOf(s), 'utf8'));
  return raw ? parseYahoo(json) : unpack(json);
};
const bench = load('SPY');
const symbols = fs.readdirSync(dir)
  .filter((f) => f.endsWith('.json') && f !== 'index.json' && (!raw || f.startsWith('raw_')))
  .map((f) => (raw ? f.slice(4, -5) : f.slice(0, -5)));

const pct = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—').padStart(8);
const num = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—').padStart(6);
console.log('symbol      years   AI cagr  hold cagr  AI maxDD hold maxDD  AI shrp hold shrp  in-mkt  trades  win%   ML acc  base');
const rows = [];
const t0 = Date.now();
for (const s of symbols) {
  let bars;
  try { bars = load(s); } catch { continue; }
  const r = analyze(bars, s === 'SPY' ? null : bench, options);
  if (r.error) { console.log(s.padEnd(10), 'too short'); continue; }
  const b = r.backtest;
  rows.push(r);
  console.log(
    s.padEnd(10), b.ai.years.toFixed(1).padStart(5), pct(b.ai.cagr), ' ', pct(b.hold.cagr), pct(b.ai.maxDD), '  ', pct(b.hold.maxDD),
    num(b.ai.sharpe), '  ', num(b.hold.sharpe), pct(b.exposure), String(b.trades.count).padStart(6), pct(b.trades.winRate),
    pct(r.learner.accuracy), pct(r.learner.baseRate), ' ', r.signal.action.toUpperCase(),
  );
}
const avg = (f) => rows.reduce((a, r) => a + f(r), 0) / rows.length;
console.log('\nAverage over', rows.length, 'stocks:');
console.log('  CAGR      AI', pct(avg((r) => r.backtest.ai.cagr)), ' hold', pct(avg((r) => r.backtest.hold.cagr)));
console.log('  Max DD    AI', pct(avg((r) => r.backtest.ai.maxDD)), ' hold', pct(avg((r) => r.backtest.hold.maxDD)));
console.log('  Sharpe    AI', num(avg((r) => r.backtest.ai.sharpe)), '   hold', num(avg((r) => r.backtest.hold.sharpe)));
console.log('  AI Sharpe beats hold on', rows.filter((r) => r.backtest.ai.sharpe > r.backtest.hold.sharpe).length, 'of', rows.length);
console.log('  ML accuracy', pct(avg((r) => r.learner.accuracy)), ' vs always-up', pct(avg((r) => r.learner.baseRate)));
console.log(`  ${((Date.now() - t0) / rows.length).toFixed(0)} ms per stock`);
