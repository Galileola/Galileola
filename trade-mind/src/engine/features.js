// Turns price history into the numbers the AI looks at each day.
import { sma, ema, rsi, macd, atr, rollingStd, priorMax, priorMin, pctChange } from './indicators.js';

export const FEATURES = [
  'ret1', 'ret5', 'ret20', 'ret60', 'mom12', 'sma20', 'sma50', 'trend', 'rsi', 'macd',
  'boll', 'vol', 'volume', 'high52', 'low52', 'atr', 'mkt20', 'mktTrend', 'rel20',
];

// The first bar on which every feature exists.
export const WARMUP = 253;

const nan = (v) => (Number.isFinite(v) ? v : NaN);

// Aligns the benchmark (e.g. SPY) to the stock's dates by day number.
const alignBenchmark = (bars, bench) => {
  const out = new Array(bars.t.length).fill(NaN);
  if (!bench) return out;
  const byDay = new Map();
  bench.t.forEach((d, i) => byDay.set(d, bench.c[i]));
  let last = NaN;
  for (let i = 0; i < bars.t.length; i++) {
    const v = byDay.get(bars.t[i]);
    if (v !== undefined) last = v;
    out[i] = last;
  }
  return out;
};

export const computeIndicators = (bars, bench) => {
  const { o, h, l, c, v } = bars;
  const ret = pctChange(c, 1);
  const m = macd(c);
  const sd20 = rollingStd(c, 20);
  const s20 = sma(c, 20);
  const vol20 = rollingStd(ret, 20);
  const mkt = alignBenchmark(bars, bench);
  const ind = {
    o, h, l, c, v, ret,
    sma10: sma(c, 10), sma20: s20, sma50: sma(c, 50), sma100: sma(c, 100), sma200: sma(c, 200),
    ema20: ema(c, 20),
    rsi14: rsi(c, 14), rsi2: rsi(c, 2),
    macd: m.line, macdSignal: m.signal, macdHist: m.hist,
    atr14: atr(h, l, c, 14),
    bollB: c.map((x, i) => (sd20[i] > 0 ? (x - (s20[i] - 2 * sd20[i])) / (4 * sd20[i]) : NaN)),
    vol20,
    vol252: sma(vol20.map((x) => (Number.isNaN(x) ? 0 : x)), 252),
    volAvg20: sma(v.map((x) => x || 0), 20),
    ret5: pctChange(c, 5), ret20: pctChange(c, 20), ret60: pctChange(c, 60),
    ret120: pctChange(c, 120), ret252: pctChange(c, 252),
    hi20: priorMax(h, 20), lo10: priorMin(l, 10), hi55: priorMax(h, 55), lo20: priorMin(l, 20),
    hi252: priorMax(h, 252), lo252: priorMin(l, 252),
    mkt, mkt20: pctChange(mkt, 20), mktSma200: sma(mkt, 200),
  };
  return ind;
};

// Raw (unscaled) feature vector for bar t, or null while history is too short.
// Young stocks start earlier (warmup 60): features that need a longer window
// read as 0 until they exist.
export const featureVector = (ind, t, warmup = WARMUP) => {
  if (t < warmup) return null;
  const c = ind.c[t];
  const vol = ind.vol20[t], volLong = ind.vol252[t];
  const x = [
    ind.ret[t],
    ind.ret5[t],
    ind.ret20[t],
    ind.ret60[t],
    ind.c[t - 21] / ind.c[t - 252] - 1,
    c / ind.sma20[t] - 1,
    c / ind.sma50[t] - 1,
    ind.sma50[t] / ind.sma200[t] - 1,
    (ind.rsi14[t] - 50) / 50,
    ind.macdHist[t] / c,
    ind.bollB[t] - 0.5,
    volLong > 0 ? Math.log(vol / volLong) : 0,
    ind.volAvg20[t] > 0 && ind.v[t] > 0 ? Math.log(ind.v[t] / ind.volAvg20[t]) : 0,
    c / ind.hi252[t] - 1,
    c / ind.lo252[t] - 1,
    ind.atr14[t] / c,
    nan(ind.mkt20[t]) || 0,
    ind.mktSma200[t] > 0 ? ind.mkt[t] / ind.mktSma200[t] - 1 : 0,
    ind.ret20[t] - (nan(ind.mkt20[t]) || 0),
  ];
  return x.map((val) => (Number.isFinite(val) ? val : 0));
};

// Online standardiser: exponentially weighted mean and variance, updated only
// with values the model has already seen, so scaling never uses the future.
export class Scaler {
  constructor(n, halfLife = 500) {
    this.a = 1 - Math.pow(0.5, 1 / halfLife);
    this.mean = new Array(n).fill(0);
    this.var = new Array(n).fill(1);
    this.count = 0;
  }
  update(x) {
    this.count++;
    const a = this.count < 1 / this.a ? 1 / this.count : this.a;
    for (let j = 0; j < x.length; j++) {
      const d = x[j] - this.mean[j];
      this.mean[j] += a * d;
      this.var[j] = (1 - a) * (this.var[j] + a * d * d);
    }
  }
  transform(x) {
    return x.map((v, j) => {
      const sd = Math.sqrt(this.var[j]);
      const z = sd > 1e-12 ? (v - this.mean[j]) / sd : 0;
      return Math.max(-4, Math.min(4, z));
    });
  }
}
