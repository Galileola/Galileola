// Compact JSON form of a price history, used for the web data files and for
// the copy saved on the device. Days are stored as gaps from the previous day.
export const pack = (bars) => {
  const dt = bars.t.map((d, i) => (i ? d - bars.t[i - 1] : d));
  return {
    v: 1, s: bars.symbol, n: bars.name, cur: bars.currency, ex: bars.exchange,
    live: bars.live || null, dt, o: bars.o, h: bars.h, l: bars.l, c: bars.c, vol: bars.v,
  };
};

export const unpack = (p) => {
  const t = [];
  p.dt.forEach((g, i) => t.push(i ? t[i - 1] + g : g));
  return {
    symbol: p.s, name: p.n, currency: p.cur, exchange: p.ex, live: p.live || null,
    t, o: p.o, h: p.h, l: p.l, c: p.c, v: p.vol,
  };
};
