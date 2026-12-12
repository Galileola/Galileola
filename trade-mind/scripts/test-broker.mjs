// Unit tests for the Trading 212 client and matching/sizing helpers (no network, no account).
// Run: npm run test:broker
import assert from 'node:assert/strict';
const R = new URL('../src/broker/', import.meta.url).href;
const { createClient, base64, basicAuth, T212Error, GAP_MS } = await import(R + 't212.js');
const M = await import(R + 'match.js');

// Base64 matches Node's, including non-ASCII.
for (const x of ['', 'a', 'ab', 'abc', 'key:secret', '31d8_x:Yz+/=', 'ключ:秘密', '😀:x'])
  assert.equal(base64(x), Buffer.from(x, 'utf8').toString('base64'), x);
assert.equal(basicAuth(' K ', 'S\n'), 'Basic ' + Buffer.from('K:S').toString('base64'));

// Fake transport: records calls, returns scripted responses.
const calls = [];
let clock = 1_000_000;
const sleeps = [];
const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, text: async () => (body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body)), headers: { get: (n) => headers[n.toLowerCase()] ?? null } });
let script = [];
const fetcher = async (url, init) => { calls.push({ url, ...init, body: init.body && JSON.parse(init.body) }); const next = script.shift(); if (next instanceof Error) throw next; return next; };
const c = createClient({ env: 'demo', key: 'K', secret: 'S', fetcher, now: () => clock, sleep: async (ms) => { sleeps.push(ms); clock += ms; } });

script = [res(200, { id: 7, currency: 'EUR', totalValue: 1000, cash: { availableToTrade: 500 } })];
const sum = await c.summary();
assert.equal(sum.currency, 'EUR');
assert.equal(calls[0].url, 'https://demo.trading212.com/api/v0/equity/account/summary');
assert.equal(calls[0].method, 'GET');
assert.equal(calls[0].headers.Authorization, 'Basic ' + Buffer.from('K:S').toString('base64'));

// Second summary within 5 s waits for the gap.
script = [res(200, { id: 7 })];
await c.summary();
assert.equal(sleeps.at(-1), GAP_MS.summary);

// Market buy and sell: positive and negative quantity, extendedHours false.
script = [res(200, { id: 11, status: 'NEW' }), res(200, { id: 12, status: 'NEW' })];
const o1 = await c.market('NVDA_US_EQ', 3);
const o2 = await c.market('NVDA_US_EQ', -1.5);
assert.deepEqual(calls.at(-2).body, { ticker: 'NVDA_US_EQ', quantity: 3, extendedHours: false });
assert.deepEqual(calls.at(-1).body, { ticker: 'NVDA_US_EQ', quantity: -1.5, extendedHours: false });
assert.equal(calls.at(-1).url, 'https://demo.trading212.com/api/v0/equity/orders/market');
assert.equal(calls.at(-1).headers['Content-Type'], 'application/json');
assert.equal(o1.id, 11); assert.equal(o2.id, 12);

// Stop-loss.
script = [res(200, { id: 13 })];
await c.stop('NVDA_US_EQ', -3, 95.2);
assert.deepEqual(calls.at(-1).body, { ticker: 'NVDA_US_EQ', quantity: -3, stopPrice: 95.2, timeValidity: 'GOOD_TILL_CANCEL' });

// Cancel.
script = [res(200, null)];
assert.equal(await c.cancel(13), null);
assert.equal(calls.at(-1).method, 'DELETE');
assert.ok(calls.at(-1).url.endsWith('/equity/orders/13'));

// Errors.
const fails = async (fn, code, check = () => {}) => { try { await fn(); assert.fail('no error'); } catch (e) { assert.ok(e instanceof T212Error, String(e)); assert.equal(e.code, code, e.message); check(e); } };
script = [res(401, 'Bad API key')]; await fails(() => c.positions(), 'badKey');
script = [res(403, '')]; await fails(() => c.orders(), 'scope', (e) => assert.equal(e.scope, 'orders:read'));
script = [res(403, '')]; await fails(() => c.market('X', 1), 'scope', (e) => assert.equal(e.scope, 'orders:execute'));
script = [res(400, { code: 'InsufficientFreeForStocksBuy', message: 'Not enough cash' })]; await fails(() => c.market('X', 1), 'rejected', (e) => assert.equal(e.message, 'Not enough cash'));
script = [res(400, 'plain words')]; await fails(() => c.market('X', 1), 'rejected', (e) => assert.equal(e.message, 'plain words'));
script = [res(404, '')]; await fails(() => c.cancel(1), 'notFound');
// No answer to an order: maybeSent, and the client does NOT retry it.
const before = calls.length;
script = [new TypeError('Network request failed')]; await fails(() => c.market('X', 1), 'network', (e) => assert.equal(e.maybeSent, true));
assert.equal(calls.length, before + 1, 'order must not be retried');
script = [Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })]; await fails(() => c.stop('X', -1, 1), 'timeout', (e) => assert.equal(e.maybeSent, true));
script = [new TypeError('Network request failed')]; await fails(() => c.positions(), 'network', (e) => assert.equal(e.maybeSent, false));
script = [res(502, 'bad gateway')]; await fails(() => c.market('X', 1), 'server', (e) => assert.equal(e.maybeSent, true));
// 429: the next call to that endpoint waits until the reset time.
script = [res(429, '', { 'x-ratelimit-reset': String(Math.floor(clock / 1000) + 30) })];
await fails(() => c.positions(), 'rate', (e) => assert.ok(e.retryAt > clock));
script = [res(200, [])];
const t0 = clock; await c.positions(); assert.ok(clock - t0 >= 29000, 'waited for reset');

// Live host.
const live = createClient({ env: 'live', key: 'a', secret: 'b', fetcher: async (u) => { calls.push({ url: u }); return res(200, []); } });
await live.positions();
assert.equal(calls.at(-1).url, 'https://live.trading212.com/api/v0/equity/positions');
assert.throws(() => createClient({ env: 'paper', key: 'a', secret: 'b' }));

// ---- matching
const list = [
  { ticker: 'NVDA_US_EQ', shortName: 'NVDA', name: 'NVIDIA', currencyCode: 'USD', type: 'STOCK' },
  { ticker: 'SPY_US_EQ', shortName: 'SPY', name: 'SPDR S&P 500', currencyCode: 'USD', type: 'ETF' },
  { ticker: 'BRK_B_US_EQ', shortName: 'BRK.B', name: 'Berkshire B', currencyCode: 'USD', type: 'STOCK' },
  { ticker: 'VODl_EQ', shortName: 'VOD', name: 'Vodafone', currencyCode: 'GBX', type: 'STOCK' },
  { ticker: 'VOD_US_EQ', shortName: 'VOD', name: 'Vodafone ADR', currencyCode: 'USD', type: 'STOCK' },
  { ticker: 'SAPd_EQ', shortName: 'SAP', name: 'SAP', currencyCode: 'EUR', type: 'STOCK' },
  { ticker: 'SAP_US_EQ', shortName: 'SAP', name: 'SAP ADR', currencyCode: 'USD', type: 'STOCK' },
  { ticker: 'DUPa_EQ', shortName: 'DUP', name: 'Dup A', currencyCode: 'EUR', type: 'STOCK' },
  { ticker: 'DUPb_EQ', shortName: 'DUP', name: 'Dup B', currencyCode: 'EUR', type: 'STOCK' },
  { ticker: 'BTC', shortName: 'BTC', currencyCode: 'USD', type: 'CRYPTO' },
];
const idx = M.buildIndex(list);
assert.equal(idx.size, 9);
assert.equal(M.matchTicker(idx, 'NVDA', 'USD').ticker, 'NVDA_US_EQ');
assert.equal(M.matchTicker(idx, 'SPY', 'USD').ticker, 'SPY_US_EQ');
assert.equal(M.matchTicker(idx, 'BRK-B', 'USD').ticker, 'BRK_B_US_EQ');
assert.equal(M.matchTicker(idx, 'VOD.L', 'GBp').ticker, 'VODl_EQ');
assert.equal(M.matchTicker(idx, 'VOD', 'USD').ticker, 'VOD_US_EQ');
assert.equal(M.matchTicker(idx, 'SAP.DE', 'EUR').ticker, 'SAPd_EQ');
assert.equal(M.matchTicker(idx, 'DUP.PA', 'EUR'), null, 'ambiguous -> none');
assert.equal(M.matchTicker(idx, 'LHV1T.TL', 'EUR'), null, 'not offered');
assert.equal(M.matchTicker(idx, 'NVDA', 'EUR'), null, 'currency mismatch');
assert.equal(M.matchTicker(idx, '^GSPC', 'USD'), null);
assert.equal(M.matchTicker(idx, 'BTC', 'USD'), null, 'crypto not tradable here');
assert.equal(M.matchTicker(null, 'NVDA', 'USD'), null);

// ---- money
assert.equal(M.pairOf('USD', 'EUR'), 'USDEUR');
assert.equal(M.pairOf('GBX', 'GBP'), null);
const rates = { EURUSD: 1.1, GBPEUR: 1.2 };
assert.ok(Math.abs(M.convert(100, 'EUR', 'USD', rates) - 110) < 1e-9);
assert.ok(Math.abs(M.convert(110, 'USD', 'EUR', rates) - 100) < 1e-9, 'inverse pair');
assert.equal(M.convert(1000, 'GBX', 'GBP', {}), 10);
assert.ok(Math.abs(M.convert(1000, 'GBX', 'EUR', rates) - 12) < 1e-9);
assert.ok(Number.isNaN(M.convert(1, 'USD', 'SEK', rates)));
assert.equal(M.convert(5, 'USD', 'USD', {}), 5);

// ---- sizing: price 100, stop 90, account 10 000, 1% risk -> 10 shares by risk
assert.deepEqual(M.sizeBuy({ price: 100, stop: 90, total: 10000, cash: 10000, riskPct: 1 }), { qty: 10, limit: 'risk' });
assert.deepEqual(M.sizeBuy({ price: 100, stop: 99, total: 10000, cash: 10000, riskPct: 1 }), { qty: 25, limit: 'quarter' });
assert.deepEqual(M.sizeBuy({ price: 100, stop: 90, total: 10000, cash: 505, riskPct: 1 }), { qty: 4, limit: 'cash' });
assert.deepEqual(M.sizeBuy({ price: 100, stop: 90, total: 10000, cash: 10000, riskPct: 1, maxQty: 3 }), { qty: 3, limit: 'max' });
assert.equal(M.sizeBuy({ price: 100, stop: 90, total: NaN, cash: 1, riskPct: 1 }).qty, 0);
assert.equal(M.sizeBuy({ price: 100, stop: 90, total: 10000, cash: 50, riskPct: 1 }).qty, 0);

// ---- quantities
assert.equal(M.parseQty('12'), 12); assert.equal(M.parseQty('0,5'), 0.5); assert.equal(M.parseQty(' .25 '), 0.25); assert.equal(M.parseQty('3.'), 3);
for (const bad of ['', 'abc', '-1', '1e3', '1.2.3', '12 shares']) assert.ok(Number.isNaN(M.parseQty(bad)), bad);
assert.equal(M.qtyText(1.234567), '1.2346'); assert.equal(M.qtyText(12), '12');
assert.equal(M.roundPrice(95.2049), 95.2); assert.equal(M.roundPrice(0.123456), 0.1235);
const orders = [{ id: 1, ticker: 'NVDA_US_EQ', type: 'STOP', side: 'SELL', quantity: -3 }, { id: 2, ticker: 'SPY_US_EQ', type: 'LIMIT', quantity: 1 }];
assert.equal(M.ordersOf(orders, 'NVDA_US_EQ').length, 1);
assert.equal(M.hasStopLoss(M.ordersOf(orders, 'NVDA_US_EQ')), true);
assert.equal(M.hasStopLoss(M.ordersOf(orders, 'SPY_US_EQ')), false);
assert.equal(M.sideOf({ quantity: -2 }), 'sell');
assert.equal(M.positionOf([{ instrument: { ticker: 'NVDA_US_EQ' }, quantity: 2 }], 'NVDA_US_EQ').quantity, 2);
console.log('unit tests passed:', calls.length, 'requests checked');
