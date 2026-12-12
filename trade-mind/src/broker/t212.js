// Trading 212 Public API client (beta, v0). Reference: docs.trading212.com/api
//  - Practice (paper money): https://demo.trading212.com/api/v0
//  - Real money:             https://live.trading212.com/api/v0
// Every request carries HTTP Basic auth made of the API key (username) and the
// API secret (password). Only Invest and Stocks ISA accounts can use the API.
// Buys use a positive quantity, sells a negative one. Order endpoints are NOT
// idempotent: this client never retries an order on its own.

export const HOSTS = {
  demo: 'https://demo.trading212.com',
  live: 'https://live.trading212.com',
};

// Minimum gap between calls to each endpoint, from the documented limits
// (all limits are per account, whatever key or device makes the call).
export const GAP_MS = {
  summary: 5000, // 1 / 5 s
  positions: 1000, // 1 / 1 s
  orders: 5000, // 1 / 5 s
  instruments: 50000, // 1 / 50 s
  market: 1200, // 50 / min
  stop: 2000, // 1 / 2 s
  cancel: 1200, // 50 / min
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// UTF-8 safe Base64 (Hermes and old phones may lack btoa).
export const base64 = (text) => {
  const bytes = [];
  for (const ch of String(text)) {
    let c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (b === undefined ? '=' : B64[(n >> 6) & 63]) + (c === undefined ? '=' : B64[n & 63]);
  }
  return out;
};

export const basicAuth = (key, secret) => `Basic ${base64(`${String(key).trim()}:${String(secret).trim()}`)}`;

// code: badKey (401), scope (403), rate (429), timeout (408 or no answer),
// rejected (400), notFound (404), server (5xx), network, unknown.
// maybeSent: an order request may have reached Trading 212 although no answer
// came back, so sending it again could make a second order.
export class T212Error extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.code = code;
    Object.assign(this, extra);
  }
}

const SCOPE = { summary: 'account', positions: 'portfolio', orders: 'orders:read', instruments: 'metadata', market: 'orders:execute', stop: 'orders:execute', cancel: 'orders:execute' };

// Pulls a short readable reason out of an error body (its format isn't documented).
const reasonOf = (text) => {
  if (!text) return '';
  try {
    const j = JSON.parse(text);
    const r = j.message || j.errorMessage || j.detail || j.error || j.code || j.clarification || j.type;
    if (r) return String(typeof r === 'object' ? JSON.stringify(r) : r).slice(0, 200);
  } catch (e) {}
  return String(text).replace(/\s+/g, ' ').trim().slice(0, 200);
};

export function createClient({ env, key, secret, fetcher = fetch, baseUrl, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = 15000 }) {
  if (env !== 'demo' && env !== 'live') throw new Error('env must be demo or live');
  const base = `${baseUrl || HOSTS[env]}/api/v0/equity`;
  const auth = basicAuth(key, secret);
  const last = {};
  const blockedUntil = {};

  // Waits until the endpoint may be called again, then reserves the slot.
  const wait = async (name) => {
    const at = Math.max((last[name] || 0) + GAP_MS[name], blockedUntil[name] || 0);
    const ms = at - now();
    if (ms > 0) await sleep(ms);
    last[name] = now();
  };

  const call = async (name, method, path, body) => {
    await wait(name);
    const order = method !== 'GET';
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    let res;
    try {
      res = await fetcher(base + path, {
        method,
        headers: { Authorization: auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctl ? ctl.signal : undefined,
      });
    } catch (e) {
      const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e.message)));
      throw new T212Error(aborted ? 'timeout' : 'network', String((e && e.message) || e), { maybeSent: order });
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (res.ok) {
      const text = await res.text();
      if (!text) return null;
      try { return JSON.parse(text); } catch (e) { return text; }
    }
    const text = await res.text().catch(() => '');
    const reason = reasonOf(text);
    const h = (n) => (res.headers && res.headers.get ? res.headers.get(n) : null);
    switch (res.status) {
      case 400: throw new T212Error('rejected', reason || 'Failed validation');
      case 401: throw new T212Error('badKey', reason || 'Bad API key');
      case 403: throw new T212Error('scope', reason || `Scope ${SCOPE[name]} missing`, { scope: SCOPE[name] });
      case 404: throw new T212Error('notFound', reason || 'Not found');
      case 408: throw new T212Error('timeout', reason || 'Timed out', { maybeSent: order });
      case 429: {
        const reset = Number(h('x-ratelimit-reset'));
        const retryAt = Number.isFinite(reset) && reset > 0 ? reset * 1000 : now() + GAP_MS[name];
        blockedUntil[name] = retryAt;
        throw new T212Error('rate', reason || 'Rate limited', { retryAt });
      }
      default:
        throw new T212Error(res.status >= 500 ? 'server' : 'unknown', reason || `HTTP ${res.status}`, { status: res.status, maybeSent: order && res.status >= 500 });
    }
  };

  const num = (x) => Number(x);
  return {
    env,
    // { id, currency, totalValue, cash: { availableToTrade, inPies, reservedForOrders }, investments: {...} }
    summary: () => call('summary', 'GET', '/account/summary'),
    // [{ instrument: { ticker, name, isin, currency }, quantity, quantityAvailableForTrading, averagePricePaid, currentPrice, walletImpact: {...} }]
    positions: () => call('positions', 'GET', '/positions'),
    // Pending orders only (not yet filled, cancelled or expired).
    orders: () => call('orders', 'GET', '/orders'),
    // [{ ticker, shortName, name, isin, currencyCode, type, maxOpenQuantity, extendedHours }]
    instruments: () => call('instruments', 'GET', '/metadata/instruments'),
    market: (ticker, quantity) => call('market', 'POST', '/orders/market', { ticker, quantity: num(quantity), extendedHours: false }),
    stop: (ticker, quantity, stopPrice, timeValidity = 'GOOD_TILL_CANCEL') =>
      call('stop', 'POST', '/orders/stop', { ticker, quantity: num(quantity), stopPrice: num(stopPrice), timeValidity }),
    cancel: (id) => call('cancel', 'DELETE', `/orders/${encodeURIComponent(id)}`),
  };
}
