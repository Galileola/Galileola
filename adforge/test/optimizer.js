const assert = require('assert');
const { decide } = require('../lib/optimizer');

const rules = { minImpressions: 1000, pauseBelowBestCtrShare: 0.6 };
const ad = (id, status, impressions, ctr, spend = 10) => ({ id, headline: 'Ad ' + id, status, impressions, clicks: Math.round((impressions * ctr) / 100), ctr, spend });

// nothing to compare
assert.strictEqual(decide([], rules).action, 'none');
assert.strictEqual(decide([ad('a', 'ACTIVE', 5000, 2)], rules).action, 'none');
assert.strictEqual(decide([ad('a', 'ACTIVE', 5000, 2), ad('b', 'PAUSED', 5000, 0.1)], rules).action, 'none', 'never pauses the last running ad');

// not enough data yet
let r = decide([ad('a', 'ACTIVE', 5000, 2), ad('b', 'ACTIVE', 999, 0.1)], rules);
assert.strictEqual(r.action, 'none');
assert(/Collecting data/.test(r.reason));

// close enough: 1.3 >= 2 * 0.6
assert.strictEqual(decide([ad('a', 'ACTIVE', 5000, 2), ad('b', 'ACTIVE', 5000, 1.3)], rules).action, 'none');

// clear loser is paused, and only one per run
r = decide([ad('a', 'ACTIVE', 5000, 2), ad('b', 'ACTIVE', 5000, 1.5), ad('c', 'ACTIVE', 5000, 0.5)], rules);
assert.strictEqual(r.action, 'pause');
assert.strictEqual(r.adId, 'c');

// an ad still collecting data is not judged, even if its CTR looks bad
r = decide([ad('a', 'ACTIVE', 5000, 2), ad('b', 'ACTIVE', 5000, 1.9), ad('c', 'ACTIVE', 200, 0)], rules);
assert.strictEqual(r.action, 'none');

// equal CTR: the more expensive ad counts as weaker
r = decide([ad('a', 'ACTIVE', 5000, 2, 5), ad('b', 'ACTIVE', 5000, 0.5, 9), ad('c', 'ACTIVE', 5000, 0.5, 12)], rules);
assert.strictEqual(r.adId, 'c');

console.log('OPTIMIZER OK');
