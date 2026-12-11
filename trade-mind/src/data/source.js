// Where prices come from, and the copy kept on the device.
//  - Phone app: straight from Yahoo Finance (any ticker), with the published
//    data files as a fallback.
//  - Web version: browsers can't read Yahoo directly, so it uses the data
//    files published next to the page, refreshed once a day.
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchYahoo } from './yahoo';
import { pack, unpack } from './pack';
import { fetchNews, scoreItems, mergeItems } from '../news/yahoo';
import { PAGES_DATA_URL, PAGES_NEWS_URL } from '../config';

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

// Headlines for one stock: the published file (14 days, and Claude's scores
// when the daily job has an API key) plus, on the phone, Yahoo's latest.
// Every headline without a score gets one from the word reader.
const NEWS_FRESH_MS = 15 * 60 * 1000;
const newsKey = (symbol) => `trade-mind:news:${symbol}`;

export async function loadNews(symbol, name, { force = false } = {}) {
  let cached = null;
  try {
    const raw = await AsyncStorage.getItem(newsKey(symbol));
    if (raw) cached = JSON.parse(raw);
  } catch (e) {}
  if (cached && !force && Date.now() - cached.at < NEWS_FRESH_MS) return cached;
  const file = `${encodeURIComponent(symbol)}.json`;
  let published = null;
  for (const base of isWeb ? ['news', PAGES_NEWS_URL] : [PAGES_NEWS_URL]) {
    try { published = await fetchJson(`${base}/${file}`); break; } catch (e) {}
  }
  let live = [];
  if (!isWeb) { try { live = await fetchNews(symbol); } catch (e) {} }
  if (!published && !live.length && cached) return cached;
  const items = scoreItems(mergeItems(mergeItems(cached ? cached.items : [], published ? published.items : []), live), symbol, name);
  const out = { at: Date.now(), items };
  AsyncStorage.setItem(newsKey(symbol), JSON.stringify(out)).catch(() => {});
  return out;
}

export const forgetNews = (symbol) => AsyncStorage.removeItem(newsKey(symbol)).catch(() => {});
