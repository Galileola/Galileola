// Keeps the UI dictionary complete: same keys and placeholders in every language, all plural forms present,
// every key the app uses exists, and every error / optimizer code the server sends has a translation.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(read('public/i18n.js'), sandbox);
const { dict, names } = sandbox.window.I18N;
const cfg = JSON.parse(read('config/markets.json'));
const en = dict.en;
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };

const holders = (v) => new Set((typeof v === 'object' ? Object.values(v).join(' ') : v).match(/\{\w+\}/g) || []);
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

check(JSON.stringify(Object.keys(dict).sort()) === JSON.stringify([...cfg.uiLanguages].sort()), 'config uiLanguages must match the dictionary languages');
for (const lang of Object.keys(dict)) {
  check(names[lang], `${lang}: no display name`);
  const d = dict[lang];
  for (const k of Object.keys(en)) check(k in d, `${lang}: missing "${k}"`);
  for (const k of Object.keys(d)) {
    if (!(k in en)) { check(false, `${lang}: unknown key "${k}"`); continue; }
    check(typeof d[k] === typeof en[k], `${lang}: "${k}" plural/plain mismatch`);
    check(same(holders(d[k]), holders(en[k])), `${lang}: "${k}" placeholders differ from English`);
    if (typeof d[k] === 'object') {
      for (const cat of new Intl.PluralRules(lang).resolvedOptions().pluralCategories) check(cat in d[k], `${lang}: "${k}" lacks plural form "${cat}"`);
    }
  }
}

// keys used in the app
const app = read('public/app.js').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const ns = [...new Set(Object.keys(en).filter((k) => k.includes('.')).map((k) => k.split('.')[0]))].join('|');
for (const [, k] of app.matchAll(new RegExp(`'((?:${ns})\\.\\w+)'`, 'g'))) check(k in en, `app.js uses missing key "${k}"`);
for (const [, k] of app.matchAll(/\bt\('(\w+)'/g)) check(k in en, `app.js uses missing key "${k}"`);
for (const [, k] of read('public/index.html').matchAll(/data-t="([\w.]+)"/g)) check(k in en, `index.html uses missing key "${k}"`);
// keys the app builds from values
const built = {
  tab: ['copy', 'images', 'video', 'page', 'launch', 'stats'], tone: ['friendly', 'professional', 'playful', 'urgent', 'luxury'],
  size: ['feed', 'story', 'post'], job: ['queued', 'running', 'done', 'failed'],
};
for (const [p, vals] of Object.entries(built)) for (const v of vals) check(`${p}.${v}` in en, `missing "${p}.${v}"`);

// codes sent by the server
const server = ['server.js', 'lib/ai.js', 'lib/credits.js', 'lib/store.js'].map(read).join('\n');
const internal = new Set(['auto_invalid']); // only reachable by a broken client, English is fine
const codes = new Set([...server.matchAll(/\b(?:bad|userError)\('(\w+)'/g), ...server.matchAll(/\bcode: '(\w+)'/g)].map((m) => m[1]));
check(codes.size > 20, 'error code scan found too few codes');
for (const c of codes) if (!internal.has(c)) check(`err.${c}` in en, `server error code "${c}" has no err.${c} translation`);
for (const [, c] of read('lib/optimizer.js').matchAll(/code: '(\w+)'/g)) check(`opt.${c}` in en, `optimizer code "${c}" has no opt.${c} translation`);
const adviceCodes = [...read('lib/coach.js').matchAll(/code: '(\w+)'/g)].map((m) => m[1]);
check(adviceCodes.length >= 10, 'advice code scan found too few codes');
for (const c of adviceCodes) check(`advice.${c}` in en, `advice code "${c}" has no advice.${c} translation`);

// plural sanity: Russian picks the right forms
const pick = (lang, key, n) => { const v = dict[lang][key]; return v[new Intl.PluralRules(lang).select(n)].replace('{n}', n); };
assert.deepStrictEqual([1, 3, 5, 21].map((n) => pick('ru', 'credits.n', n)), ['1 кредит', '3 кредита', '5 кредитов', '21 кредит']);
assert.deepStrictEqual([1, 7].map((n) => pick('fi', 'days.n', n)), ['1 päivä', '7 päivää']);

if (problems.length) { console.error('I18N FAIL:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log(`I18N OK (${Object.keys(dict).length} languages, ${Object.keys(en).length} keys, ${codes.size} server codes)`);
