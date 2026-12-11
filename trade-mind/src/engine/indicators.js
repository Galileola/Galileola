// Classic technical indicators. Every value at index t uses data up to and
// including t only, so nothing looks into the future. Missing values are NaN.

export const sma = (x, n) => {
  const out = new Array(x.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i];
    if (i >= n) sum -= x[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
};

export const ema = (x, n) => {
  const out = new Array(x.length).fill(NaN);
  const k = 2 / (n + 1);
  let prev = NaN;
  for (let i = 0; i < x.length; i++) {
    if (Number.isNaN(x[i])) continue;
    prev = Number.isNaN(prev) ? x[i] : prev + k * (x[i] - prev);
    out[i] = prev;
  }
  return out;
};

// Wilder's RSI.
export const rsi = (c, n = 14) => {
  const out = new Array(c.length).fill(NaN);
  let gain = 0, loss = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    const g = d > 0 ? d : 0, l = d < 0 ? -d : 0;
    if (i <= n) {
      gain += g / n; loss += l / n;
      if (i < n) continue;
    } else {
      gain = (gain * (n - 1) + g) / n;
      loss = (loss * (n - 1) + l) / n;
    }
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
};

export const macd = (c, fast = 12, slow = 26, signal = 9) => {
  const f = ema(c, fast), s = ema(c, slow);
  const line = c.map((_, i) => (i < slow - 1 ? NaN : f[i] - s[i]));
  const sig = ema(line, signal);
  return { line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
};

// Wilder's average true range.
export const atr = (h, l, c, n = 14) => {
  const out = new Array(c.length).fill(NaN);
  let avg = 0;
  for (let i = 1; i < c.length; i++) {
    const tr = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    if (i <= n) {
      avg += tr / n;
      if (i === n) out[i] = avg;
    } else {
      avg = (avg * (n - 1) + tr) / n;
      out[i] = avg;
    }
  }
  return out;
};

export const rollingStd = (x, n) => {
  const out = new Array(x.length).fill(NaN);
  let s = 0, s2 = 0, count = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (!Number.isNaN(v)) { s += v; s2 += v * v; count++; }
    if (i >= n) {
      const old = x[i - n];
      if (!Number.isNaN(old)) { s -= old; s2 -= old * old; count--; }
    }
    if (i >= n - 1 && count > 1) {
      const m = s / count;
      out[i] = Math.sqrt(Math.max(0, s2 / count - m * m));
    }
  }
  return out;
};

// Highest / lowest value of the n bars before t (t itself excluded), for breakouts.
const rollingExtreme = (x, n, pick) => {
  const out = new Array(x.length).fill(NaN);
  const dq = [];
  for (let i = 0; i < x.length; i++) {
    if (i >= n) out[i] = x[dq[0]];
    while (dq.length && pick(x[i], x[dq[dq.length - 1]])) dq.pop();
    dq.push(i);
    while (dq[0] <= i - n) dq.shift();
  }
  return out;
};
export const priorMax = (x, n) => rollingExtreme(x, n, (a, b) => a >= b);
export const priorMin = (x, n) => rollingExtreme(x, n, (a, b) => a <= b);

export const pctChange = (c, n) => c.map((v, i) => (i >= n ? v / c[i - n] - 1 : NaN));
