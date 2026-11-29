process.env.DB_FILE = require('path').join(require('os').tmpdir(), 'adforge-test-' + Date.now() + '.json');
const assert = require('assert');
const app = require('../server');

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

    await call('POST', '/api/register', { email: 'bad', password: 'longenough1' }, 400);
    const reg = await call('POST', '/api/register', { email: 'a@b.co', password: 'longenough1' });
    token = reg.token;
    await call('POST', '/api/register', { email: 'a@b.co', password: 'longenough1' }, 409);
    await call('POST', '/api/login', { email: 'a@b.co', password: 'wrong-pass' }, 401);
    const lg = await call('POST', '/api/login', { email: 'a@b.co', password: 'longenough1' });
    token = lg.token;
    await call('GET', '/api/me');

    const me = await call('PATCH', '/api/me', { market: 'FI', business: 'Test Oy' });
    assert.strictEqual(me.market, 'FI');
    await call('PATCH', '/api/me', { market: 'ZZ' }, 400);
    await call('PATCH', '/api/me', { brandColor: 'red' }, 400);
    const bc = await call('PATCH', '/api/me', { brandColor: '#12ab34' });
    assert.strictEqual(bc.brandColor, '#12ab34');

    const c = await call('POST', '/api/campaigns', { name: 'Wool socks', description: 'Warm wool socks for winter' });
    await call('POST', '/api/campaigns', { url: 'http://127.0.0.1:1/x' }, 400); // SSRF guard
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

    await call('POST', `/api/campaigns/${c.id}/launch`, { dailyBudget: 0, days: 3 }, 400);
    const l = await call('POST', `/api/campaigns/${c.id}/launch`, { dailyBudget: 5, days: 3, copyIndexes: [0, 1] });
    assert(l.launch.mock);
    await call('POST', `/api/campaigns/${c.id}/launch`, { dailyBudget: 5, days: 3 }, 409);
    const an = await call('GET', `/api/campaigns/${c.id}/analytics`);
    assert(an.impressions > 0 && an.ctr > 0);

    // credits: 30 - 1 - 3 - 20 - 5 = 1, next video must be refused
    const c2 = await call('POST', '/api/campaigns', { name: 'X', description: 'Y' });
    await call('POST', `/api/campaigns/${c2.id}/images`, {}, 402);
    const buy = await call('POST', '/api/billing/checkout', { packId: 'pack100' });
    assert.strictEqual(buy.credits, 101);

    // isolation: another user cannot see this campaign
    const other = await call('POST', '/api/register', { email: 'c@d.co', password: 'longenough1' });
    token = other.token;
    await call('GET', '/api/campaigns/' + c.id, null, 404);
    token = '';
    await call('GET', '/api/me', null, 401);

    console.log('SMOKE OK');
    srv.close(); process.exit(0);
  } catch (e) { console.error('SMOKE FAIL:', e.message); srv.close(); process.exit(1); }
});
