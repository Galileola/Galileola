const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

// SQLite, so several server processes can share one data file safely. Hosts such as Hostinger
// (LiteSpeed) start more than one Node process per site; SQLite's file locks keep their writes from
// overwriting each other. Every read goes to the file, so each process sees the others' changes.
const FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'flirtuoso.db');
fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 });
// The file holds password hashes and personal data: owner-only permissions (SQLite gives its
// -wal and -shm files the same permissions as the database file).
if (!fs.existsSync(FILE)) fs.writeFileSync(FILE, '', { mode: 0o600 }); // an empty file is an empty database
try { fs.chmodSync(FILE, 0o600); } catch (e) { /* not the owner: leave it */ }

const sql = new DatabaseSync(FILE);
sql.exec('PRAGMA busy_timeout = 5000'); // wait for another process's write instead of failing
try { sql.exec('PRAGMA journal_mode = WAL'); } catch (e) { /* stays in the default journal mode */ }
sql.exec(`
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, pass TEXT NOT NULL,
    credits INTEGER NOT NULL DEFAULT 0, language TEXT, tone TEXT, uiLang TEXT, voice TEXT,
    adultConfirmedAt INTEGER, termsAcceptedAt INTEGER, emailVerifiedAt INTEGER, createdAt INTEGER);
  CREATE TABLE IF NOT EXISTS sessions (tokenHash TEXT PRIMARY KEY, userId TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions (userId);
  CREATE TABLE IF NOT EXISTS signups (id TEXT PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE, email TEXT NOT NULL,
    pass TEXT NOT NULL, uiLang TEXT, adultConfirmedAt INTEGER, termsAcceptedAt INTEGER, at INTEGER NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS signups_email ON signups (email);
  CREATE TABLE IF NOT EXISTS resets (tokenHash TEXT PRIMARY KEY, userId TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS resets_user ON resets (userId);
  CREATE TABLE IF NOT EXISTS ledger (id TEXT PRIMARY KEY, userId TEXT NOT NULL, delta INTEGER NOT NULL,
    reason TEXT, at INTEGER NOT NULL, purchase TEXT);
  CREATE INDEX IF NOT EXISTS ledger_user ON ledger (userId);
  CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY, userId TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS favorites_user ON favorites (userId);
  CREATE TABLE IF NOT EXISTS purchases (id TEXT PRIMARY KEY, at INTEGER NOT NULL, credits INTEGER, data TEXT,
    accountDeletedAt INTEGER);
  CREATE TABLE IF NOT EXISTS hits (k TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS hits_k ON hits (k, at);
`);

// Table and column names below always come from this code, never from a request; values are
// always bound as parameters.
const statements = new Map();
function st(text) {
  let s = statements.get(text);
  if (!s) { s = sql.prepare(text); statements.set(text, s); }
  return s;
}
const one = (text, ...p) => { const r = st(text).get(...p); return r ? { ...r } : null; };
const all = (text, ...p) => st(text).all(...p).map((r) => ({ ...r }));
const run = (text, ...p) => st(text).run(...p);
function insert(table, row) {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  return run(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => row[k]));
}
function update(table, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  run(`UPDATE ${table} SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`, ...keys.map((k) => fields[k]), id);
}

// A transaction holds SQLite's write lock from its first statement, so a check and the change
// that depends on it happen together even when another process writes at the same time.
// Keep the function synchronous (no await inside). Nested calls join the outer transaction.
let depth = 0;
function tx(fn) {
  if (depth) return fn();
  sql.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    sql.exec('COMMIT');
    return r;
  } catch (e) {
    try { sql.exec('ROLLBACK'); } catch (e2) { /* already rolled back */ }
    throw e;
  } finally { depth--; }
}

// Per-key rate limit shared by all processes: max n hits per windowMs (record=false only checks).
// Keys are hashed, so the table holds no email or IP addresses; rows older than a day are pruned.
function throttle(key, n, windowMs, record = true) {
  const k = crypto.createHash('sha256').update(key).digest('hex');
  const now = Date.now();
  return tx(() => {
    if (one('SELECT COUNT(*) AS c FROM hits WHERE k = ? AND at > ?', k, now - windowMs).c >= n) return true;
    if (record) run('INSERT INTO hits (k, at) VALUES (?, ?)', k, now);
    return false;
  });
}

const id = (p) => p + '_' + crypto.randomBytes(8).toString('hex');
const close = () => { try { sql.close(); } catch (e) { /* already closed */ } };

module.exports = { FILE, one, all, run, insert, update, tx, throttle, id, close };
