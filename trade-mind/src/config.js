// App-wide settings that rarely change.

// The S&P 500 fund: the AI's "market" reference for every stock.
export const BENCHMARK = 'SPY';

export const DEFAULT_WATCHLIST = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'TSLA'];

// Daily price files published with the web version (see scripts/fetch-data.mjs
// and .github/workflows/trade-mind-data.yml). The web app reads them from its
// own folder first; the phone app falls back to them if Yahoo can't be reached.
export const PAGES_DATA_URL = 'https://galileola.github.io/Galileola/trade/data';

// Headline files published by the same daily job (scripts/fetch-news.mjs).
export const PAGES_NEWS_URL = PAGES_DATA_URL.replace(/data$/, 'news');

// The "AI stocks" group offered for one-tap adding. New listings first.
export const NEW_LISTINGS = ['ANT', 'CBRS'];
export const AI_STOCKS = [
  'ANT', 'CBRS', 'NVDA', 'AMD', 'AVGO', 'TSM', 'ARM', 'MU', 'SMCI', 'ANET', 'VRT', 'DELL',
  'CRWV', 'NBIS', 'ALAB', 'PLTR', 'SNOW', 'AI', 'MSFT', 'GOOGL', 'META', 'ORCL', 'SMH', 'AIQ',
];
