const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'db.json');
fs.mkdirSync(path.dirname(FILE), { recursive: true });

let state = { users: [], sessions: [], campaigns: [], ledger: [], jobs: [] };
if (fs.existsSync(FILE)) {
  try { state = { ...state, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (e) { /* start fresh */ }
}

let timer = null;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, FILE);
  }, 50);
}
function flush() {
  clearTimeout(timer);
  fs.writeFileSync(FILE, JSON.stringify(state));
}
const id = (p) => p + '_' + crypto.randomBytes(6).toString('hex');

module.exports = { state, save, flush, id };
