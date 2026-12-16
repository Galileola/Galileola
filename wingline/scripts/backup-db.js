// Daily backup of the SQLite database: node scripts/backup-db.js <database file> <backup folder> [days to keep]
// VACUUM INTO writes a consistent copy even while the app is writing. Copies are private (0600) and
// the oldest beyond the limit are removed. Restore: stop the app, copy a backup over the database file
// (and delete the -wal and -shm files next to it), start the app.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const [src, dir, keepArg] = process.argv.slice(2);
if (!src || !dir) { console.error('Usage: node scripts/backup-db.js <database file> <backup folder> [days to keep]'); process.exit(2); }
if (!fs.existsSync(src)) { console.error('Database not found: ' + src); process.exit(1); }
const keep = Math.max(1, parseInt(keepArg, 10) || 14);

fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
fs.chmodSync(dir, 0o700);
const day = new Date().toISOString().slice(0, 10);
const file = path.join(dir, `flirtuoso-${day}.db`);
const tmp = file + '.part';
fs.rmSync(tmp, { force: true });

const db = new DatabaseSync(src);
db.exec('PRAGMA busy_timeout = 10000');
db.prepare('VACUUM INTO ?').run(tmp);
db.close();
fs.chmodSync(tmp, 0o600);
fs.renameSync(tmp, file); // a half-written copy never has the final name

const old = fs.readdirSync(dir).filter((f) => /^flirtuoso-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -keep);
for (const f of old) fs.rmSync(path.join(dir, f));
console.log(`Backup written: ${file} (${fs.statSync(file).size} bytes); removed ${old.length} old`);
