const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'db.json');
fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 });

let state = { users: [], sessions: [], ledger: [], favorites: [] };
if (fs.existsSync(FILE)) {
  let loaded;
  try { loaded = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {
    // Never start fresh over a damaged file: the next save would wipe every account and balance.
    throw new Error(`Cannot read ${FILE} (${e.message}). Restore it from a backup or move it away, then start again.`);
  }
  state = { ...state, ...loaded };
}

// The file holds password hashes and personal data: owner-only permissions, atomic replace.
function write() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

// Coalesce writes, but never postpone one forever: under steady traffic a debounce
// (clear and restart the timer on every change) would never write at all.
let timer = null;
function save() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; write(); }, 50);
}
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  write();
}
const id = (p) => p + '_' + crypto.randomBytes(8).toString('hex');

module.exports = { state, save, flush, id };
