// One call that runs the whole AI on a stock and returns everything the app shows.
import { runBrain, DEFAULTS, STYLES, minimumBars, resolveOptions } from './brain.js';
import { metrics, equityCurve, tradesOf, tradeStats } from './backtest.js';

export { DEFAULTS, STYLES, minimumBars };
export { FEATURES } from './features.js';

// BUY: get in now. SELL: get out now. HOLD: stay in. WAIT: stay out.
const actionOf = (before, now) => (now && !before ? 'buy' : !now && before ? 'sell' : now ? 'hold' : 'wait');

export const analyze = (bars, bench, { account = 10000, riskPct = 1, ...options } = {}) => {
  const brain = runBrain(bars, bench, options);
  if (!brain) return { error: 'short', need: minimumBars(resolveOptions(options)), have: bars.c.length };
  const { ind, start, T, d, vote } = brain;
  const cost = brain.options.cost;

  const span = (arr) => arr.slice(start + 1, T + 1);
  const ai = metrics(span(brain.aiRet));
  const hold = metrics(span(brain.holdRet));
  const trades = tradesOf(ind, d, start, T, cost);
  let since = T;
  while (since > start && d[since - 1] === d[T]) since--;

  const price = ind.c[T];
  const atr = ind.atr14[T];
  const stop = price - 2 * atr;
  const riskCash = (account * riskPct) / 100;
  const shares = atr > 0 ? Math.max(0, Math.floor(Math.min(riskCash / (price - stop), (account * 0.25) / price))) : 0;

  const experts = [...brain.experts].sort((a, b) => b.weight - a.weight);
  const contributions = [...brain.learner.contributions].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

  return {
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
      price, atr, stop,
      shares, cost: shares * price, risk: shares * (price - stop),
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
    options: brain.options,
  };
};
