// Settings, watchlist and the live signal record, saved on the device
// (AsyncStorage, which is localStorage on the web).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_WATCHLIST } from '../config';

const KEY = 'trade-mind-v1';

const guessLang = () => {
  try {
    const loc = (typeof navigator !== 'undefined' && navigator.language) || Intl.DateTimeFormat().resolvedOptions().locale || '';
    if (/^ru/i.test(loc)) return 'ru';
    if (/^et/i.test(loc)) return 'et';
  } catch (e) {}
  return 'en';
};

export const freshState = () => ({
  v: 1, lang: guessLang(), style: 'patient', account: 10000, riskPct: 1, cost: 0.1,
  news: 'adjust',
  watchlist: [...DEFAULT_WATCHLIST], journal: [],
  orders: [],
});

// Orders sent to Trading 212 from this device, newest first (no keys here).
export const logOrder = (orders, entry) => [entry, ...(orders || [])].slice(0, 100);

export async function loadState() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) return { ...freshState(), ...JSON.parse(raw) };
  } catch (e) {}
  return freshState();
}

export const saveState = (state) => AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => {});

// Adds today's signal for a stock to the record when it is new: every BUY and
// SELL, plus the first signal the app gives for a stock on this device. Each
// entry notes who made the call: the AI ('ai') or strong news ('news'). If the
// news changes a call later the same day, the entry is updated.
export const recordSignal = (journal, a) => {
  if (!a || a.error) return journal;
  const id = `${a.symbol}:${a.date}`;
  const { action } = a.signal;
  const by = a.signal.by || 'ai';
  const old = journal.find((j) => j.id === id);
  if (old) {
    if (old.action === action && (old.by || 'ai') === by) return journal;
    if (action !== 'buy' && action !== 'sell' && old.action !== 'buy' && old.action !== 'sell') return journal;
    return journal.map((j) => (j.id === id ? { ...j, action, by, price: a.signal.price, at: Date.now() } : j));
  }
  const first = !journal.some((j) => j.symbol === a.symbol);
  if (!first && action !== 'buy' && action !== 'sell') return journal;
  return [{ id, symbol: a.symbol, day: a.date, action, by, price: a.signal.price, cur: a.currency, at: Date.now() }, ...journal].slice(0, 200);
};

// What happened after a recorded signal, given that stock's daily closes.
export const outcomeOf = (entry, prices, days = 5) => {
  if (!prices) return null;
  const i = prices.t.indexOf(entry.day);
  if (i < 0) return null;
  const last = prices.c.length - 1;
  const now = prices.c[last] / entry.price - 1;
  const bullish = entry.action === 'buy' || entry.action === 'hold';
  if (i + days > last) return { now, judged: false };
  const after = prices.c[i + days] / entry.price - 1;
  return { now, after, judged: true, right: bullish ? after > 0 : after < 0 };
};
