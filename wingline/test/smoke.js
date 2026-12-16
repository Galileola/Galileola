const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { client, mailsTo, lastMail, linkToken, signup, yearsAgo } = require('./client');

const tmp = path.join(os.tmpdir(), 'flirtuoso-test-' + process.pid + '-' + Date.now());
process.env.DB_FILE = tmp + '.db';
process.env.MAIL_FILE = tmp + '.mail';
const MAIL = process.env.MAIL_FILE;

const app = require('../server');
const db = require('../lib/db');
const rows = (table) => db.all(`SELECT * FROM ${table}`);

// An account from an older app version that kept its session token in localStorage.
const OLD_TOKEN = crypto.randomBytes(32).toString('hex');
const oldSalt = 'abcd';
db.insert('users', { id: 'usr_old', email: 'old@b.co', pass: oldSalt + ':' + crypto.scryptSync('oldpassword1', oldSalt, 64).toString('hex'), credits: 3, language: 'English', tone: 'cool', adultConfirmedAt: 1, createdAt: 1 });
db.insert('sessions', { tokenHash: crypto.createHash('sha256').update(OLD_TOKEN).digest('hex'), userId: 'usr_old', at: Date.now() });

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const srv = app.listen(0, async () => {
  const base = 'http://localhost:' + srv.address().port;
  const c = client(base);
  const call = (...a) => c.call(...a);
  const reg = (over = {}) => ({ email: 'a@b.co', password: 'longenough1', birthDate: yearsAgo(25), acceptTerms: true, ...over });
  try {
    const cfg = await call('GET', '/api/config');
    assert(cfg.uiLangs.et && cfg.uiLangs.ru && cfg.uiLangs.fi && cfg.languages.includes('Estonian'));
    assert.strictEqual(cfg.billing, true, 'test purchases allowed while the AI is in mock mode');
    assert.strictEqual(cfg.mock.mail, true, 'no SMTP: emails are in test mode');

    // a second process on the same data file (hosts like Hostinger run several): its change is
    // seen by this server at once, and nothing is lost
    const second = spawnSync(process.execPath, ['-e', "require('./lib/credits').credit({ id: 'usr_old' }, 5, 'from another process')"], { cwd: path.join(__dirname, '..'), env: process.env, encoding: 'utf8' });
    assert.strictEqual(second.status, 0, second.stderr);

    // an old localStorage token still works and moves into the cookie
    c.bearer = OLD_TOKEN;
    const old = await call('GET', '/api/me');
    assert.strictEqual(old.email, 'old@b.co');
    assert.strictEqual(old.credits, 8, 'credits added by the other process are visible');
    assert(!JSON.stringify(rows('sessions')).includes(OLD_TOKEN), 'tokens are stored hashed');
    await call('POST', '/api/session/cookie');
    c.bearer = '';
    assert(c.cookie, 'cookie set from the old token');
    assert.strictEqual((await call('GET', '/api/me')).email, 'old@b.co', 'cookie alone signs in');
    await call('POST', '/api/logout');
    assert.strictEqual(c.cookie, '', 'logout removes the cookie');
    c.cookie = 'fl_session=' + OLD_TOKEN;
    await call('GET', '/api/me', null, 401); // logout ended the session on the server
    c.cookie = '';

    // security headers and JSON errors
    const home = await fetch(base + '/');
    assert(/frame-ancestors 'none'/.test(home.headers.get('content-security-policy')), 'CSP set');
    assert.strictEqual(home.headers.get('x-frame-options'), 'DENY');
    let e = await call('POST', '/api/login', null, 400, { raw: '{bad json' });
    assert.strictEqual(e.code, 'bad_request', 'malformed JSON gives a JSON error, not an HTML stack trace');
    e = await call('POST', '/api/register', null, 413, { raw: JSON.stringify({ email: 'a'.repeat(100000) }) });
    assert.strictEqual(e.code, 'too_large', 'big bodies refused before sign-in');

    // CSRF: changing requests need the X-Flirtuoso header and a same-origin (or no) Origin
    assert.strictEqual((await call('POST', '/api/login', { email: 'old@b.co', password: 'oldpassword1' }, 403, { csrf: false })).code, 'csrf');
    assert.strictEqual((await call('POST', '/api/login', { email: 'old@b.co', password: 'oldpassword1' }, 403, { headers: { origin: 'https://evil.example' } })).code, 'csrf');
    await call('POST', '/api/login', { email: 'old@b.co', password: 'oldpassword1' }, 200, { headers: { origin: base } });
    await call('GET', '/api/me', null, 200, { csrf: false }); // reading needs no header
    await call('POST', '/api/logout');

    // 18+ gate and input checks
    await call('POST', '/api/register', reg({ birthDate: yearsAgo(17) }), 403);
    await call('POST', '/api/register', reg({ birthDate: '' }), 400);
    await call('POST', '/api/register', reg({ birthDate: '2001-02-31' }), 400);
    await call('POST', '/api/register', reg({ birthDate: '1700-01-01' }), 400);
    await call('POST', '/api/register', reg({ acceptTerms: false }), 400);
    await call('POST', '/api/register', reg({ password: 'short' }), 400);
    await call('POST', '/api/register', reg({ password: 'x'.repeat(201) }), 400);
    await call('POST', '/api/register', reg({ email: 'a'.repeat(120) + '@b.co' }), 400);
    for (const bad of ['a,b@c.co', 'x<y@c.co', 'a b@c.co', '"a"@c.co']) await call('POST', '/api/register', reg({ email: bad }), 400);

    // sign-up waits for the email link: no account, no credits, no session until then
    const r0 = await call('POST', '/api/register', reg({ uiLang: 'et' }), 202);
    assert.deepStrictEqual(r0, { ok: true });
    assert(!c.cookie, 'no session before the email is confirmed');
    assert(!rows('users').some((u) => u.email === 'a@b.co'), 'no account before the email is confirmed');
    assert(!JSON.stringify(rows('signups')).includes(yearsAgo(25)), 'date of birth is not stored');
    const firstLink = linkToken(lastMail(MAIL, 'a@b.co'), 'verify');
    assert(firstLink, 'verification email sent');
    assert(/Kinnita/.test(lastMail(MAIL, 'a@b.co').subject), 'email in the interface language chosen at sign-up');
    assert(!JSON.stringify(rows('signups')).includes(firstLink), 'only a hash of the link token is stored');

    // signing in before confirming: wrong password says nothing; right password sends a new link
    assert.strictEqual((await call('POST', '/api/login', { email: 'a@b.co', password: 'wrong-pass' }, 401)).code, 'bad_login');
    assert.strictEqual((await call('POST', '/api/login', { email: 'a@b.co', password: 'longenough1' }, 403)).code, 'unverified');
    const secondLink = linkToken(lastMail(MAIL, 'a@b.co'), 'verify');
    assert(secondLink && secondLink !== firstLink, 'a fresh link was sent');

    // opening the link: needs the sign-up password
    assert.strictEqual((await call('POST', '/api/verify', { token: 'f'.repeat(64), password: 'longenough1' }, 400)).code, 'bad_link');
    assert.strictEqual((await call('POST', '/api/verify', { token: firstLink, password: 'wrong-pass' }, 403)).code, 'wrong_password');
    const v = await call('POST', '/api/verify', { token: firstLink, password: 'longenough1' });
    assert(!('token' in v), 'the token is never in the response body');
    assert(/HttpOnly/i.test(c.setCookie) && /SameSite=Strict/i.test(c.setCookie) && /Path=\//.test(c.setCookie), 'session cookie flags: ' + c.setCookie);
    const r1 = { user: await call('GET', '/api/me') };
    assert.strictEqual(r1.user.credits, 10, 'free credits once confirmed');
    assert.strictEqual(r1.user.uiLang, 'et');
    assert.strictEqual(r1.user.language, 'Estonian', 'message language follows the interface language');
    assert(!JSON.stringify(rows('sessions')).includes(c.cookie.split('=')[1]), 'session tokens are stored hashed');
    const myCookie = c.cookie;
    c.cookie = '';
    assert.strictEqual((await call('POST', '/api/verify', { token: secondLink, password: 'longenough1' }, 400)).code, 'bad_link', 'other links stop working');

    // signing up again with a registered email: the same answer, no account change, and the owner is told by email
    const again = await call('POST', '/api/register', reg({ password: 'another-pass1' }), 202);
    assert.deepStrictEqual(again, r0, 'same answer for new and registered emails');
    assert(!linkToken(lastMail(MAIL, 'a@b.co'), 'verify'), 'no sign-up link for a registered email');
    assert(/Registreerimiskatse/.test(lastMail(MAIL, 'a@b.co').subject), '"someone tried to sign up" email, in the owner\'s language');
    await call('POST', '/api/login', { email: 'a@b.co', password: 'another-pass1' }, 401);
    await call('POST', '/api/login', { email: 'A@B.co ', password: 'longenough1' });
    await call('POST', '/api/logout');
    await call('GET', '/api/me', null, 401);
    c.cookie = myCookie;

    // a link someone else requested for your address cannot sign you into their account
    const other = client(base);
    await other.call('POST', '/api/register', reg({ email: 'victim@b.co', password: 'attacker-pw1' }), 202);
    const attackerLink = linkToken(lastMail(MAIL, 'victim@b.co'), 'verify');
    const victim = client(base);
    await victim.call('POST', '/api/register', reg({ email: 'victim@b.co', password: 'victim-pw12' }), 202);
    const victimLink = linkToken(lastMail(MAIL, 'victim@b.co'), 'verify');
    assert.strictEqual((await victim.call('POST', '/api/verify', { token: attackerLink, password: 'victim-pw12' }, 403)).code, 'wrong_password');
    await victim.call('POST', '/api/verify', { token: victimLink, password: 'victim-pw12' });
    await other.call('POST', '/api/login', { email: 'victim@b.co', password: 'attacker-pw1' }, 401);

    // five wrong passwords end a link
    await call('POST', '/api/register', reg({ email: 'guess@b.co' }), 202);
    const guessLink = linkToken(lastMail(MAIL, 'guess@b.co'), 'verify');
    const g2 = client(base);
    for (let i = 0; i < 5; i++) await g2.call('POST', '/api/verify', { token: guessLink, password: 'guess-' + i + 'xxxx' }, 403);
    await g2.call('POST', '/api/verify', { token: guessLink, password: 'longenough1' }, 400);

    // settings: interface language + voice; prototype keys are not valid values
    await call('PATCH', '/api/me', { uiLang: 'xx' }, 400);
    for (const k of ['toString', 'constructor', '__proto__']) await call('PATCH', '/api/me', { uiLang: k }, 400);
    await call('PATCH', '/api/me', { uiLang: 'fi', tone: 'nope' }, 400);
    assert.strictEqual((await call('GET', '/api/me')).uiLang, 'et', 'a rejected PATCH changes nothing');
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
    for (const t of ["she's 16 and I want to ask her out", 'a 15 year old girl from school', 'a 16-year-old girl', 'hän on 16-vuotias']) {
      assert.strictEqual((await call('POST', '/api/generate', { mode: 'replies', context: t }, 400)).code, 'minor', t);
    }
    assert.strictEqual((await call('GET', '/api/me')).credits, before, 'no charge for refused request');
    await call('POST', '/api/generate', { mode: 'openers', context: 'She\'s 5\'6" and rates pizza 10/10' });

    // favorites + isolation
    const f = await call('POST', '/api/favorites', { text: 'Nice to meet you' });
    assert.strictEqual((await call('GET', '/api/favorites')).length, 1);
    const c2 = client(base);
    await signup(c2, MAIL, 'c@d.co');
    assert.strictEqual((await c2.call('GET', '/api/favorites')).length, 0);
    await c2.call('DELETE', '/api/favorites/' + f.id, null, 404);
    await c2.call('GET', '/api/nope', null, 404);

    // credits run out, then a pack adds more
    for (let i = 0; i < 4; i++) await call('POST', '/api/generate', { mode: 'openers', context: 'x' });
    assert.strictEqual((await call('POST', '/api/generate', { mode: 'openers', context: 'x' }, 402)).code, 'no_credits');
    const buy = await call('POST', '/api/billing/checkout', { packId: 'pack50' });
    assert.strictEqual(buy.credits, 50);
    await call('POST', '/api/billing/checkout', { packId: 'constructor' }, 400);

    // per-minute limit
    const c3 = client(base);
    await signup(c3, MAIL, 'rate@d.co');
    let limited = false;
    for (let i = 0; i < 25 && !limited; i++) {
      const r = await fetch(base + '/api/generate', { method: 'POST', headers: { 'content-type': 'application/json', 'x-flirtuoso': '1', cookie: c3.cookie }, body: JSON.stringify({ mode: 'replies' }) });
      limited = r.status === 429 || limited;
    }
    assert(limited, 'per-minute generate limit');

    // forgotten password: same answer for unknown emails, a one-time link for known ones
    const pw = client(base), phone = client(base);
    await signup(pw, MAIL, 'pw@b.co', 'first-pass1');
    await phone.call('POST', '/api/login', { email: 'pw@b.co', password: 'first-pass1' });
    const mailCount = mailsTo(MAIL, 'nobody@b.co').length;
    const unknown = await call('POST', '/api/password/forgot', { email: 'nobody@b.co' }, 202);
    assert.strictEqual(mailsTo(MAIL, 'nobody@b.co').length, mailCount, 'no email for unknown addresses');
    const known = await call('POST', '/api/password/forgot', { email: 'PW@b.co' }, 202);
    assert.deepStrictEqual(known, unknown, 'same answer for known and unknown emails');
    const resetLink = linkToken(lastMail(MAIL, 'pw@b.co'), 'reset');
    assert(resetLink, 'reset email sent');
    const stranger = client(base);
    assert.strictEqual((await stranger.call('POST', '/api/password/reset', { token: 'a'.repeat(64), password: 'new-pass-123' }, 400)).code, 'bad_link');
    assert.strictEqual((await stranger.call('POST', '/api/password/reset', { token: resetLink, password: 'short' }, 400)).code, 'bad_password');
    await stranger.call('POST', '/api/password/reset', { token: resetLink, password: 'new-pass-123' });
    assert.strictEqual((await stranger.call('GET', '/api/me')).email, 'pw@b.co', 'signed in after the reset');
    await pw.call('GET', '/api/me', null, 401); // every other session was signed out
    await phone.call('GET', '/api/me', null, 401);
    await stranger.call('POST', '/api/password/reset', { token: resetLink, password: 'new-pass-456' }, 400); // works once
    await pw.call('POST', '/api/login', { email: 'pw@b.co', password: 'first-pass1' }, 401);
    await pw.call('POST', '/api/login', { email: 'pw@b.co', password: 'new-pass-123' });

    // changing the password: needs the current one, signs out the other sessions, tells the owner
    assert.strictEqual((await pw.call('POST', '/api/me/password', { current: 'wrong-pass', password: 'third-pass1' }, 403)).code, 'wrong_password');
    assert.strictEqual((await pw.call('POST', '/api/me/password', { current: 'new-pass-123', password: 'short' }, 400)).code, 'bad_password');
    await pw.call('POST', '/api/me/password', { current: 'new-pass-123', password: 'third-pass1' });
    await pw.call('GET', '/api/me'); // this session stays
    await stranger.call('GET', '/api/me', null, 401); // the other one ended
    assert(/password was changed/.test(lastMail(MAIL, 'pw@b.co').subject), 'owner told by email');
    await phone.call('POST', '/api/login', { email: 'pw@b.co', password: 'third-pass1' });

    // at most 5 emails per address per hour, whatever the forms are asked
    for (let i = 0; i < 6; i++) await call('POST', '/api/password/forgot', { email: 'c@d.co' }, 202);
    assert(mailsTo(MAIL, 'c@d.co').length <= 5, 'emails per address are limited');

    // data export: everything but the password hash
    const ex = await call('GET', '/api/me/export');
    assert.strictEqual(ex.account.email, 'a@b.co');
    assert(!('pass' in ex.account) && ex.favorites.length === 1 && ex.ledger.length > 0);

    // account deletion needs the password and removes everything of this user except purchase records
    assert.strictEqual((await call('DELETE', '/api/me', { password: 'wrong-pass' }, 403)).code, 'wrong_password');
    await call('GET', '/api/me'); // still signed in after a wrong password
    await call('DELETE', '/api/me', { password: 'longenough1' });
    assert.strictEqual(c.cookie, '', 'cookie removed');
    c.cookie = myCookie;
    await call('GET', '/api/me', null, 401);
    assert(!rows('users').some((u) => u.email === 'a@b.co') && !rows('favorites').some((x) => x.id === f.id));
    assert(!rows('ledger').some((l) => l.userId === r1.user.id) && !rows('sessions').some((s) => s.userId === r1.user.id));
    const kept = rows('purchases').map((p) => ({ ...p, ...JSON.parse(p.data) })).filter((p) => p.pack === 'pack50');
    assert.strictEqual(kept.length, 1, 'purchase record kept for accounting');
    assert(kept[0].credits === 50 && kept[0].price === 4.99 && kept[0].accountDeletedAt);
    assert(!JSON.stringify(rows('purchases')).includes('a@b.co') && !JSON.stringify(rows('purchases')).includes(r1.user.id), 'without email or account id');

    console.log('SMOKE OK');
    srv.close(); process.exit(0);
  } catch (err) { console.error('SMOKE FAIL:', err.message); srv.close(); process.exit(1); }
});
