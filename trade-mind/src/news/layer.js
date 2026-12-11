// The news layer: turns scored headlines into a daily news score and lets
// strong news change the AI's signal for a few days.
//
// News score for a moment in time: the weighted average of headline scores
// from the last 3 days, newer headlines counting more (half-weight after a
// day), scaled to -1..+1. Headlines that are not really about the company, and
// opinion pieces, count less.
//
// Strong news (score beyond ±0.4) changes the signal only when the price
// agrees on that day: bad news and the price fell, or good news and it rose.
// News is often priced in within hours, and a headline reader can be wrong;
// the price move is the check. The change then holds for 5 trading days, after
// which the AI's own signal takes over again.

export const NEWS = { windowH: 72, halfLifeH: 24, strong: 0.4, lean: 0.15, holdDays: 5 };

// Headlines published after the close count for the next trading day.
// (US close: 20:00 UTC in summer, 21:00 in winter. Tallinn: 13:00-14:00 UTC.)
const closeHourUTC = (symbol) => (/\.TL$/.test(symbol || '') ? 13 : 20);
export const cutoffOf = (day, symbol) => day * 864e5 + closeHourUTC(symbol) * 36e5;

export const newsScore = (items, atMs) => {
  let sw = 0, sws = 0, n = 0;
  for (const it of items || []) {
    const ageH = (atMs - it.t * 1000) / 36e5;
    if (ageH < 0 || ageH > NEWS.windowH || !Number.isFinite(it.score)) continue;
    const w = Math.pow(0.5, ageH / NEWS.halfLifeH) * (it.rel ?? 1);
    // A headline with nothing to say counts half in the average.
    sw += it.score === 0 ? w / 2 : w;
    sws += w * it.score;
    n++;
  }
  return { S: sws / Math.max(sw, 1) / 2, weight: sw, count: n };
};

export const levelOf = ({ S, weight }) =>
  weight < 0.05 ? 'none' : S <= -NEWS.strong ? 'strongBad' : S <= -NEWS.lean ? 'bad' : S >= NEWS.strong ? 'strongGood' : S >= NEWS.lean ? 'good' : 'neutral';

const actionOf = (before, now) => (now && !before ? 'buy' : !now && before ? 'sell' : now ? 'hold' : 'wait');

// The headline that pushed hardest in the given direction around a moment.
const driverOf = (items, atMs, dir) => {
  let best = null, bestV = 0;
  for (const it of items || []) {
    const ageH = (atMs - it.t * 1000) / 36e5;
    if (ageH < 0 || ageH > NEWS.windowH) continue;
    const v = Math.pow(0.5, ageH / NEWS.halfLifeH) * (it.rel ?? 1) * it.score * (dir ? 1 : -1);
    if (v > bestV) { bestV = v; best = it; }
  }
  return best;
};

// a: the result of analyze(); items: scored headlines.
// mode: 'off' | 'show' (score shown, signal untouched) | 'adjust'.
export const applyNews = (a, items, { mode = 'adjust', now = Date.now() } = {}) => {
  if (!a || a.error || !a.tail || mode === 'off') return a;
  const { days, close, pos } = a.tail;
  const L = days.length - 1;
  const symbol = a.symbol;

  // Walk the last few closes: each close is a decision for the next session.
  let active = null;
  const final = [], by = [];
  const check = (i, at, move, live) => {
    const sc = newsScore(items, at);
    const dir = sc.S <= -NEWS.strong ? 0 : sc.S >= NEWS.strong ? 1 : null;
    let pending = null;
    if (dir !== null) {
      const agrees = Number.isFinite(move) && (dir ? move > 0 : move < 0);
      if (agrees) {
        if (!active || active.dir !== dir) active = { dir, until: i + NEWS.holdDays, at, day: days[i], live };
        else active.until = i + NEWS.holdDays;
      } else if (!Number.isFinite(move) && (!active || active.dir !== dir)) pending = { dir, S: sc.S };
    }
    if (active && i >= active.until) active = null;
    return { sc, pending };
  };
  let score = null, pending = null;
  for (let i = 0; i <= L; i++) {
    ({ sc: score } = check(i, cutoffOf(days[i], symbol), i ? close[i] / close[i - 1] - 1 : NaN, false));
    final[i] = active ? active.dir : pos[i];
    by[i] = active && active.dir !== pos[i] ? 'news' : 'ai';
  }
  // After the last close, news that came out since still shapes the decision
  // for the next session. It can only be checked against a live price; without
  // one it waits ("pending") for the next close.
  if (now > cutoffOf(days[L], symbol) + 60e3) {
    const live = a.live && a.live.price > 0 ? a.live.price : null;
    ({ sc: score, pending } = check(L, now, live ? live / close[L] - 1 : NaN, true));
    final[L] = active ? active.dir : pos[L];
    by[L] = active && active.dir !== pos[L] ? 'news' : 'ai';
  }

  const sorted = [...(items || [])].sort((x, y) => y.t - x.t);
  const claude = sorted.filter((it) => it.by === 'claude').length;
  let since = null;
  for (let i = L; i > 0; i--) if (final[i] !== final[i - 1]) { since = days[i]; break; }
  const news = {
    mode,
    S: score.S, weight: score.weight, count: score.count,
    level: levelOf(score),
    items: sorted.slice(0, 15),
    total: sorted.length,
    reader: !sorted.length ? null : claude === sorted.length ? 'claude' : claude ? 'mixed' : 'words',
    pending,
    active: active ? {
      dir: active.dir,
      day: active.live ? null : active.day,
      daysLeft: Math.max(1, active.until - L),
      changes: by[L] === 'news',
      driver: driverOf(items, active.at, active.dir),
    } : null,
    tech: { action: a.signal.action, inMarket: a.signal.inMarket },
    withNews: { action: actionOf(L ? final[L - 1] : final[L], final[L]), inMarket: final[L] === 1, by: by[L] },
  };

  if (mode !== 'adjust' || by.every((b) => b === 'ai')) return { ...a, news };
  return {
    ...a,
    news,
    signal: {
      ...a.signal,
      action: news.withNews.action,
      inMarket: news.withNews.inMarket,
      since: since ?? a.signal.since,
      by: by[L],
      techAction: a.signal.action,
    },
  };
};
