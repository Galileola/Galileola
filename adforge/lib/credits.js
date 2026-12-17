const crypto = require('crypto');
const log = require('./log');

// Debit first, refund if the work throws. Returns { result, credits } with the balance after the debit.
async function charged(store, userId, amount, reason, fn) {
  const after = await store.debit(userId, amount, reason);
  if (after == null) throw Object.assign(new Error('Not enough credits'), { status: 402, code: 'no_credits' });
  try {
    return { result: await fn(), credits: after };
  } catch (err) {
    await store.credit(userId, amount, 'refund: ' + reason).catch((e) => log.error('refund failed', userId, reason, e.message));
    throw err;
  }
}

function verifyStripeSig(raw, header, secret) {
  const parts = Object.fromEntries(String(header || '').split(',').map((p) => p.split('=')));
  if (!parts.t || !parts.v1) return false;
  const exp = crypto.createHmac('sha256', secret).update(parts.t + '.' + raw).digest('hex');
  const a = Buffer.from(exp), b = Buffer.from(parts.v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b) && Math.abs(Date.now() / 1000 - +parts.t) < 600;
}

module.exports = { charged, verifyStripeSig };
