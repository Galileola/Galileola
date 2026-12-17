// Runs against the in-memory store by default. With TEST_DATABASE_URL (a MySQL/MariaDB database whose name ends in
// _test, emptied first) it runs the same checks against the real database code: npm run test:mysql
process.env.DB_FILE = require('path').join(require('os').tmpdir(), 'adforge-test-' + Date.now() + '.json');
// Always test in mock mode, whatever keys the shell has.
for (const k of ['ANTHROPIC_API_KEY', 'IMAGE_API_URL', 'VIDEO_API_URL', 'META_ACCESS_TOKEN', 'STRIPE_SECRET_KEY', 'META_MOCK_SPEED', 'DATABASE_URL', 'DB_NAME']) delete process.env[k];
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.CRON_KEY = 'test-cron-key-0123456789';
const assert = require('assert');
const app = require('../server');
const { store } = app;
const backdate = (id, ms) => store.campaigns.update(id, (d) => { d.launch.launchedAt -= ms; }); // simulate time passing

(async () => {
  await app.ready;
  if (store.kind === 'mysql') await store.resetForTests();
  console.log('storage:', store.kind);
})().catch((e) => { console.error('SMOKE FAIL (setup):', e.message); process.exit(1); }).then(() => {
const srv = app.listen(0, async () => {
  const base = 'http://localhost:' + srv.address().port;
  let token = '';
  const call = async (method, p, body, expect = 200) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let j; try { j = JSON.parse(text); } catch { j = text; }
    assert.strictEqual(r.status, expect, `${method} ${p} -> ${r.status} ${text.slice(0, 200)}`);
    return j;
  };
  try {
    const cfg = await call('GET', '/api/config');
    assert(cfg.markets.EE && cfg.markets.FI, 'markets served');

    assert.deepStrictEqual(cfg.uiLanguages, ['en', 'et', 'ru', 'fi']);
    assert.strictEqual((await call('POST', '/api/register', { email: 'bad', password: 'longenough1' }, 400)).code, 'email_invalid');
    const short = await call('POST', '/api/register', { email: 'x@y.co', password: 'short' }, 400);
    assert.deepStrictEqual([short.code, short.vars], ['password_short', { min: 8 }]);
    const reg = await call('POST', '/api/register', { email: 'a@b.co', password: 'longenough1', uiLang: 'fi' });
    assert.strictEqual(reg.user.uiLang, 'fi', 'app language saved at sign-up');
    token = reg.token;
    await call('POST', '/api/register', { email: 'a@b.co', password: 'longenough1' }, 409);
    assert.strictEqual((await call('POST', '/api/login', { email: 'a@b.co', password: 'wrong-pass' }, 401)).code, 'wrong_login');
    const lg = await call('POST', '/api/login', { email: 'a@b.co', password: 'longenough1' });
    token = lg.token;
    await call('GET', '/api/me');

    const me = await call('PATCH', '/api/me', { market: 'FI', business: 'Test Oy' });
    assert.strictEqual(me.market, 'FI');
    await call('PATCH', '/api/me', { market: 'ZZ' }, 400);
    assert.strictEqual((await call('PATCH', '/api/me', { uiLang: 'xx' }, 400)).code, 'unknown_language');
    assert.strictEqual((await call('PATCH', '/api/me', { uiLang: 'et' })).uiLang, 'et');
    await call('PATCH', '/api/me', { brandColor: 'red' }, 400);
    const bc = await call('PATCH', '/api/me', { brandColor: '#12ab34' });
    assert.strictEqual(bc.brandColor, '#12ab34');

    const c = await call('POST', '/api/campaigns', { name: 'Wool socks', description: 'Warm wool socks for winter' });
    // SSRF guard: literal private IPs, IPv6 loopback, carrier-grade NAT, and a hostname that resolves to loopback
    for (const url of ['http://127.0.0.1:1/x', 'http://[::1]/x', 'http://100.64.0.1/x', 'http://localhost:1/x']) {
      assert.strictEqual((await call('POST', '/api/campaigns', { url }, 400)).code, 'url_blocked', url);
    }
    assert.strictEqual((await call('POST', '/api/campaigns', { url: 'file:///etc/passwd' }, 400)).code, 'url_scheme');
    await call('POST', '/api/campaigns/' + c.id + '/launch', { dailyBudget: 5, days: 3 }, 400); // nothing generated yet

    let r = await call('POST', `/api/campaigns/${c.id}/copy`);
    assert.strictEqual(r.copy.length, 3);
    assert.strictEqual(r.credits, 29);
    r = await call('POST', `/api/campaigns/${c.id}/images`, { copyIndex: 0 });
    assert.deepStrictEqual(r.images.map((i) => i.size), ['feed', 'story', 'post']);
    r = await call('POST', `/api/campaigns/${c.id}/video`);
    for (let i = 0; i < 20; i++) {
      const j = await call('GET', '/api/jobs/' + r.job.id);
      if (j.status === 'done') { r = j; break; }
      await new Promise((ok) => setTimeout(ok, 400));
    }
    assert.strictEqual(r.status, 'done', 'video job finishes');

    r = await call('POST', `/api/campaigns/${c.id}/page`);
    assert.strictEqual(r.page.color, '#12ab34', 'page uses brand color');
    const ed = await call('PATCH', `/api/campaigns/${c.id}/page`, { hero: 'Edited <b>hero</b>', color: '#112233' });
    assert.strictEqual(ed.page.content.hero, 'Edited <b>hero</b>');
    const html = await (await fetch(base + '/p/' + c.id)).text();
    assert(html.includes('Edited &lt;b&gt;hero') && !html.includes('<b>hero'), 'page output escaped');

    const budgetErr = await call('POST', `/api/campaigns/${c.id}/launch`, { dailyBudget: 0, days: 3 }, 400);
    assert.deepStrictEqual([budgetErr.code, budgetErr.vars], ['budget_range', { min: 1, max: 500, currency: 'EUR' }]);
    const l = await call('POST', `/api/campaigns/${c.id}/launch`, { dailyBudget: 5, days: 3, copyIndexes: [0, 1, 2] });
    assert(l.launch.mock);
    assert.strictEqual(l.launch.status, 'PAUSED', 'campaign created paused, like the real one');
    assert.deepStrictEqual(l.launch.ads.map((a) => a.copyIndex), [0, 1, 2], 'one ad per picked copy');
    await call('POST', `/api/campaigns/${c.id}/launch`, { dailyBudget: 5, days: 3 }, 409);
    const an = await call('GET', `/api/campaigns/${c.id}/analytics`);
    assert(an.impressions > 0 && an.spend > 0, 'delivery starts right away (clicks may still be 0)');

    // report for the Analytics tab: fresh campaign -> too early, nothing to compare yet
    let rep = await call('GET', `/api/campaigns/${c.id}/report`);
    assert.deepStrictEqual(rep.advice.map((x) => x.code), ['too_early']);
    assert(rep.totals.impressions > 0 && rep.ads.length === 3 && rep.totals.spend <= l.launch.totalBudget);
    assert.strictEqual(rep.ads.filter((a) => a.best).length, 0);

    // auto-optimizer: waits for data, then pauses the clear loser, then stops when the rest are close
    let o = await call('GET', `/api/campaigns/${c.id}/ads`);
    assert.strictEqual(o.ads.length, 3);
    assert.strictEqual(o.recommendation.action, 'none');
    assert(/Collecting data/.test(o.recommendation.reason), o.recommendation.reason);
    assert.deepStrictEqual([o.recommendation.code, o.recommendation.vars], ['collecting', { min: 1000 }]);
    let r2 = await call('POST', `/api/campaigns/${c.id}/optimize`);
    assert.strictEqual(r2.applied, false, 'nothing paused before there is data');
    await backdate(c.id, 2 * 3600000);
    o = await call('GET', `/api/campaigns/${c.id}/ads`);
    assert.strictEqual(o.recommendation.action, 'pause', o.recommendation.reason);
    assert.strictEqual(o.recommendation.code, 'pause');
    assert.strictEqual(o.recommendation.vars.headline, l.launch.ads[2].headline);
    const weakest = o.recommendation.adId;
    rep = await call('GET', `/api/campaigns/${c.id}/report`);
    assert.deepStrictEqual(rep.advice.map((x) => x.code).slice(0, 2), ['pause_weak', 'best_ad'], JSON.stringify(rep.advice));
    assert.strictEqual(rep.ads.find((a) => a.best).id, l.launch.ads[0].id, 'first picked copy is best in test mode');
    assert(rep.advice[1].vars.ratio > 1.2);
    assert(rep.totals.spend <= l.launch.totalBudget, 'test-mode spend follows the budget');
    assert(rep.totals.cpc > 0);
    assert(!rep.advice.some((x) => x.code.startsWith('history')), 'first campaign has nothing earlier to compare with');
    assert.strictEqual(weakest, l.launch.ads[2].id, 'weakest test ad is paused');
    r2 = await call('POST', `/api/campaigns/${c.id}/optimize`);
    assert.strictEqual(r2.applied, true);
    assert.strictEqual(r2.ads.find((a) => a.id === weakest).status, 'PAUSED');
    assert.strictEqual(r2.log.length, 1);
    assert.strictEqual(r2.log[0].by, 'you');
    assert.strictEqual(r2.recommendation.action, 'none', 'remaining ads are close, nothing more to pause');
    const frozen = r2.ads.find((a) => a.id === weakest).impressions;
    await backdate(c.id, 3600000);
    o = await call('GET', `/api/campaigns/${c.id}/ads`);
    assert.strictEqual(o.ads.find((a) => a.id === weakest).impressions, frozen, 'paused ad stops getting impressions');
    await call('PATCH', `/api/campaigns/${c.id}/optimizer`, { auto: 'yes' }, 400);
    assert.strictEqual((await call('PATCH', `/api/campaigns/${c.id}/optimizer`, { auto: true })).autoOptimize, true);
    const runs = await app.runAutoOptimizer();
    assert.deepStrictEqual(runs.map((x) => [x.id, x.action]), [[c.id, 'none']], 'scheduled run checks campaigns with auto on');
    // the host's scheduled job: unknown or missing key looks like a missing page; the right key runs the optimizer
    const cron = (key) => fetch(base + '/internal/cron', { method: 'POST', headers: key ? { 'x-cron-key': key } : {} });
    assert.strictEqual((await cron()).status, 404);
    assert.strictEqual((await cron('test-cron-key-wrong-12345')).status, 404);
    assert.strictEqual((await cron('short')).status, 404);
    const cronRes = await cron('test-cron-key-0123456789');
    assert.strictEqual(cronRes.status, 200);
    assert.deepStrictEqual(await cronRes.json(), { ok: true, checked: 1, paused: 0 });

    // credits: 30 - 1 - 3 - 20 - 5 = 1, next video must be refused
    const c2 = await call('POST', '/api/campaigns', { name: 'X', description: 'Y' });
    assert.strictEqual((await call('POST', `/api/campaigns/${c2.id}/images`, {}, 402)).code, 'no_credits');
    const buy = await call('POST', '/api/billing/checkout', { packId: 'pack100' });
    assert.strictEqual(buy.credits, 101);

    // own campaigns over time: a second campaign is compared with the first
    await call('POST', `/api/campaigns/${c2.id}/copy`);
    await call('POST', `/api/campaigns/${c2.id}/images`, {});
    await call('POST', `/api/campaigns/${c2.id}/page`);
    await call('POST', `/api/campaigns/${c2.id}/launch`, { dailyBudget: 5, days: 3, copyIndexes: [0] });
    await backdate(c2.id, 2 * 3600000);
    const rep2 = await call('GET', `/api/campaigns/${c2.id}/report`);
    const hist = rep2.advice.find((x) => x.code.startsWith('history'));
    assert(hist, 'compared with the earlier campaign: ' + JSON.stringify(rep2.advice));
    assert.strictEqual(hist.code, 'history_better', 'only the strongest copy ran, so it beats the first campaign');
    assert.strictEqual(hist.vars.count, 1);
    const results = await call('GET', '/api/results');
    assert.deepStrictEqual(results.map((x) => x.id), [c2.id, c.id], 'newest first');
    assert(results.every((x) => x.ctr > 0 && x.cpc > 0 && x.currency === 'EUR'));

    // isolation: another user cannot see this campaign
    const other = await call('POST', '/api/register', { email: 'c@d.co', password: 'longenough1' });
    token = other.token;
    assert.strictEqual((await call('GET', '/api/campaigns/' + c.id, null, 404)).code, 'campaign_not_found');
    await call('GET', `/api/campaigns/${c.id}/ads`, null, 404);
    await call('POST', `/api/campaigns/${c.id}/optimize`, null, 404);
    await call('GET', `/api/campaigns/${c.id}/report`, null, 404);
    assert.deepStrictEqual(await call('GET', '/api/results'), [], 'results are per user');

    // account deletion: needs the password, then the account, its sessions and login are gone
    assert.strictEqual((await call('DELETE', '/api/me', { password: 'wrong-pass' }, 403)).code, 'wrong_password');
    await call('DELETE', '/api/me', { password: 'longenough1' });
    assert.strictEqual((await call('GET', '/api/me', null, 401)).code, 'not_signed_in', 'old session no longer works');
    assert.strictEqual((await call('POST', '/api/login', { email: 'c@d.co', password: 'longenough1' }, 401)).code, 'wrong_login');
    for (const page of ['/privacy.html', '/terms.html']) assert.strictEqual((await fetch(base + page)).status, 200, page);
    token = '';
    assert.strictEqual((await call('GET', '/api/me', null, 401)).code, 'not_signed_in');

    console.log('SMOKE OK');
    srv.close(); await store.close(); process.exit(0);
  } catch (e) { console.error('SMOKE FAIL:', e.message); srv.close(); process.exit(1); }
});
});
