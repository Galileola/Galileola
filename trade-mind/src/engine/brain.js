// The self-learning loop. It walks through the price history one day at a
// time, exactly as it would have lived through it:
//   1. learn from the day whose outcome has just become known,
//   2. look at today's numbers and let every expert vote,
//   3. score each expert on what really happened and re-weight them,
//   4. decide: be in the stock or out of it tomorrow.
// Every decision in the history was made before the AI saw the result, so the
// backtest is out-of-sample from start to finish.
import { computeIndicators, featureVector, Scaler, FEATURES, WARMUP } from './features.js';
import { OnlineLogistic } from './model.js';
import { makeExperts } from './experts.js';

// Styles trade return for fewer signals. In tests on 40 large stocks since 1990,
// no style beat simply holding on average; Patient came closest, Active cut the
// worst drops the most. The app shows each stock's own record so you can judge.
export const STYLES = {
  patient: { holdPrior: 20, enter: 0.5, exit: 0.3 },
  balanced: { holdPrior: 5, enter: 0.55, exit: 0.35 },
  active: { holdPrior: 1, enter: 0.6, exit: 0.4 },
};

export const DEFAULTS = {
  style: 'patient',
  horizon: 5,        // the learner predicts the move over the next 5 trading days
  cost: 0.001,       // 0.1% per buy or sell (commission + slippage)
  memory: 0.995,     // how fast old expert results fade (half-life about 140 days)
  trust: 8,          // how strongly the AI favours the experts that are winning
  learnDays: 126,    // learning time before the first decision counts
  warmup: WARMUP,    // first day the AI looks at (needs a year of history)
};

// A stock listed for under about 1.5 years cannot fill the full one-year
// warm-up. It runs on a short warm-up instead, with less to learn from.
export const YOUNG = { warmup: 60, learnDays: 40 };

export const resolveOptions = (options = {}) => {
  const base = { ...DEFAULTS, ...options };
  return { ...(STYLES[base.style] || STYLES.patient), ...base };
};

// Return of one strategy on day t when decisions are made at the close and
// carried out at the next day's open.
const dayReturn = (ind, t, dPrev2, dPrev1, cost) =>
  dPrev2 * (ind.o[t] / ind.c[t - 1] - 1) + dPrev1 * (ind.c[t] / ind.o[t] - 1) - cost * Math.abs(dPrev1 - dPrev2);

export const minimumBars = (o = DEFAULTS) => (o.warmup ?? WARMUP) + o.learnDays + 20;

export const runBrain = (bars, bench, options = {}) => {
  const o = resolveOptions(options);
  const n = bars.c.length;
  if (n < minimumBars(o)) return null;
  const ind = computeIndicators(bars, bench);
  const experts = makeExperts();
  const E = experts.length;
  const holdIdx = experts.findIndex((e) => e.kind === 'hold');
  const scaler = new Scaler(FEATURES.length);
  const logit = new OnlineLogistic(FEATURES.length);
  const z = new Array(n).fill(null);
  const W = o.warmup;
  const start = W + o.learnDays;

  const pos = experts.map(() => new Array(n).fill(0));
  const score = new Array(E).fill(0);
  const d = new Array(n).fill(0);
  const vote = new Array(n).fill(NaN);
  const prob = new Array(n).fill(NaN);
  const aiRet = new Array(n).fill(0);
  const holdRet = new Array(n).fill(0);
  const expertRet = experts.map(() => 0);
  const daily = o.diagnostics ? experts.map(() => []) : null;
  let hits = 0, judged = 0, ups = 0;
  let weights = new Array(E).fill(1 / E);

  for (let t = 1; t < n; t++) {
    // 1. Learn from the day whose `horizon`-day outcome is now known.
    const s = t - o.horizon;
    if (s >= W && z[s]) {
      const fwd = ind.c[t] / ind.c[s] - 1;
      logit.update(z[s], fwd > 0 ? 1 : 0);
      if (s >= start) {
        judged++;
        if (fwd > 0) ups++;
        if ((prob[s] > 0.5) === (fwd > 0)) hits++;
      }
    }

    // 3a. Score every expert (and the AI) on today's real result.
    if (t >= 2 && t > W) {
      for (let i = 0; i < E; i++) {
        const r = dayReturn(ind, t, pos[i][t - 2], pos[i][t - 1], o.cost);
        score[i] = o.memory * score[i] + Math.log(1 + r);
        if (t > start) {
          expertRet[i] = (1 + expertRet[i]) * (1 + r) - 1;
          if (daily) daily[i].push(r);
        }
      }
    }
    if (t > start) {
      aiRet[t] = dayReturn(ind, t, d[t - 2], d[t - 1], o.cost);
      holdRet[t] = ind.c[t] / ind.c[t - 1] - 1;
    }
    if (t < W) continue;

    // 2. Today's numbers and the learner's forecast.
    const raw = featureVector(ind, t, W);
    scaler.update(raw);
    z[t] = scaler.transform(raw);
    prob[t] = logit.predict(z[t]);
    const ctx = { p: prob[t] };

    // Every expert votes in (1) or out (0).
    for (let i = 0; i < E; i++) pos[i][t] = experts[i].decide(ind, t, pos[i][t - 1], ctx);

    // 3b. Re-weight: experts that have earned more recently get more say.
    // "Just hold it" starts with a head start, because stocks rise over time
    // and the others have to prove they do better.
    const logw = score.map((sc, i) => o.trust * sc + (i === holdIdx ? Math.log(o.holdPrior) : 0));
    const top = Math.max(...logw);
    const raws = logw.map((lw) => Math.exp(lw - top));
    const total = raws.reduce((a, b) => a + b, 0);
    weights = raws.map((r) => r / total);
    let v = 0;
    for (let i = 0; i < E; i++) v += weights[i] * pos[i][t];
    vote[t] = v;

    // 4. Decide, with a dead zone so it doesn't flip-flop around the middle.
    if (t >= start) d[t] = v >= o.enter ? 1 : v <= o.exit ? 0 : d[t - 1];
  }

  const T = n - 1;
  const zT = z[T];
  const rawT = featureVector(ind, T, W);
  return {
    ind, start, T, d, vote, prob, aiRet, holdRet,
    experts: experts.map((e, i) => ({
      id: e.id, kind: e.kind, params: e.params,
      weight: weights[i], position: pos[i][T], result: expertRet[i],
    })),
    learner: {
      seen: logit.seen,
      accuracy: judged ? hits / judged : NaN,
      baseRate: judged ? ups / judged : NaN,
      judged,
      probability: prob[T],
      contributions: zT ? logit.contributions(zT).map((value, j) => ({ feature: FEATURES[j], value, raw: rawT[j] })) : [],
    },
    options: o,
    daily,
  };
};
