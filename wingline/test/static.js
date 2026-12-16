// Checks that need no server: translations, error codes, CSP-safe markup, the under-18 check.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');
const { mentionsMinor } = require('../lib/safety');
const cfg = require('../config/app.json');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const sandbox = { window: {}, navigator: { language: 'en' }, localStorage: { getItem: () => null } };
vm.runInNewContext(read('public/i18n.js'), sandbox);
const L = sandbox.window.I18N;

try {
  // 1. Every language has exactly the English keys.
  const en = Object.keys(L.en).sort();
  for (const code of Object.keys(cfg.uiLangs)) {
    assert(L[code], 'missing language ' + code);
    assert.deepStrictEqual(Object.keys(L[code]).sort(), en, 'keys differ in ' + code);
    for (const [k, v] of Object.entries(L[code])) assert(typeof v === 'string' && v.trim(), `${code}.${k} is empty`);
  }

  // 2. Every key the UI uses exists.
  const app = read('public/app.js'), html = read('public/index.html');
  const used = new Set([...app.matchAll(/\bT\('([a-z_]+)'\s*[,)]/g)].map((m) => m[1]).concat([...html.matchAll(/data-i18n="([a-z_]+)"/g)].map((m) => m[1])));
  for (const m of Object.keys(cfg.costs)) for (const p of ['mode_', 'lbl_', 'ph_']) used.add(p + m);
  for (const t of cfg.tones) used.add('t_' + t);
  for (const k of used) assert(L.en[k], 'UI uses a key that does not exist: ' + k);

  // 3. Every error code the server sends has a translation.
  const src = ['server.js', 'lib/ai.js', 'lib/credits.js'].map(read).join('\n');
  const codes = new Set([...src.matchAll(/\bbad\([^;]*?,\s*\d{3},\s*'([a-z_]+)'\)/g), ...src.matchAll(/\bcode:\s*'([a-z_]+)'/g), ...src.matchAll(/\bfail\([^;]*?,\s*\d{3},\s*'([a-z_]+)'\)/g)].map((m) => m[1]));
  assert(codes.size >= 15, 'found the error codes (' + codes.size + ')');
  for (const c of codes) assert(L.en['e_' + c], 'no translation for error code ' + c);

  // 3b. Emails exist in every interface language, with the same kinds and the same placeholders.
  const { TEXTS, render } = require('../lib/emails');
  for (const code of Object.keys(cfg.uiLangs)) {
    assert(TEXTS[code], 'emails missing for ' + code);
    assert.deepStrictEqual(Object.keys(TEXTS[code]).sort(), Object.keys(TEXTS.en).sort(), 'email kinds differ in ' + code);
    for (const [kind, [subject, text]] of Object.entries(TEXTS[code])) {
      assert(subject.trim() && text.trim() && !/[\r\n]/.test(subject), `${code}.${kind} subject/text`);
      const ph = (t) => (t.match(/\{[a-z]+\}/g) || []).sort().join();
      assert.strictEqual(ph(text), ph(TEXTS.en[kind][1]), `${code}.${kind} placeholders`);
    }
  }
  const m = render('verify', 'toString', { link: 'https://x/#/verify/abc', app: 'https://x/' });
  assert(m.text.includes('https://x/#/verify/abc') && m.subject === TEXTS.en.verify[0], 'unknown language falls back to English');

  // 3c. Mail settings: the separate SMTP settings switch real email on; a missing password is named.
  const { spawnSync } = require('child_process');
  const mailMode = (env) => {
    const base = { PATH: process.env.PATH, NODE_ENV: 'production' };
    const r = spawnSync(process.execPath, ['-e', "const m = require('./lib/mail'); process.stdout.write(JSON.stringify({ mock: m.MOCK, mode: m.MODE }))"], { cwd: path.join(__dirname, '..'), env: { ...base, ...env }, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.deepStrictEqual(mailMode({ SMTP_HOST: 'smtp.example.com', SMTP_USER: 'a@example.com', SMTP_PASS: 'x' }), { mock: false, mode: '' });
  assert.deepStrictEqual(mailMode({ SMTP_HOST: 'smtp.example.com', SMTP_USER: 'a@example.com' }), { mock: true, mode: 'emails NOT sent: set SMTP_PASS' });
  assert.deepStrictEqual(mailMode({ SMTP_URL: 'smtps://a:b@smtp.example.com:465' }), { mock: false, mode: '' });
  assert.strictEqual(mailMode({}).mock, true);

  // 4. No inline styles or inline scripts: the Content-Security-Policy would block them.
  assert(!/\bstyle\s*:\s*'[^']*[:;]/.test(app) && !/setAttribute\('style'/.test(app), 'app.js sets an inline style');
  for (const f of ['public/index.html', 'public/privacy.html', 'public/terms.html']) {
    const page = read(f);
    assert(!/\sstyle="/.test(page), f + ' has an inline style');
    assert(!/<script(?![^>]*\ssrc=)[^>]*>/.test(page), f + ' has an inline script');
    assert(!/\son[a-z]+="/.test(page), f + ' has an inline event handler');
  }
  assert(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(app), 'app.js must not build HTML from strings');

  // 5. Under-18 check: plain cases blocked, normal dating talk allowed.
  const block = ['she is 16', "she's 16", 'Im 15', 'I am only 14', 'age: 13', 'a 16-year-old girl', 'she is 15-years-old', 'she is 17yo', '16 y/o',
    'she just turned 16', 'she is 16, I am 30', 'she is 16 and cute', "she's 16 or 17", 'hän on 16-vuotias', 'ta on 16-aastane', 'ей 16 лет',
    'мне 15 годиков', '16-летняя', 'hon är en 16-åring', 'sie ist 16 Jahre alt', 'eine 15-jährige', '16 gadus veca', '16-metė'];
  const allow = ['She\'s 5\'6" and loves hiking', 'he is 6 ft tall', 'she is 10/10 gorgeous', "I'm 2 blocks away", 'I am 9-5 at the office',
    "I'm 5 minutes away", 'she is 1 of a kind', 'I am 25', 'she is 19 and loves dogs', 'we matched 16 days ago', "he is 6'2", "I'm 2 km away",
    'ей 25 лет', '16 лет назад мы были в Риге', 'hän on 26-vuotias', 'I turned 30', '16 aasta pärast', "she's 4.5 stars"];
  for (const s of block) assert(mentionsMinor(s), 'should block: ' + s);
  for (const s of allow) assert(!mentionsMinor(s), 'should allow: ' + s);

  console.log('STATIC OK');
} catch (e) { console.error('STATIC FAIL:', e.message); process.exit(1); }
