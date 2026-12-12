// The Trading 212 connection for the whole app: account summary, positions,
// pending orders, the instrument list and currency rates, plus sending orders.
// Orders are only ever sent by place(), which the order screen calls after the
// person has reviewed and confirmed that exact order.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient, T212Error } from './t212';
import { loadCreds, saveCreds, clearCreds, brokerSupported, TEST_URL } from './keys';
import { buildIndex, matchTicker, pairOf } from './match';
import { fetchYahoo } from '../data/yahoo';

const SUMMARY_FRESH_MS = 30 * 1000;
const RATE_FRESH_MS = 60 * 60 * 1000;
const empty = { status: 'off', env: null, summary: null, positions: [], orders: [], index: null, rates: {}, error: null, at: 0, busy: false, unsure: false };

const makeClient = (c) => createClient({ ...c, baseUrl: TEST_URL || undefined });

// Units of the second currency per unit of the first, e.g. "EURUSD" -> 1.08.
const fetchRate = async (pair) => {
  if (TEST_URL) {
    const res = await fetch(`${TEST_URL}/fx/${pair}`);
    if (!res.ok) throw new Error('fx');
    return (await res.json()).rate;
  }
  const bars = await fetchYahoo(`${pair}=X`);
  return (bars.live && bars.live.price) || bars.c[bars.c.length - 1];
};

export function useBroker({ onLog } = {}) {
  const [b, setB] = useState(empty);
  const ref = useRef(empty);
  const client = useRef(null);
  const inflight = useRef(null);
  const sending = useRef(false);
  const rateAt = useRef({});
  const wanted = useRef(new Set()); // currencies of the stocks on the list
  const instrumentsWait = useRef(null);

  const set = useCallback((change) => {
    ref.current = { ...ref.current, ...(typeof change === 'function' ? change(ref.current) : change) };
    setB(ref.current);
  }, []);

  const loadInstruments = async (c, put) => {
    if (ref.current.index) return;
    if (instrumentsWait.current && Date.now() < instrumentsWait.current) return;
    try {
      put({ index: buildIndex(await c.instruments()) });
    } catch (e) {
      if (e.code === 'rate') instrumentsWait.current = e.retryAt;
      throw e;
    }
  };

  // Rates between the account currency and every wanted currency, each
  // refreshed hourly. One that fails is tried again on the next refresh.
  const loadRates = async (put) => {
    const acc = ref.current.summary && ref.current.summary.currency;
    if (!acc) return;
    const got = {};
    for (const cur of wanted.current) {
      const pair = pairOf(cur, acc);
      if (!pair || got[pair] || (ref.current.rates[pair] && Date.now() - (rateAt.current[pair] || 0) < RATE_FRESH_MS)) continue;
      try {
        const r = await fetchRate(pair);
        if (r > 0) { got[pair] = r; rateAt.current[pair] = Date.now(); }
      } catch (e) {}
    }
    if (Object.keys(got).length) put({ rates: { ...ref.current.rates, ...got } });
  };

  // Reads the account; summary at most every 30 s unless forced. Resolves to
  // { ok }. A forced read waits for one already running, then reads again.
  const refresh = useCallback(async ({ force = false, currencies = [] } = {}) => {
    for (const cur of currencies) if (cur) wanted.current.add(cur);
    if (!client.current) return { ok: false };
    while (inflight.current) {
      if (!force) {
        // Joins the read already running, then fetches any rate it missed.
        const res = await inflight.current;
        const c = client.current;
        if (c && res.ok) await loadRates((x) => { if (client.current === c) set(x); });
        return res;
      }
      await inflight.current;
    }
    const c = client.current;
    if (!c) return { ok: false };
    // Ignores the answer if the person disconnected (or reconnected) meanwhile.
    const put = (x) => { if (client.current === c) set(x); };
    const run = (async () => {
      await null;
      put({ busy: true });
      try {
        const fresh = ref.current.summary && Date.now() - ref.current.at < SUMMARY_FRESH_MS;
        if (force || !fresh) put({ summary: await c.summary(), at: Date.now() });
        put({ positions: (await c.positions()) || [] });
        put({ orders: (await c.orders()) || [] });
        put({ status: 'on', error: null });
        await loadInstruments(c, put).catch(() => {});
        await loadRates(put);
        return { ok: client.current === c };
      } catch (e) {
        const error = e instanceof T212Error ? { code: e.code, message: e.message, scope: e.scope, retryAt: e.retryAt } : { code: 'unknown', message: String(e) };
        put({ error });
        if (e.code === 'badKey') put({ status: 'error' });
        return { ok: false, error };
      } finally {
        inflight.current = null;
        put({ busy: false });
      }
    })();
    inflight.current = run;
    return run;
  }, [set]);

  useEffect(() => {
    if (!brokerSupported) return;
    loadCreds().then((c) => {
      if (!c) return;
      client.current = makeClient(c);
      set({ status: 'on', env: c.env });
      refresh({ force: true });
    });
  }, [refresh, set]);

  // Checks the key with one read before saving it. Nothing is saved if it fails.
  const connect = useCallback(async ({ env, key, secret }) => {
    const c = makeClient({ env, key, secret });
    try {
      const summary = await c.summary();
      await saveCreds({ env, key, secret });
      client.current = c;
      set({ ...empty, status: 'on', env, summary, at: Date.now() });
      refresh();
      return { ok: true, summary };
    } catch (e) {
      return { ok: false, error: { code: e.code || 'unknown', message: e.message, scope: e.scope } };
    }
  }, [refresh, set]);

  const disconnect = useCallback(async () => {
    await clearCreds();
    client.current = null;
    instrumentsWait.current = null;
    rateAt.current = {};
    set(empty);
  }, [set]);

  const matchFor = useCallback((symbol, currency) => matchTicker(ref.current.index, symbol, currency), []);

  // kind: 'market' (quantity > 0 buys, < 0 sells) or 'stop' (stop-loss: a
  // negative quantity sells when the price falls to stopPrice).
  // Never retried: on no answer it reports maybeSent and blocks every further
  // order (on any stock) until the account has been read again and checked.
  const place = useCallback(async ({ kind, symbol, instrument, quantity, stopPrice }) => {
    if (!client.current) return { ok: false, error: { code: 'off' } };
    if (sending.current) return { ok: false, error: { code: 'busy' } };
    if (ref.current.unsure) return { ok: false, error: { code: 'unsure' } };
    sending.current = true;
    const env = ref.current.env;
    const log = { at: Date.now(), env, symbol, ticker: instrument.ticker, name: instrument.name, cur: instrument.currencyCode, kind, side: quantity < 0 ? 'sell' : 'buy', qty: Math.abs(quantity), stop: kind === 'stop' ? stopPrice : null };
    try {
      const order = kind === 'stop'
        ? await client.current.stop(instrument.ticker, quantity, stopPrice)
        : await client.current.market(instrument.ticker, quantity);
      if (onLog) onLog({ ...log, id: order && order.id, status: (order && order.status) || 'SENT' });
      setTimeout(() => refresh({ force: true }), 2500);
      return { ok: true, order };
    } catch (e) {
      const err = { code: e.code || 'unknown', message: e.message, scope: e.scope, retryAt: e.retryAt, maybeSent: !!e.maybeSent };
      if (onLog) onLog({ ...log, id: null, status: err.maybeSent ? 'UNKNOWN' : 'FAILED', error: err.code });
      if (err.maybeSent) set({ unsure: true });
      return { ok: false, error: err };
    } finally {
      sending.current = false;
    }
  }, [onLog, refresh, set]);

  // After "may or may not have been placed": the person has looked at the
  // freshly read account, so new orders are allowed again.
  const checked = useCallback(() => set({ unsure: false }), [set]);

  const cancel = useCallback(async (id) => {
    if (!client.current) return { ok: false, error: { code: 'off' } };
    try {
      await client.current.cancel(id);
      setTimeout(() => refresh({ force: true }), 1500);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: { code: e.code || 'unknown', message: e.message, scope: e.scope, retryAt: e.retryAt } };
    }
  }, [refresh]);

  return { ...b, supported: brokerSupported, connect, disconnect, refresh, matchFor, place, cancel, checked };
}
