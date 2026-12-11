// Headlines from Yahoo Finance's public search endpoint (unofficial, for
// personal use). Each story comes tagged with the tickers it is about.
import { scoreHeadline } from './words.js';

export const newsUrl = (symbol, count = 25, host = 'query1') =>
  `https://${host}.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=0&newsCount=${count}&enableFuzzyQuery=false`;

// Yahoo JSON -> [{ id, t (unix seconds), title, pub, link, tickers }], newest first.
export const parseNews = (json, symbol) => {
  const out = [];
  for (const n of (json && json.news) || []) {
    if (!n || !n.uuid || !n.title || !(n.providerPublishTime > 0)) continue;
    const related = Array.isArray(n.relatedTickers) ? n.relatedTickers : null;
    if (related && symbol && !related.includes(symbol)) continue;
    out.push({ id: n.uuid, t: n.providerPublishTime, title: String(n.title).trim(), pub: n.publisher || '', link: n.link || '', tickers: related ? related.length : 1 });
  }
  return out.sort((a, b) => b.t - a.t);
};

// Adds the word reader's score to items that have none yet.
export const scoreItems = (items, symbol, name) => items.map((it) => {
  if (it.by) return it;
  const { score, why, rel } = scoreHeadline(it.title, { symbol, name, tickers: it.tickers });
  return { ...it, score, why, rel, by: 'words' };
});

// Merges two item lists by id. A score from Claude beats one from the word
// reader; otherwise the newer copy wins.
export const mergeItems = (a = [], b = [], { maxAgeDays = 14, max = 60, now = Date.now() } = {}) => {
  const byId = new Map();
  for (const it of [...a, ...b]) {
    const old = byId.get(it.id);
    if (!old) byId.set(it.id, it);
    else if (old.by === 'claude' && it.by !== 'claude') byId.set(it.id, { ...it, score: old.score, why: old.why, rel: old.rel, by: old.by });
    else byId.set(it.id, { ...old, ...it });
  }
  const oldest = now / 1000 - maxAgeDays * 86400;
  return [...byId.values()].filter((it) => it.t >= oldest).sort((x, y) => y.t - x.t).slice(0, max);
};

export async function fetchNews(symbol, fetcher = fetch) {
  let err;
  for (const host of ['query1', 'query2']) {
    try {
      const res = await fetcher(newsUrl(symbol, 25, host));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseNews(await res.json(), symbol);
    } catch (e) { err = e; }
  }
  throw err;
}
