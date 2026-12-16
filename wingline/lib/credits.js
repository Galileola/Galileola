const crypto = require('crypto');
const db = require('./db');

function checkAmount(amount) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('Invalid credit amount: ' + amount);
}

// One SQL transaction each, so two requests (even in two processes) cannot spend the same credits.
function debit(user, amount, reason) {
  checkAmount(amount);
  return db.tx(() => {
    if (!db.run('UPDATE users SET credits = credits - ? WHERE id = ? AND credits >= ?', amount, user.id, amount).changes) return false;
    db.insert('ledger', { id: db.id('led'), userId: user.id, delta: -amount, reason, at: Date.now() });
    return true;
  });
}
// purchase: details of a purchase (pack, price...), kept in the history row.
function credit(user, amount, reason, { purchase } = {}) {
  checkAmount(amount);
  db.tx(() => {
    if (!db.run('UPDATE users SET credits = credits + ? WHERE id = ?', amount, user.id).changes) return; // account deleted meanwhile
    db.insert('ledger', { id: db.id('led'), userId: user.id, delta: amount, reason, at: Date.now(), purchase: purchase ? JSON.stringify(purchase) : undefined });
  });
}
const balance = (user) => (db.one('SELECT credits FROM users WHERE id = ?', user.id) || { credits: 0 }).credits;

// Debit first, refund if the work throws.
async function charged(user, amount, reason, fn) {
  if (!debit(user, amount, reason)) {
    throw Object.assign(new Error('Not enough credits'), { status: 402, code: 'no_credits', expose: true });
  }
  try { return await fn(); } catch (err) { credit(user, amount, 'refund: ' + reason); throw err; }
}

// Not used yet: for the Stripe webhook on the roadmap. Pass the raw request body, not parsed JSON.
function verifyStripeSig(raw, header, secret, toleranceSec = 300) {
  let t = null;
  const sigs = [];
  for (const part of String(header || '').split(',')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't') t = v;
    else if (k === 'v1') sigs.push(v); // several during a secret rotation
  }
  if (!/^\d+$/.test(t || '') || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;
  const exp = Buffer.from(crypto.createHmac('sha256', secret).update(t + '.' + raw).digest('hex'));
  return sigs.some((s) => { const b = Buffer.from(s); return b.length === exp.length && crypto.timingSafeEqual(b, exp); });
}

module.exports = { debit, credit, balance, charged, verifyStripeSig };
