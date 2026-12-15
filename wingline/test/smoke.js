process.env.DB_FILE = require('path').join(require('os').tmpdir(), 'wingline-test-' + Date.now() + '.json');
const assert = require('assert');
const app = require('../server');

const yearsAgo = (n) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - n); return d.toISOString().slice(0, 10); };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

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
  const reg = (over = {}) => ({ email: 'a@b.co', password: 'longenough1', birthDate: yearsAgo(25), acceptTerms: true, ...over });
  try {
    const cfg = await call('GET', '/api/config');
    assert(cfg.uiLangs.et && cfg.uiLangs.ru && cfg.uiLangs.fi && cfg.languages.includes('Estonian'));

    // 18+ gate
    await call('POST', '/api/register', reg({ birthDate: yearsAgo(17) }), 403);
    await call('POST', '/api/register', reg({ birthDate: '' }), 400);
    await call('POST', '/api/register', reg({ birthDate: '2001-02-31' }), 400);
    await call('POST', '/api/register', reg({ acceptTerms: false }), 400);
    await call('POST', '/api/register', reg({ password: 'short' }), 400);
    const r1 = await call('POST', '/api/register', reg());
    token = r1.token;
    assert.strictEqual(r1.user.credits, 10);
    assert(!JSON.stringify(require('../lib/db').state.users).includes(yearsAgo(25)), 'date of birth is not stored');
    await call('POST', '/api/register', reg(), 409);
    await call('POST', '/api/login', { email: 'a@b.co', password: 'wrong-pass' }, 401);

    // settings: interface language + voice
    await call('PATCH', '/api/me', { uiLang: 'xx' }, 400);
    let me = await call('PATCH', '/api/me', { uiLang: 'et', voice: 'hei, kuidas läheb? :)', language: 'Finnish', tone: 'funny' });
    assert.strictEqual(me.uiLang, 'et'); assert.strictEqual(me.voice, 'hei, kuidas läheb? :)');

    // generate: voice + meaning line
    let g = await call('POST', '/api/generate', { mode: 'openers', tone: 'funny', language: 'Finnish', context: 'She likes climbing' });
    assert.strictEqual(g.suggestions.length, 3);
    assert(g.suggestions[0].text.includes('my voice'), 'voice used');
    assert(g.suggestions[0].meaning.includes('Estonian'), 'meaning in interface language');
    assert.strictEqual(g.credits, 9);
    g = await call('POST', '/api/generate', { mode: 'openers', context: 'x', language: 'Finnish', useVoice: false });
    assert(!g.suggestions[0].text.includes('my voice'), 'voice can be turned off');
    g = await call('POST', '/api/generate', { mode: 'replies', language: 'Estonian', context: 'hello' });
    assert.strictEqual(g.suggestions[0].meaning, '', 'no meaning when same language');

    // input validation
    await call('POST', '/api/generate', { mode: 'replies' }, 400);
    await call('POST', '/api/generate', { mode: 'nope', context: 'x' }, 400);
    await call('POST', '/api/generate', { mode: 'replies', context: 'x', image: 'data:text/html;base64,AAAA' }, 400);
    g = await call('POST', '/api/generate', { mode: 'profile', image: PNG, context: '' });
    assert.strictEqual(g.credits, 5, 'profile costs 2');

    // minors are refused locally and not charged
    const before = (await call('GET', '/api/me')).credits;
    await call('POST', '/api/generate', { mode: 'replies', context: "she's 16 and I want to ask her out" }, 400);
    await call('POST', '/api/generate', { mode: 'openers', context: 'a 15 year old girl from school' }, 400);
    assert.strictEqual((await call('GET', '/api/me')).credits, before, 'no charge for refused request');

    // favorites + isolation
    const f = await call('POST', '/api/favorites', { text: 'Nice to meet you' });
    assert.strictEqual((await call('GET', '/api/favorites')).length, 1);
    const r2 = await call('POST', '/api/register', reg({ email: 'c@d.co' }));
    const t1 = token; token = r2.token;
    assert.strictEqual((await call('GET', '/api/favorites')).length, 0);
    await call('DELETE', '/api/favorites/' + f.id, null, 404);
    token = t1;

    // credits run out, then a pack adds more
    for (let i = 0; i < 5; i++) await call('POST', '/api/generate', { mode: 'openers', context: 'x' });
    await call('POST', '/api/generate', { mode: 'openers', context: 'x' }, 402);
    const buy = await call('POST', '/api/billing/checkout', { packId: 'pack50' });
    assert.strictEqual(buy.credits, 50);

    // account deletion removes everything of this user
    await call('DELETE', '/api/me');
    await call('GET', '/api/me', null, 401);
    const st = require('../lib/db').state;
    assert(!st.users.some((u) => u.email === 'a@b.co') && !st.favorites.some((x) => x.id === f.id));

    token = '';
    await call('GET', '/api/me', null, 401);
    console.log('SMOKE OK');
    srv.close(); process.exit(0);
  } catch (e) { console.error('SMOKE FAIL:', e.message); srv.close(); process.exit(1); }
});
