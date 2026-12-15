const crypto = require('crypto');
const { state, save, id } = require('./db');

function checkAmount(amount) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('Invalid credit amount: ' + amount);
}

// Single-process Node: these sync functions are atomic w.r.t. the event loop.
function debit(user, amount, reason) {
  checkAmount(amount);
  if (!Number.isFinite(user.credits) || user.credits < amount) return false;
  user.credits -= amount;
  state.ledger.push({ id: id('led'), userId: user.id, delta: -amount, reason, at: Date.now() });
  save();
  return true;
}
// extra: more fields for the history row, for example the price of a purchase.
function credit(user, amount, reason, extra) {
  checkAmount(amount);
  if (!state.users.includes(user)) return; // account was deleted while the request ran
  user.credits += amount;
  state.ledger.push({ ...extra, id: id('led'), userId: user.id, delta: amount, reason, at: Date.now() });
  save();
}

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

module.exports = { debit, credit, charged, verifyStripeSig };
