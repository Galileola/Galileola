const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');

// Seed a database the way the old version wrote it (raw session token), to test the migration.
process.env.DB_FILE = path.join(os.tmpdir(), 'wingline-test-' + process.pid + '-' + Date.now() + '.json');
const OLD_TOKEN = crypto.randomBytes(32).toString('hex');
const oldSalt = 'abcd';
fs.writeFileSync(process.env.DB_FILE, JSON.stringify({
  users: [{ id: 'usr_old', email: 'old@b.co', pass: oldSalt + ':' + crypto.scryptSync('oldpassword1', oldSalt, 64).toString('hex'), credits: 3, language: 'English', tone: 'cool', adultConfirmedAt: 1, createdAt: 1 }],
  sessions: [{ token: OLD_TOKEN, userId: 'usr_old', at: Date.now() }],
  ledger: [], favorites: [],
}));

const app = require('../server');
const { state } = require('../lib/db');

const yearsAgo = (n) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - n); return d.toISOString().slice(0, 10); };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const srv = app.listen(0, async () => {
  const base = 'http://localhost:' + srv.address().port;
  let token = '';
  const call = async (method, p, body, expect = 200, raw) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let j; try { j = JSON.parse(text); } catch { j = text; }
    assert.strictEqual(r.status, expect, `${method} ${p} -> ${r.status} ${text.slice(0, 200)}`);
    return j;
  };
  const reg = (over = {}) => ({ email: 'a@b.co', password: 'longenough1', birthDate: yearsAgo(25), acceptTerms: true, ...over });
  const newUser = async (email) => { token = (await call('POST', '/api/register', reg({ email }))).token; };
  try {
    const cfg = await call('GET', '/api/config');
    assert(cfg.uiLangs.et && cfg.uiLangs.ru && cfg.uiLangs.fi && cfg.languages.includes('Estonian'));
    assert.strictEqual(cfg.billing, true, 'test purchases allowed while the AI is in mock mode');

    // old raw-token sessions still work, and are stored hashed after start-up
    token = OLD_TOKEN;
    assert.strictEqual((await call('GET', '/api/me')).email, 'old@b.co');
    assert(!JSON.stringify(state.sessions).includes(OLD_TOKEN), 'old raw token migrated to a hash');
    token = '';

    // security headers and JSON errors
    const home = await fetch(base + '/');
    assert(/frame-ancestors 'none'/.test(home.headers.get('content-security-policy')), 'CSP set');
    assert.strictEqual(home.headers.get('x-frame-options'), 'DENY');
    let e = await call('POST', '/api/login', null, 400, '{bad json');
    assert.strictEqual(e.code, 'bad_request', 'malformed JSON gives a JSON error, not an HTML stack trace');
    e = await call('POST', '/api/register', null, 413, JSON.stringify({ email: 'a'.repeat(100000) }));
    assert.strictEqual(e.code, 'too_large', 'big bodies refused before sign-in');

    // 18+ gate
    await call('POST', '/api/register', reg({ birthDate: yearsAgo(17) }), 403);
    await call('POST', '/api/register', reg({ birthDate: '' }), 400);
    await call('POST', '/api/register', reg({ birthDate: '2001-02-31' }), 400);
    await call('POST', '/api/register', reg({ birthDate: '1700-01-01' }), 400);
    await call('POST', '/api/register', reg({ acceptTerms: false }), 400);
    await call('POST', '/api/register', reg({ password: 'short' }), 400);
    await call('POST', '/api/register', reg({ password: 'x'.repeat(201) }), 400);
    await call('POST', '/api/register', reg({ email: 'a'.repeat(120) + '@b.co' }), 400);
    const r1 = await call('POST', '/api/register', reg());
    token = r1.token;
    assert.strictEqual(r1.user.credits, 10);
    assert(!JSON.stringify(state.users).includes(yearsAgo(25)), 'date of birth is not stored');
    assert(!JSON.stringify(state.sessions).includes(token), 'session tokens are stored hashed');
    assert.strictEqual((await call('POST', '/api/register', reg(), 409)).code, 'email_taken');
    const t0 = token; token = '';
    assert.strictEqual((await call('POST', '/api/login', { email: 'a@b.co', password: 'wrong-pass' }, 401)).code, 'bad_login');
    await call('POST', '/api/login', { email: 'nobody@b.co', password: 'wrong-pass' }, 401);
    token = (await call('POST', '/api/login', { email: 'A@B.co ', password: 'longenough1' })).token;
    await call('POST', '/api/logout');
    await call('GET', '/api/me', null, 401); // logout ends the session on the server
    token = t0;

    // settings: interface language + voice; prototype keys are not valid values
    await call('PATCH', '/api/me', { uiLang: 'xx' }, 400);
    for (const k of ['toString', 'constructor', '__proto__']) await call('PATCH', '/api/me', { uiLang: k }, 400);
    await call('PATCH', '/api/me', { uiLang: 'fi', tone: 'nope' }, 400);
    assert.strictEqual((await call('GET', '/api/me')).uiLang, 'en', 'a rejected PATCH changes nothing');
    let me = await call('PATCH', '/api/me', { uiLang: 'et', voice: 'hei, kuidas läheb? :)', language: 'Finnish', tone: 'funny' });
    assert.strictEqual(me.uiLang, 'et'); assert.strictEqual(me.voice, 'hei, kuidas läheb? :)');

    // generate: voice + meaning line
    let g = await call('POST', '/api/generate', { mode: 'openers', tone: 'funny', language: 'Finnish', context: 'She likes climbing' });
    assert.strictEqual(g.suggestions.length, 3);
    assert(g.suggestions[0].text.includes('my voice'), 'voice used');
    assert(g.suggestions[0].meaning.includes('Estonian'), 'meaning in interface language');
    assert.strictEqual(g.credits, 9);
    g = await call('POST', '/api/generate', { mode: 'openers', context: 'x', language: 'Finnish', useVoice: false, count: 2 });
    assert(!g.suggestions[0].text.includes('my voice'), 'voice can be turned off');
    assert.strictEqual(g.suggestions.length, 2, 'count respected');
    g = await call('POST', '/api/generate', { mode: 'replies', language: 'Estonian', context: 'hello' });
    assert.strictEqual(g.suggestions[0].meaning, '', 'no meaning when same language');

    // prototype keys as mode: refused, balance stays a number (was: NaN balance = unlimited credits)
    for (const m of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) await call('POST', '/api/generate', { mode: m, context: 'hello' }, 400);
    assert.strictEqual(typeof (await call('GET', '/api/me')).credits, 'number');

    // input validation
    assert.strictEqual((await call('POST', '/api/generate', { mode: 'replies' }, 400)).code, 'need_input');
    await call('POST', '/api/generate', { mode: 'nope', context: 'x' }, 400);
    await call('POST', '/api/generate', { mode: 'replies', context: 'x', image: 'data:text/html;base64,AAAA' }, 400);
    const fakePng = 'data:image/png;base64,' + Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
    assert.strictEqual((await call('POST', '/api/generate', { mode: 'replies', context: 'x', image: fakePng }, 400)).code, 'bad_image', 'content must match the image type');
    g = await call('POST', '/api/generate', { mode: 'profile', image: PNG, context: '' });
    assert.strictEqual(g.credits, 5, 'profile costs 2');

    // minors are refused locally and not charged; normal dating talk is not
    const before = (await call('GET', '/api/me')).credits;
    for (const c of ["she's 16 and I want to ask her out", 'a 15 year old girl from school', 'a 16-year-old girl', 'hän on 16-vuotias']) {
      assert.strictEqual((await call('POST', '/api/generate', { mode: 'replies', context: c }, 400)).code, 'minor', c);
    }
    assert.strictEqual((await call('GET', '/api/me')).credits, before, 'no charge for refused request');
    await call('POST', '/api/generate', { mode: 'openers', context: 'She\'s 5\'6" and rates pizza 10/10' });

    // favorites + isolation
    const f = await call('POST', '/api/favorites', { text: 'Nice to meet you' });
    assert.strictEqual((await call('GET', '/api/favorites')).length, 1);
    const t1 = token;
    await newUser('c@d.co');
    assert.strictEqual((await call('GET', '/api/favorites')).length, 0);
    await call('DELETE', '/api/favorites/' + f.id, null, 404);
    await call('GET', '/api/nope', null, 404);
    token = t1;

    // credits run out, then a pack adds more
    for (let i = 0; i < 4; i++) await call('POST', '/api/generate', { mode: 'openers', context: 'x' });
    assert.strictEqual((await call('POST', '/api/generate', { mode: 'openers', context: 'x' }, 402)).code, 'no_credits');
    const buy = await call('POST', '/api/billing/checkout', { packId: 'pack50' });
    assert.strictEqual(buy.credits, 50);
    await call('POST', '/api/billing/checkout', { packId: 'constructor' }, 400);

    // per-minute limit
    await newUser('rate@d.co');
    let limited = false;
    for (let i = 0; i < 25 && !limited; i++) {
      const r = await fetch(base + '/api/generate', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ mode: 'replies' }) });
      limited = r.status === 429 || limited;
    }
    assert(limited, 'per-minute generate limit');
    token = t1;

    // data export: everything but the password hash
    const ex = await call('GET', '/api/me/export');
    assert.strictEqual(ex.account.email, 'a@b.co');
    assert(!('pass' in ex.account) && ex.favorites.length === 1 && ex.ledger.length > 0);

    // account deletion needs the password and removes everything of this user
    assert.strictEqual((await call('DELETE', '/api/me', { password: 'wrong-pass' }, 403)).code, 'wrong_password');
    await call('GET', '/api/me'); // still signed in after a wrong password
    await call('DELETE', '/api/me', { password: 'longenough1' });
    await call('GET', '/api/me', null, 401);
    assert(!state.users.some((u) => u.email === 'a@b.co') && !state.favorites.some((x) => x.id === f.id));
    assert(!state.ledger.some((l) => l.userId === r1.user.id));

    token = '';
    await call('GET', '/api/me', null, 401);
    console.log('SMOKE OK');
    srv.close(); process.exit(0);
  } catch (err) { console.error('SMOKE FAIL:', err.message); srv.close(); process.exit(1); }
});
