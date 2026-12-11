// App-wide settings that rarely change.

// The S&P 500 fund: the AI's "market" reference for every stock.
export const BENCHMARK = 'SPY';

export const DEFAULT_WATCHLIST = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'TSLA'];

// Daily price files published with the web version (see scripts/fetch-data.mjs
// and .github/workflows/trade-mind-data.yml). The web app reads them from its
// own folder first; the phone app falls back to them if Yahoo can't be reached.
export const PAGES_DATA_URL = 'https://galileola.github.io/Galileola/trade/data';
