// Storage guarantees, run against the in-memory store and (with TEST_DATABASE_URL) MySQL/MariaDB:
// parallel campaign changes are all kept, credits never go below zero, a payment ref is credited once,
// and data survives a restart (a new store instance).
const assert = require('assert');
const path = require('path');
const os = require('os');
const { createStore, newId } = require('../lib/store');

async function run(env, label) {
  const store = createStore(env);
  await store.init();
  if (store.kind === 'mysql') await store.resetForTests();

  const u = await store.users.create({ id: newId('usr'), email: `s-${Date.now()}@t.co`, pass: 'x', createdAt: Date.now() });
  assert.strictEqual(u.credits, 0);
  await assert.rejects(store.users.create({ id: newId('usr'), email: u.email, pass: 'y' }), (e) => e.code === 'email_taken');
  assert.strictEqual(await store.credit(u.id, 30, 'signup bonus'), 30);

  // 40 parallel debits of 1 credit: exactly 30 succeed, balance ends at 0
  const results = await Promise.all(Array.from({ length: 40 }, () => store.debit(u.id, 1, 'copy')));
  assert.strictEqual(results.filter((x) => x != null).length, 30, `${label}: exactly 30 debits succeed`);
  assert.strictEqual((await store.users.get(u.id)).credits, 0);
  assert.strictEqual((await store.ledger(u.id, 500)).length, 31);

  // a payment ref is credited once, even when the webhook arrives twice at the same time
  const twice = await Promise.all([store.credit(u.id, 100, 'stripe purchase', 'stripe:cs_1'), store.credit(u.id, 100, 'stripe purchase', 'stripe:cs_1')]);
  assert.strictEqual(twice.filter((x) => x != null).length, 1, `${label}: payment credited once`);
  assert.strictEqual((await store.users.get(u.id)).credits, 100);
  assert.strictEqual(await store.credit('usr_missing', 5, 'x'), null, 'no credit for an unknown user');

  // profile updates keep other fields and never touch credits
  const up = await store.users.update(u.id, { business: 'Test Oy', credits: 99999 });
  assert.deepStrictEqual([up.business, up.credits, up.pass], ['Test Oy', 100, 'x']);

  // 25 parallel changes to one campaign: none is lost
  const c = await store.campaigns.create({ id: newId('cmp'), userId: u.id, name: 'C', copy: [], launch: null, createdAt: Date.now() });
  await Promise.all(Array.from({ length: 25 }, (_, i) => store.campaigns.update(c.id, (d) => { d.copy.push(i); })));
  const after = await store.campaigns.get(c.id);
  assert.strictEqual(after.copy.length, 25, `${label}: all 25 parallel changes kept`);
  assert.deepStrictEqual([...after.copy].sort((a, b) => a - b), Array.from({ length: 25 }, (_, i) => i));
  // a change that throws changes nothing; returning false changes nothing
  await assert.rejects(store.campaigns.update(c.id, (d) => { d.name = 'X'; throw new Error('cancel'); }), /cancel/);
  await store.campaigns.update(c.id, (d) => { d.name = 'Y'; return false; });
  assert.strictEqual((await store.campaigns.get(c.id)).name, 'C');

  // launched / auto-optimized lists follow the document
  await store.campaigns.update(c.id, (d) => { d.launch = { launchedAt: Date.now(), autoOptimize: true }; });
  assert.deepStrictEqual((await store.campaigns.launched(u.id)).map((x) => x.id), [c.id]);
  assert.deepStrictEqual((await store.campaigns.autoOptimized()).map((x) => x.id), [c.id]);
  await store.campaigns.update(c.id, (d) => { d.launch.autoOptimize = false; });
  assert.deepStrictEqual(await store.campaigns.autoOptimized(), []);

  // sessions: token works, wrong token does not, expired sessions are pruned
  const token = await store.sessions.create(u.id);
  assert.strictEqual((await store.sessions.user(token, 60000)).id, u.id);
  assert.strictEqual(await store.sessions.user('nope', 60000), null);
  await new Promise((ok) => setTimeout(ok, 5));
  await store.sessions.prune(1);
  assert.strictEqual(await store.sessions.user(token, 60000), null, 'pruned session no longer works');

  // jobs
  const j = await store.jobs.create({ id: newId('job'), userId: u.id, status: 'queued' });
  assert.strictEqual((await store.jobs.update(j.id, { status: 'done', resultUrl: 'u' })).status, 'done');

  // survives a restart: a new store instance reads the same data
  await store.close();
  const again = createStore(env);
  await again.init();
  assert.strictEqual((await again.users.byEmail(u.email)).credits, 100, `${label}: data survives a restart`);
  assert.strictEqual((await again.campaigns.get(c.id)).copy.length, 25);
  await again.close();
  console.log(`STORE OK (${label})`);
}

(async () => {
  await run({ DB_FILE: path.join(os.tmpdir(), `adforge-store-${Date.now()}.json`) }, 'memory');
  if (process.env.TEST_DATABASE_URL) await run({ DATABASE_URL: process.env.TEST_DATABASE_URL }, 'mysql');
})().catch((e) => { console.error('STORE FAIL:', e.message); process.exit(1); });
