// One call that runs the whole AI on a stock and returns everything the app shows.
import { runBrain, DEFAULTS, STYLES, YOUNG, minimumBars, resolveOptions } from './brain.js';
import { metrics, equityCurve, tradesOf, tradeStats } from './backtest.js';

export { DEFAULTS, STYLES, YOUNG, minimumBars };
export { FEATURES } from './features.js';

// A brand-new listing with fewer days than this gets no signal at all.
export const NEW_MIN = 5;
// Days of positions handed to the news layer.
const TAIL = 15;

// BUY: get in now. SELL: get out now. HOLD: stay in. WAIT: stay out.
const actionOf = (before, now) => (now && !before ? 'buy' : !now && before ? 'sell' : now ? 'hold' : 'wait');

// Position size: risk riskPct of the account between the price and a stop two
// average daily ranges below it, and never more than a quarter of the account.
const plan = (price, atr, account, riskPct) => {
  const stop = price - 2 * atr;
  const riskCash = (account * riskPct) / 100;
  const shares = atr > 0 ? Math.max(0, Math.floor(Math.min(riskCash / (price - stop), (account * 0.25) / price))) : 0;
  return { price, atr, stop, shares, cost: shares * price, risk: shares * (price - stop) };
};

const tailOf = (bars, c, d, from) => {
  const a = Math.max(from, c.length - TAIL);
  return { days: bars.t.slice(a), close: c.slice(a), pos: d.slice(a) };
};

// A stock listed only weeks ago: too little history for the AI to learn from.
// It follows one plain rule instead (in while the price is above its average
// of the last 10 days) and says so. Nothing about this rule is tested.
const analyzeNew = (bars, { account, riskPct, need, options }) => {
  const c = bars.c, n = c.length, T = n - 1;
  const d = new Array(n).fill(0);
  for (let t = NEW_MIN - 1; t < n; t++) {
    const k = Math.min(10, t + 1);
    let sum = 0;
    for (let j = t - k + 1; j <= t; j++) sum += c[j];
    d[t] = c[t] > sum / k ? 1 : 0;
  }
  let tr = 0, m = 0;
  for (let t = Math.max(1, n - 14); t < n; t++) {
    tr += Math.max(bars.h[t], c[t - 1]) - Math.min(bars.l[t], c[t - 1]);
    m++;
  }
  const atr = m ? tr / m : 0;
  let since = T;
  while (since > NEW_MIN - 1 && d[since - 1] === d[T]) since--;
  const recent = [];
  for (let t = NEW_MIN; t <= T; t++) if (d[t] !== d[t - 1]) recent.push({ day: bars.t[t], action: d[t] ? 'buy' : 'sell', price: c[t] });
  return {
    mode: 'new',
    symbol: bars.symbol, name: bars.name, currency: bars.currency, exchange: bars.exchange,
    live: bars.live || null,
    date: bars.t[T],
    history: { days: n, need, listed: bars.t[0], firstClose: c[0] },
    prices: { t: bars.t, c },
    signal: {
      action: actionOf(d[T - 1], d[T]), inMarket: d[T] === 1, vote: NaN, since: bars.t[since],
      ...plan(c[T], atr, account, riskPct),
    },
    experts: [], learner: null, backtest: null,
    chart: bars.t.map((day, t) => ({ day, price: c[t], in: d[t] })),
    recent: recent.reverse(),
    tail: tailOf(bars, c, d, NEW_MIN - 1),
    options,
  };
};

export const analyze = (bars, bench, { account = 10000, riskPct = 1, ...options } = {}) => {
  const n = bars.c.length;
  const full = resolveOptions(options);
  let mode = 'full', brainOptions = options;
  if (n < minimumBars(full)) {
    // Listed under about 1.5 years: a shorter warm-up, or the plain rule.
    const youngOptions = { ...options, ...YOUNG };
    const need = minimumBars(resolveOptions(youngOptions));
    if (n < need) {
      if (n < NEW_MIN + 1) return { error: 'short', need: NEW_MIN + 1, have: n };
      return analyzeNew(bars, { account, riskPct, need, options: full });
    }
    mode = 'young';
    brainOptions = youngOptions;
  }
  const brain = runBrain(bars, bench, brainOptions);
  if (!brain) return { error: 'short', need: minimumBars(resolveOptions(brainOptions)), have: n };
  const { ind, start, T, d, vote } = brain;
  const cost = brain.options.cost;

  const span = (arr) => arr.slice(start + 1, T + 1);
  const ai = metrics(span(brain.aiRet));
  const hold = metrics(span(brain.holdRet));
  const trades = tradesOf(ind, d, start, T, cost);
  let since = T;
  while (since > start && d[since - 1] === d[T]) since--;


  const experts = [...brain.experts].sort((a, b) => b.weight - a.weight);
  const contributions = [...brain.learner.contributions].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

  return {
    mode,
    history: { days: n, need: minimumBars(full), listed: bars.t[0], firstClose: bars.c[0] },
    symbol: bars.symbol,
    name: bars.name,
    currency: bars.currency,
    exchange: bars.exchange,
    live: bars.live || null,
    date: bars.t[T],
    prices: { t: bars.t, c: ind.c },
    signal: {
      action: actionOf(d[T - 1], d[T]),
      inMarket: d[T] === 1,
      vote: vote[T],
      since: bars.t[since],
      ...plan(ind.c[T], ind.atr14[T], account, riskPct),
    },
    experts,
    learner: { ...brain.learner, contributions },
    backtest: {
      from: bars.t[start + 1], to: bars.t[T],
      ai, hold,
      trades: tradeStats(trades),
      lastTrades: trades.slice(-12).reverse().map((tr) => ({
        in: bars.t[tr.entryAt] ?? null, out: bars.t[tr.exitAt] ?? null, ret: tr.ret, open: !!tr.open,
      })),
      exposure: span(d).reduce((a, b) => a + b, 0) / (T - start),
    },
    // Thinned series for the charts (about 300 points).
    chart: (() => {
      const step = Math.max(1, Math.floor((T - start) / 300));
      const aiEq = equityCurve(span(brain.aiRet));
      const holdEq = equityCurve(span(brain.holdRet));
      const pts = [];
      for (let k = 0; k < aiEq.length; k += step) {
        const t = start + 1 + k;
        pts.push({ day: bars.t[t], price: ind.c[t], ai: aiEq[k], hold: holdEq[k], in: d[t] });
      }
      const k = aiEq.length - 1;
      if (pts.length && pts[pts.length - 1].day !== bars.t[T]) pts.push({ day: bars.t[T], price: ind.c[T], ai: aiEq[k], hold: holdEq[k], in: d[T] });
      return pts;
    })(),
    // Recent signals, for the "what it said lately" list.
    recent: (() => {
      const out = [];
      for (let t = Math.max(start + 1, T - 250); t <= T; t++) if (d[t] !== d[t - 1]) out.push({ day: bars.t[t], action: d[t] ? 'buy' : 'sell', price: ind.c[t] });
      return out.reverse();
    })(),
    tail: tailOf(bars, ind.c, d, start),
    options: brain.options,
  };
};
