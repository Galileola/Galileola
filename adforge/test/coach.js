const assert = require('assert');
const { advise } = require('../lib/coach');

const rules = { minImpressions: 1000 };
const DAY = 86400000;
const now = Date.now();
const launch = (o = {}) => ({ launchedAt: now - DAY, days: 7, totalBudget: 35, mock: true, ...o });
const tot = (impressions, clicks, spend = 5) => ({ impressions, clicks, ctr: impressions ? +((clicks / impressions) * 100).toFixed(2) : 0, spend });
const ad = (id, impressions, ctr, status = 'ACTIVE') => ({ id, headline: 'Ad ' + id, status, impressions, clicks: Math.round((impressions * ctr) / 100), ctr, spend: 1 });
const codes = (r) => r.items.map((x) => x.code);

// real campaign that nobody switched on yet
assert.deepStrictEqual(codes(advise({ now, launch: launch({ mock: false }), totals: tot(0, 0, 0), rules })), ['turn_on']);

// too early: shows how many views so far, nothing else
let r = advise({ now, launch: launch(), totals: tot(400, 3), rules });
assert.deepStrictEqual(codes(r), ['too_early']);
assert.deepStrictEqual(r.items[0].vars, { seen: 400, min: 1000 });

// enough data, nothing wrong -> keep going
assert.deepStrictEqual(codes(advise({ now, launch: launch(), totals: tot(5000, 60), ads: [ad('a', 2500, 1.2), ad('b', 2500, 1.1)], rules })), ['keep_going']);

// views but no clicks at all
assert(codes(advise({ now, launch: launch(), totals: tot(3000, 0), rules })).includes('no_clicks'));

// own ads compared: the optimizer's pause suggestion and which ad works best (ratio rounded to 0.1)
r = advise({ now, launch: launch(), totals: tot(6000, 60), ads: [ad('a', 3000, 1.6), ad('b', 3000, 0.6)], rec: { action: 'pause', headline: 'Ad b' }, rules });
assert.deepStrictEqual(codes(r), ['pause_weak', 'best_ad']);
assert.deepStrictEqual(r.items[1].vars, { best: 'Ad a', worst: 'Ad b', ratio: 2.7 });
assert.strictEqual(r.bestAdId, 'a');
// ads with too little data are not compared
assert.strictEqual(advise({ now, launch: launch(), totals: tot(3000, 30), ads: [ad('a', 2500, 1.6), ad('b', 500, 0.2)], rules }).bestAdId, null);

// own campaigns over time (impression-weighted average of earlier campaigns that had enough data)
const earlier = [tot(10000, 100), tot(10000, 100), tot(300, 30) /* too little data, ignored */];
r = advise({ now, launch: launch(), totals: tot(5000, 75), earlier, rules });
assert.deepStrictEqual(r.items.find((x) => x.code === 'history_better').vars, { pct: 50, avg: 1, count: 2 });
r = advise({ now, launch: launch(), totals: tot(5000, 25), earlier, rules });
const worse = r.items.find((x) => x.code === 'history_worse');
assert.deepStrictEqual(worse.vars, { pct: 50, avg: 1, count: 2 });
assert.strictEqual(worse.kind, 'action', 'a worse campaign is something to act on');
assert(!codes(r).includes('keep_going'));
assert(codes(advise({ now, launch: launch(), totals: tot(5000, 52), earlier, rules })).includes('history_similar'));
assert(!codes(advise({ now, launch: launch(), totals: tot(5000, 52), earlier: [tot(500, 5)], rules })).some((c) => c.startsWith('history')), 'no comparison without earlier data');

// budget almost used
assert(codes(advise({ now, launch: launch(), totals: tot(5000, 50, 32), rules })).includes('budget_low'));

// ended: no pause or budget advice any more, comparisons stay
r = advise({ now, launch: launch({ launchedAt: now - 8 * DAY }), totals: tot(5000, 75, 35), ads: [ad('a', 2500, 1.6), ad('b', 2500, 0.6)], rec: { action: 'pause', headline: 'Ad b' }, earlier, rules });
assert.deepStrictEqual(codes(r), ['ended', 'best_ad', 'history_better']);

console.log('COACH OK');
