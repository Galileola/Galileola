// The strategy "experts". Each one looks at the indicators after the close of
// day t and says whether to be in the stock (1) or out (0) for the next day.
// The AI does not pick one in advance: it watches how each would have done and
// gives more say to whichever has been working lately for this stock.

const ok = (...v) => v.every(Number.isFinite);
// For a young stock, a trend rule whose window is longer than the history has
// no opinion yet; it then sits in the stock like "just hold it" until it does.
const ready = (...v) => v.every(Number.isFinite);

const stateful = (enter, exit) => (ind, t, prev) => {
  if (prev) return exit(ind, t) ? 0 : 1;
  return enter(ind, t) ? 1 : 0;
};

export const makeExperts = () => {
  const list = [];
  const add = (kind, params, decide) => list.push({ id: `${kind}:${params.join('/')}`, kind, params, decide });

  // Trend: fast moving average above the slow one.
  [[10, 50], [20, 100], [50, 200]].forEach(([f, s]) =>
    add('cross', [f, s], (ind, t) => (!ready(ind[`sma${f}`][t], ind[`sma${s}`][t]) ? 1 : ind[`sma${f}`][t] > ind[`sma${s}`][t] ? 1 : 0)));
  // Trend: price above its moving average.
  [50, 200].forEach((n) =>
    add('above', [n], (ind, t) => (!ready(ind[`sma${n}`][t]) ? 1 : ind.c[t] > ind[`sma${n}`][t] ? 1 : 0)));
  // Momentum: price higher than n days ago.
  [20, 60, 120, 252].forEach((n) =>
    add('momentum', [n], (ind, t) => (!ready(ind[`ret${n}`][t]) ? 1 : ind[`ret${n}`][t] > 0 ? 1 : 0)));
  // Breakout: buy a new n-day high, sell a new m-day low.
  [[20, 10, 'hi20', 'lo10'], [55, 20, 'hi55', 'lo20']].forEach(([n, m, hi, lo]) =>
    add('breakout', [n, m], stateful(
      (ind, t) => ok(ind[hi][t]) && ind.c[t] > ind[hi][t],
      (ind, t) => ok(ind[lo][t]) && ind.c[t] < ind[lo][t])));
  // Dip buying: RSI oversold, sell when it recovers.
  add('rsi', [14, 30, 55], stateful((ind, t) => ind.rsi14[t] < 30, (ind, t) => ind.rsi14[t] > 55));
  add('rsi', [2, 10, 70], stateful(
    (ind, t) => ind.rsi2[t] < 10 && ind.c[t] > ind.sma200[t],
    (ind, t) => ind.rsi2[t] > 70 || ind.c[t] < ind.sma200[t] * 0.95));
  // Dip buying: below the lower Bollinger band, sell at the middle.
  add('bollinger', [20, 2], stateful((ind, t) => ind.bollB[t] < 0, (ind, t) => ind.bollB[t] > 0.5));
  // MACD above its signal line.
  add('macd', [12, 26, 9], (ind, t) => (ok(ind.macd[t], ind.macdSignal[t]) && ind.macd[t] > ind.macdSignal[t] ? 1 : 0));
  // Calm market: volatility below its one-year average and the market in an uptrend.
  add('calm', [20, 252], (ind, t) => (!ready(ind.vol252[t]) ? 1 : ind.vol20[t] < ind.vol252[t] && !(ind.mkt[t] < ind.mktSma200[t]) ? 1 : 0));
  // The machine-learning model (its forecast comes from the brain, which trains it).
  add('ml', [5], (ind, t, prev, ctx) => (ctx.p > 0.53 ? 1 : ctx.p < 0.47 ? 0 : prev));
  // Baselines, so the AI can fall back to "just own it" or "stay in cash".
  add('hold', [], () => 1);
  add('cash', [], () => 0);
  return list;
};
