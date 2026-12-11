// Turns daily returns into the numbers people use to judge a strategy.
const YEAR = 252;

export const metrics = (rets) => {
  const n = rets.length;
  if (!n) return null;
  let eq = 1, peak = 1, maxDD = 0, sum = 0, sum2 = 0;
  for (const r of rets) {
    eq *= 1 + r;
    if (eq > peak) peak = eq;
    maxDD = Math.min(maxDD, eq / peak - 1);
    sum += r; sum2 += r * r;
  }
  const mean = sum / n;
  const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  const years = n / YEAR;
  return {
    total: eq - 1,
    cagr: Math.pow(eq, 1 / years) - 1,
    vol: sd * Math.sqrt(YEAR),
    sharpe: sd > 0 ? (mean / sd) * Math.sqrt(YEAR) : 0,
    maxDD,
    years,
  };
};

export const equityCurve = (rets) => {
  let eq = 1;
  return rets.map((r) => (eq *= 1 + r));
};

// Round trips: in at the open after a "buy" close, out at the open after a "sell" close.
export const tradesOf = (ind, d, start, T, cost) => {
  const trades = [];
  let open = null;
  for (let t = start; t <= T; t++) {
    const prev = t > start ? d[t - 1] : 0;
    if (d[t] === prev) continue;
    const fill = t + 1 <= T ? ind.o[t + 1] : null;
    if (d[t] === 1) open = { signal: t, entry: fill, entryAt: t + 1 };
    else if (open) {
      trades.push({ ...open, exit: fill, exitAt: t + 1, ret: fill && open.entry ? fill / open.entry - 1 - 2 * cost : null });
      open = null;
    }
  }
  if (open && open.entry) trades.push({ ...open, exit: ind.c[T], exitAt: T, ret: ind.c[T] / open.entry - 1 - cost, open: true });
  return trades;
};

export const tradeStats = (trades) => {
  const closed = trades.filter((tr) => tr.ret !== null);
  const wins = closed.filter((tr) => tr.ret > 0);
  return {
    count: closed.length,
    winRate: closed.length ? wins.length / closed.length : NaN,
    avg: closed.length ? closed.reduce((a, tr) => a + tr.ret, 0) / closed.length : NaN,
  };
};
