// Test helpers: an API client with a cookie jar (the session is an httpOnly cookie), and the
// emails the server "sent" (MAIL_FILE makes it write them to a file instead).
const fs = require('fs');
const assert = require('assert');

const yearsAgo = (n) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - n); return d.toISOString().slice(0, 10); };

function client(base) {
  const c = { cookie: '', bearer: '', setCookie: '' };
  // opts: csrf:false leaves out the X-Flirtuoso header; headers: extra headers; raw: a raw body.
  c.call = async (method, p, body, expect = 200, opts = {}) => {
    const headers = { 'content-type': 'application/json', ...(opts.csrf === false ? {} : { 'x-flirtuoso': '1' }), ...opts.headers };
    if (c.cookie) headers.cookie = c.cookie;
    if (c.bearer) headers.authorization = 'Bearer ' + c.bearer;
    const r = await fetch(base + p, { method, headers, body: opts.raw !== undefined ? opts.raw : body ? JSON.stringify(body) : undefined });
    for (const sc of r.headers.getSetCookie()) {
      const pair = sc.split(';')[0], i = pair.indexOf('=');
      const name = pair.slice(0, i), value = pair.slice(i + 1);
      if (/^(__Host-)?fl_session$/.test(name)) { c.cookie = value ? name + '=' + value : ''; c.setCookie = sc; }
    }
    const text = await r.text();
    let j; try { j = JSON.parse(text); } catch { j = text; }
    assert.strictEqual(r.status, expect, `${method} ${p} -> ${r.status} ${text.slice(0, 200)}`);
    return j;
  };
  return c;
}

const mails = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const mailsTo = (file, to) => mails(file).filter((m) => m.to === to);
const lastMail = (file, to) => mailsTo(file, to).pop();
function linkToken(mail, kind) {
  const m = mail && new RegExp('#/' + kind + '/([a-f0-9]{64})').exec(mail.text);
  return m ? m[1] : null;
}

// Sign up and open the link from the email: the client is then signed in (cookie).
async function signup(c, mailFile, email, password = 'longenough1', extra = {}) {
  await c.call('POST', '/api/register', { email, password, birthDate: yearsAgo(25), acceptTerms: true, ...extra }, 202);
  const token = linkToken(lastMail(mailFile, email), 'verify');
  assert(token, 'verification email with a link for ' + email);
  return (await c.call('POST', '/api/verify', { token, password })).user;
}

module.exports = { client, mails, mailsTo, lastMail, linkToken, signup, yearsAgo };
