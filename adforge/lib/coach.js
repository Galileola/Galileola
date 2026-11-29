// Beginner advice ("What to do now") from a launched campaign's own numbers.
// No industry benchmarks: it only compares the client's ads with each other and with the client's own earlier
// campaigns. Each item is { code, kind, vars }; the text lives in the app dictionary as `advice.<code>`.
// kind: 'action' = something to do, 'good' = going well, 'info' = good to know.

const round1 = (x) => Math.round(x * 10) / 10;

// Best and weakest ad among those with enough data. ratio = how many times more often the best is clicked.
function bestAd(ads, min) {
  const ready = ads.filter((a) => a.impressions >= min).sort((a, b) => b.ctr - a.ctr);
  if (ready.length < 2) return null;
  const best = ready[0], worst = ready[ready.length - 1];
  if (!worst.ctr || best.ctr / worst.ctr < 1.2) return { id: best.id, item: null };
  return { id: best.id, item: { code: 'best_ad', kind: 'info', vars: { best: best.headline, worst: worst.headline, ratio: round1(best.ctr / worst.ctr) } } };
}

// This campaign's click rate against the client's earlier campaigns that had enough data (impression-weighted).
function compareHistory(totals, earlier, min) {
  const usable = earlier.filter((e) => e.impressions >= min);
  if (!usable.length || totals.impressions < min) return null;
  const imp = usable.reduce((s, e) => s + e.impressions, 0);
  const avg = (usable.reduce((s, e) => s + e.clicks, 0) / imp) * 100;
  if (!avg) return null;
  const ctr = (totals.clicks / totals.impressions) * 100;
  const pct = Math.round((ctr / avg - 1) * 100);
  const vars = { pct: Math.abs(pct), avg: +avg.toFixed(2), count: usable.length };
  if (pct >= 20) return { code: 'history_better', kind: 'good', vars };
  if (pct <= -20) return { code: 'history_worse', kind: 'action', vars };
  return { code: 'history_similar', kind: 'info', vars };
}

// launch: stored launch ({ launchedAt, days, totalBudget, mock }); totals: campaign insights;
// ads: per-ad report; rec: optimizer decision; earlier: totals of the client's earlier campaigns.
function advise({ now = Date.now(), launch, totals, ads = [], rec, earlier = [], rules }) {
  const min = rules.minImpressions;
  const items = [];
  const ended = now > launch.launchedAt + launch.days * 86400000;
  if (ended) items.push({ code: 'ended', kind: 'info' });
  else if (!launch.mock && !totals.impressions) return { items: [{ code: 'turn_on', kind: 'action' }], bestAdId: null };
  if (totals.impressions < min) {
    if (!ended) items.push({ code: 'too_early', kind: 'info', vars: { seen: totals.impressions, min } });
    return { items, bestAdId: null };
  }
  if (!totals.clicks) items.push({ code: 'no_clicks', kind: 'action' });
  if (!ended && rec && rec.action === 'pause') items.push({ code: 'pause_weak', kind: 'action', vars: { headline: rec.headline } });
  const best = bestAd(ads, min);
  if (best && best.item) items.push(best.item);
  const hist = compareHistory(totals, earlier, min);
  if (hist) items.push(hist);
  if (!ended && launch.totalBudget && totals.spend >= 0.9 * launch.totalBudget) items.push({ code: 'budget_low', kind: 'action' });
  if (!ended && !items.some((x) => x.kind === 'action')) items.push({ code: 'keep_going', kind: 'good' });
  return { items, bestAdId: best ? best.id : null };
}

module.exports = { advise };
