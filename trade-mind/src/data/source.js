// Where prices come from, and the copy kept on the device.
//  - Phone app: straight from Yahoo Finance (any ticker), with the published
//    data files as a fallback.
//  - Web version: browsers can't read Yahoo directly, so it uses the data
//    files published next to the page, refreshed once a day.
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchYahoo } from './yahoo';
import { pack, unpack } from './pack';
import { PAGES_DATA_URL } from '../config';

export const isWeb = Platform.OS === 'web';
const FRESH_MS = 20 * 60 * 1000;
const key = (symbol) => `trade-mind:bars:${symbol}`;

export const cleanSymbol = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9.\-^=]/g, '');

const fetchJson = async (url) => {
  const res = await fetch(url, { cache: 'no-cache' });
  if (res.status === 404) throw Object.assign(new Error('not-found'), { code: 'not-found' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

const fromFiles = async (symbol) => {
  const file = `${encodeURIComponent(symbol)}.json`;
  const bases = isWeb ? ['data', PAGES_DATA_URL] : [PAGES_DATA_URL];
  let err, missing = false;
  for (const base of bases) {
    try { return unpack(await fetchJson(`${base}/${file}`)); } catch (e) { err = e; if (e.code === 'not-found') missing = true; }
  }
  throw missing ? Object.assign(new Error('not-found'), { code: 'not-found' }) : err;
};

const fetchFresh = async (symbol) => {
  if (isWeb) {
    // Browsers can't read Yahoo directly (no CORS), so the web version only
    // has the tickers published in its data folder.
    try { return await fromFiles(symbol); } catch (e) {
      throw e.code === 'not-found' ? Object.assign(new Error('web-missing'), { code: 'web-missing' }) : e;
    }
  }
  try { return await fetchYahoo(symbol); } catch (e) {
    if (e.message === 'not-found') throw Object.assign(new Error('not-found'), { code: 'not-found' });
    return fromFiles(symbol);
  }
};

// Returns { bars, at, stale } and keeps a copy for offline use.
export async function loadBars(symbol, { force = false } = {}) {
  let cached = null;
  try {
    const raw = await AsyncStorage.getItem(key(symbol));
    if (raw) cached = JSON.parse(raw);
  } catch (e) {}
  if (cached && !force && Date.now() - cached.at < FRESH_MS) return { bars: unpack(cached.data), at: cached.at };
  try {
    const bars = await fetchFresh(symbol);
    const at = Date.now();
    AsyncStorage.setItem(key(symbol), JSON.stringify({ at, data: pack(bars) })).catch(() => {});
    return { bars, at };
  } catch (e) {
    if (cached && e.code !== 'not-found') return { bars: unpack(cached.data), at: cached.at, stale: true };
    throw e;
  }
}

export const forgetBars = (symbol) => AsyncStorage.removeItem(key(symbol)).catch(() => {});

// Tickers available as web data files: [{ s, n, cur, ex }].
export async function webUniverse() {
  for (const base of ['data', PAGES_DATA_URL]) {
    try { return (await fetchJson(`${base}/index.json`)).symbols || []; } catch (e) {}
  }
  return [];
}
