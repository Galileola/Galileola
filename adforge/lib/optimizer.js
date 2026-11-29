// Auto-optimizer: decides, from per-ad results, whether one ad should be paused.
// It only ever PAUSES ads. It never activates anything and never raises a budget. All ads of a campaign share
// one ad set budget, so pausing the weakest ad moves its share of the daily budget to the remaining ads.

// rules: { minImpressions, pauseBelowBestCtrShare }
// Returns { action, code, vars, reason }: `code` + `vars` are translated in the app, `reason` is the English text.
function decide(ads, rules) {
  const live = ads.filter((a) => a.status === 'ACTIVE');
  if (!ads.length) return { action: 'none', code: 'no_data', reason: 'No per-ad data for this campaign.' };
  if (live.length === 1) return { action: 'none', code: 'one_running', reason: 'Only one ad is running, so there is nothing to compare. The optimizer always keeps at least one ad running.' };
  if (!live.length) return { action: 'none', code: 'none_running', reason: 'No ads are running.' };
  const ready = live.filter((a) => a.impressions >= rules.minImpressions);
  if (ready.length < 2) return { action: 'none', code: 'collecting', vars: { min: rules.minImpressions }, reason: `Collecting data: at least 2 running ads need ${rules.minImpressions} impressions each before they are compared.` };
  const sorted = [...ready].sort((a, b) => b.ctr - a.ctr || a.spend - b.spend);
  const best = sorted[0], worst = sorted[sorted.length - 1];
  const limit = +(best.ctr * rules.pauseBelowBestCtrShare).toFixed(2);
  if (worst.ctr >= limit) {
    return { action: 'none', code: 'close', vars: { worst: worst.ctr, best: best.ctr, limit }, reason: `All compared ads are close enough: the weakest has CTR ${worst.ctr}%, the best ${best.ctr}%. An ad is paused only below ${limit}%.` };
  }
  return {
    action: 'pause', adId: worst.id, headline: worst.headline,
    code: 'pause', vars: { headline: worst.headline, ctr: worst.ctr, best: best.ctr, bestHeadline: best.headline },
    reason: `"${worst.headline}" has CTR ${worst.ctr}% against ${best.ctr}% for "${best.headline}". Pausing it moves its share of the daily budget to the ads that work better.`,
  };
}

module.exports = { decide };
