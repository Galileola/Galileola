const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'db.json');
fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 });

// One process only: two servers on one file would overwrite each other's changes (lost
// accounts, sign-ups and credits). A second one refuses to start instead.
const LOCK = FILE + '.lock';
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
function lock() {
  try {
    fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const pid = Number(fs.readFileSync(LOCK, 'utf8'));
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && alive(pid)) {
      throw new Error(`${FILE} is in use by another Flirtuoso process (pid ${pid}). Run only one server per data file. If none is running, delete ${LOCK}.`);
    }
    fs.writeFileSync(LOCK, String(process.pid), { mode: 0o600 }); // left over from a crash
  }
  process.on('exit', () => {
    try { if (fs.readFileSync(LOCK, 'utf8') === String(process.pid)) fs.unlinkSync(LOCK); } catch (e) { /* already gone */ }
  });
}
lock();

let state = { users: [], sessions: [], ledger: [], favorites: [], signups: [], resets: [], purchases: [] };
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
