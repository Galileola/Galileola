// Reads daily prices from Yahoo Finance's public chart endpoint (unofficial,
// for personal use). Prices are adjusted for splits and dividends, so a 4-for-1
// split doesn't look like a 75% crash to the AI.

export const yahooUrl = (symbol, host = 'query1') =>
  `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10y&interval=1d&events=div%2Csplit&includeAdjustedClose=true`;

const round = (x) => (x >= 100 ? Math.round(x * 100) / 100 : Math.round(x * 1e4) / 1e4);

// Yahoo JSON -> { symbol, name, currency, exchange, t (day numbers), o, h, l, c, v, live }.
export const parseYahoo = (json, nowMs = Date.now()) => {
  const res = json && json.chart && json.chart.result && json.chart.result[0];
  if (!res || !res.timestamp) {
    const msg = json && json.chart && json.chart.error && json.chart.error.description;
    throw new Error(msg || 'No price data');
  }
  const m = res.meta || {};
  const q = (res.indicators.quote || [])[0] || {};
  const adj = res.indicators.adjclose && res.indicators.adjclose[0] && res.indicators.adjclose[0].adjclose;
  const off = m.gmtoffset || 0;
  const bars = { symbol: m.symbol, name: m.longName || m.shortName || m.symbol, currency: m.currency || '', exchange: m.fullExchangeName || m.exchangeName || '', t: [], o: [], h: [], l: [], c: [], v: [] };
  const stamps = [];
  res.timestamp.forEach((ts, i) => {
    const c = q.close && q.close[i];
    if (c == null || !(c > 0)) return;
    const f = adj && adj[i] > 0 ? adj[i] / c : 1;
    const o = q.open[i] > 0 ? q.open[i] : c;
    const day = Math.floor((ts + off) / 86400);
    if (bars.t.length && bars.t[bars.t.length - 1] === day) {
      // Yahoo sometimes repeats the latest day; keep the newer row.
      ['t', 'o', 'h', 'l', 'c', 'v'].forEach((k) => bars[k].pop());
      stamps.pop();
    }
    bars.t.push(day);
    bars.o.push(round(o * f));
    bars.h.push(round(Math.max(q.high[i] || c, o, c) * f));
    bars.l.push(round(Math.min(q.low[i] || c, o, c) * f));
    bars.c.push(round(c * f));
    bars.v.push(q.volume[i] || 0);
    stamps.push(ts);
  });
  if (!bars.c.length) throw new Error('No price data');

  // While the market is open, today's bar is still moving: keep it out of the
  // AI and show it as the live price instead.
  const reg = m.currentTradingPeriod && m.currentTradingPeriod.regular;
  const nowSec = nowMs / 1000;
  const partial = !!reg && stamps[stamps.length - 1] >= reg.start && nowSec < reg.end;
  const last = bars.c.length - 1;
  bars.live = {
    price: m.regularMarketPrice || bars.c[last],
    time: (m.regularMarketTime || stamps[last]) * 1000,
    open: partial,
  };
  if (partial) ['t', 'o', 'h', 'l', 'c', 'v'].forEach((k) => bars[k].pop());
  return bars;
};

export const fetchYahoo = async (symbol, fetcher = fetch) => {
  let lastErr;
  for (const host of ['query1', 'query2']) {
    try {
      const res = await fetcher(yahooUrl(symbol, host), { headers: { Accept: 'application/json' } });
      if (res.status === 404) throw Object.assign(new Error('not-found'), { fatal: true });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseYahoo(await res.json());
    } catch (e) {
      lastErr = e;
      if (e.fatal) break;
    }
  }
  throw lastErr;
};
