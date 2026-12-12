// Pure helpers between the app and Trading 212: which Trading 212 instrument a
// Yahoo ticker is, currency conversion, order sizing and quantity input.

// Yahoo quotes London prices in pence as "GBp"; Trading 212 calls that "GBX".
export const normCur = (c) => (c === 'GBp' ? 'GBX' : String(c || '').toUpperCase());

const TRADABLE = new Set(['STOCK', 'ETF']);
const US = '_US_EQ';

export function buildIndex(list) {
  const byTicker = new Map();
  const byShort = new Map();
  for (const i of Array.isArray(list) ? list : []) {
    if (!i || !i.ticker || !TRADABLE.has(i.type)) continue;
    byTicker.set(i.ticker, i);
    const k = String(i.shortName || '').toUpperCase();
    if (!k) continue;
    if (!byShort.has(k)) byShort.set(k, []);
    byShort.get(k).push(i);
  }
  return { byTicker, byShort, size: byTicker.size };
}

// The Trading 212 instrument for a Yahoo ticker, or null when there isn't
// exactly one clear match (better to offer no button than the wrong stock).
// US tickers ("AAPL", "BRK-B") map to *_US_EQ; others ("VOD.L") must match
// the short name and the currency of exactly one non-US instrument.
export function matchTicker(index, symbol, currency) {
  if (!index || !symbol || /[\^=]/.test(symbol)) return null;
  const dot = symbol.lastIndexOf('.');
  const suffix = dot > 0 ? symbol.slice(dot + 1) : '';
  const root = (dot > 0 ? symbol.slice(0, dot) : symbol).toUpperCase();
  const names = [...new Set([root, root.replace(/-/g, '.'), root.replace(/-/g, ''), root.replace(/-/g, '_')])];
  const cur = normCur(currency);
  if (!suffix) {
    if (cur && cur !== 'USD') return null;
    for (const n of names) {
      const i = index.byTicker.get(n + US);
      if (i && normCur(i.currencyCode) === 'USD') return i;
    }
    const found = names.flatMap((n) => index.byShort.get(n) || []).filter((i) => i.ticker.endsWith(US) && normCur(i.currencyCode) === 'USD');
    const uniq = [...new Map(found.map((i) => [i.ticker, i])).values()];
    return uniq.length === 1 ? uniq[0] : null;
  }
  if (!cur) return null;
  const found = names.flatMap((n) => index.byShort.get(n) || []).filter((i) => !i.ticker.endsWith(US) && normCur(i.currencyCode) === cur);
  const uniq = [...new Map(found.map((i) => [i.ticker, i])).values()];
  return uniq.length === 1 ? uniq[0] : null;
}

// Currency conversion with Yahoo FX pairs: rates["EURUSD"] = dollars per euro.
const unit = (c) => (c === 'GBX' ? ['GBP', 100] : [c, 1]);

export const pairOf = (from, to) => {
  const [a] = unit(normCur(from));
  const [b] = unit(normCur(to));
  return a === b ? null : `${a}${b}`;
};

export const convert = (amount, from, to, rates = {}) => {
  const [a, fa] = unit(normCur(from));
  const [b, fb] = unit(normCur(to));
  let x = amount / fa;
  if (a !== b) {
    const direct = rates[`${a}${b}`];
    const inverse = rates[`${b}${a}`];
    if (direct > 0) x *= direct;
    else if (inverse > 0) x /= inverse;
    else return NaN;
  }
  return x * fb;
};

// Whole shares to buy with the connected account: risk riskPct of the account
// between the price and the stop, never more than a quarter of the account,
// and no more than the cash available to trade (keeping 1% spare for currency
// fees and price moves). All amounts in the instrument's currency.
export function sizeBuy({ price, stop, total, cash, riskPct, maxQty }) {
  if (!(price > 0) || !(total > 0)) return { qty: 0, limit: 'none' };
  const caps = {
    risk: price > stop && stop > 0 ? (total * riskPct) / 100 / (price - stop) : Infinity,
    quarter: (total * 0.25) / price,
    cash: Math.max(0, (cash || 0) * 0.99) / price,
    max: maxQty > 0 ? maxQty : Infinity,
  };
  let limit = 'risk';
  for (const k of Object.keys(caps)) if (caps[k] < caps[limit]) limit = k;
  return { qty: Math.max(0, Math.floor(caps[limit])), limit };
}

// "12", "0.5" or "0,5" -> number; anything else -> NaN.
export const parseQty = (text) => {
  const v = String(text ?? '').trim().replace(',', '.');
  return /^(\d+\.?\d*|\.\d+)$/.test(v) ? Number(v) : NaN;
};

// Up to 4 decimals, without trailing zeros: 12, 0.5, 1.2346.
export const qtyText = (x) => (Number.isFinite(x) ? String(Math.round(x * 1e4) / 1e4) : '—');

export const roundPrice = (x) => (x >= 1 ? Math.round(x * 100) / 100 : Math.round(x * 1e4) / 1e4);

export const positionOf = (positions, ticker) =>
  (Array.isArray(positions) ? positions : []).find((p) => p && p.instrument && p.instrument.ticker === ticker) || null;

export const ordersOf = (orders, ticker) =>
  (Array.isArray(orders) ? orders : []).filter((o) => o && (o.ticker === ticker || (o.instrument && o.instrument.ticker === ticker)));

export const sideOf = (o) => (o.side ? String(o.side).toLowerCase() : Number(o.quantity) < 0 ? 'sell' : 'buy');

// A pending sell stop already protects the position.
export const hasStopLoss = (orders) => orders.some((o) => (o.type === 'STOP' || o.type === 'STOP_LIMIT') && sideOf(o) === 'sell');
