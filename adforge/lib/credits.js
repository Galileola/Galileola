const crypto = require('crypto');
const { state, save, id } = require('./db');

// Single-process Node: these sync functions are atomic w.r.t. the event loop.
function debit(user, amount, reason) {
  if (user.credits < amount) return false;
  user.credits -= amount;
  state.ledger.push({ id: id('led'), userId: user.id, delta: -amount, reason, at: Date.now() });
  save();
  return true;
}
function credit(user, amount, reason) {
  user.credits += amount;
  state.ledger.push({ id: id('led'), userId: user.id, delta: amount, reason, at: Date.now() });
  save();
}

// Debit first, refund if the work throws.
async function charged(user, amount, reason, fn) {
  if (!debit(user, amount, reason)) {
    throw Object.assign(new Error('Not enough credits'), { status: 402, code: 'no_credits' });
  }
  try { return await fn(); } catch (err) { credit(user, amount, 'refund: ' + reason); throw err; }
}

function verifyStripeSig(raw, header, secret) {
  const parts = Object.fromEntries(String(header || '').split(',').map((p) => p.split('=')));
  if (!parts.t || !parts.v1) return false;
  const exp = crypto.createHmac('sha256', secret).update(parts.t + '.' + raw).digest('hex');
  const a = Buffer.from(exp), b = Buffer.from(parts.v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b) && Math.abs(Date.now() / 1000 - +parts.t) < 600;
}

module.exports = { debit, credit, charged, verifyStripeSig };
