// Data storage: one async API, two backends.
// - MySQL / MariaDB when DATABASE_URL (or DB_NAME + DB_USER + DB_PASSWORD) is set. This is the production setup;
//   on Hostinger the database runs on the same server as the app (host 127.0.0.1).
// - In memory, saved to a JSON file, otherwise. For local development and the tests.
// The database is the source of truth on every request, so restarts, redeploys and several app processes are safe.
// Rules: change a campaign only through campaigns.update(id, fn). It locks the campaign while fn runs on a fresh
// copy, so parallel changes queue up and none is lost (keep fn quick and synchronous: no AI or network calls inside).
// Credits change only through debit()/credit(), which are atomic and write the ledger in the same step.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const newId = (p) => p + '_' + crypto.randomBytes(6).toString('hex');
const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const emailTaken = () => Object.assign(new Error('Email already registered'), { status: 409, code: 'email_taken' });

// ---------- memory backend (JSON file) ----------
function memoryStore(file) {
  let s = { users: [], sessions: [], ledger: [], campaigns: [], jobs: [] };
  let timer = null;
  const persist = () => {
    if (!file) return;
    clearTimeout(timer);
    timer = setTimeout(flush, 50);
  };
  function flush() {
    if (!file) return;
    clearTimeout(timer);
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(s));
    fs.renameSync(tmp, file);
  }
  const user = (id) => s.users.find((u) => u.id === id);
  const camp = (id) => s.campaigns.find((c) => c.doc.id === id);

  return {
    kind: 'memory',
    async init() {
      if (!file) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file)) {
        try { s = { ...s, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { /* start fresh */ }
      }
    },
    flush,
    async close() { flush(); },
    users: {
      async create(u) {
        if (s.users.some((x) => x.email === u.email)) throw emailTaken();
        s.users.push({ ...clone(u), credits: 0 });
        persist();
        return clone(user(u.id));
      },
      async get(id) { return clone(user(id)) || null; },
      async byEmail(email) { return clone(s.users.find((u) => u.email === email)) || null; },
      async update(id, fields) {
        const u = user(id);
        if (!u) return null;
        const { credits, id: _i, email: _e, ...rest } = fields;
        Object.assign(u, clone(rest));
        persist();
        return clone(u);
      },
      // Deletes the account and everything in it. The credit ledger (amounts and dates, no personal data) is kept
      // for bookkeeping.
      async delete(id) {
        s.users = s.users.filter((u) => u.id !== id);
        s.sessions = s.sessions.filter((x) => x.userId !== id);
        s.campaigns = s.campaigns.filter((r) => r.doc.userId !== id);
        s.jobs = s.jobs.filter((j) => j.userId !== id);
        persist();
      },
    },
    async debit(userId, amount, reason) {
      const u = user(userId);
      if (!u || u.credits < amount) return null;
      u.credits -= amount;
      s.ledger.push({ id: newId('led'), userId, delta: -amount, reason, ref: null, at: Date.now() });
      persist();
      return u.credits;
    },
    async credit(userId, amount, reason, ref = null) {
      const u = user(userId);
      if (!u || (ref && s.ledger.some((l) => l.ref === ref))) return null;
      u.credits += amount;
      s.ledger.push({ id: newId('led'), userId, delta: amount, reason, ref, at: Date.now() });
      persist();
      return u.credits;
    },
    async ledger(userId, limit = 50) {
      return clone(s.ledger.filter((l) => l.userId === userId).slice(-limit).reverse());
    },
    sessions: {
      async create(userId) {
        const token = crypto.randomBytes(32).toString('hex');
        s.sessions.push({ hash: tokenHash(token), userId, at: Date.now() });
        persist();
        return token;
      },
      async user(token, maxAgeMs) {
        const h = tokenHash(token);
        const x = s.sessions.find((y) => y.hash === h && Date.now() - y.at < maxAgeMs);
        return x ? clone(user(x.userId)) || null : null;
      },
      async prune(maxAgeMs) {
        s.sessions = s.sessions.filter((y) => Date.now() - y.at < maxAgeMs);
        persist();
      },
    },
    campaigns: {
      async create(c) { s.campaigns.push({ doc: clone(c), version: 1 }); persist(); return clone(c); },
      async get(id) { const r = camp(id); return r ? clone(r.doc) : null; },
      async list(userId) {
        return s.campaigns.filter((r) => r.doc.userId === userId).map((r) => clone(r.doc)).sort((a, b) => b.createdAt - a.createdAt);
      },
      async launched(userId) {
        return s.campaigns.filter((r) => r.doc.userId === userId && r.doc.launch).map((r) => clone(r.doc)).sort((a, b) => b.launch.launchedAt - a.launch.launchedAt);
      },
      async autoOptimized() {
        return s.campaigns.filter((r) => r.doc.launch && r.doc.launch.autoOptimize).map((r) => clone(r.doc));
      },
      // fn(doc) changes the doc in place; it may throw to cancel, or return false to change nothing.
      async update(id, fn) {
        const r = camp(id);
        if (!r) return null;
        const doc = clone(r.doc);
        if (fn(doc) === false) return doc;
        r.doc = doc;
        r.version += 1;
        persist();
        return clone(doc);
      },
    },
    jobs: {
      async create(j) { s.jobs.push(clone(j)); persist(); return clone(j); },
      async get(id) { return clone(s.jobs.find((j) => j.id === id)) || null; },
      async update(id, fields) {
        const j = s.jobs.find((x) => x.id === id);
        if (j) { Object.assign(j, clone(fields)); persist(); }
        return clone(j) || null;
      },
    },
  };
}

// ---------- MySQL / MariaDB backend ----------
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS af_users (
    id VARCHAR(32) PRIMARY KEY, email VARCHAR(190) NOT NULL UNIQUE, credits INT NOT NULL DEFAULT 0,
    data LONGTEXT NOT NULL, created_at BIGINT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS af_sessions (
    token_hash CHAR(64) PRIMARY KEY, user_id VARCHAR(32) NOT NULL, created_at BIGINT NOT NULL, KEY (user_id), KEY (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS af_ledger (
    id VARCHAR(32) PRIMARY KEY, user_id VARCHAR(32) NOT NULL, delta INT NOT NULL, reason VARCHAR(190) NOT NULL,
    ref VARCHAR(190) NULL UNIQUE, at BIGINT NOT NULL, KEY (user_id, at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS af_campaigns (
    id VARCHAR(32) PRIMARY KEY, user_id VARCHAR(32) NOT NULL, created_at BIGINT NOT NULL, launched_at BIGINT NULL,
    auto_opt TINYINT NOT NULL DEFAULT 0, version INT NOT NULL DEFAULT 1, data LONGTEXT NOT NULL,
    KEY (user_id, created_at), KEY (auto_opt)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS af_jobs (
    id VARCHAR(32) PRIMARY KEY, user_id VARCHAR(32) NOT NULL, data LONGTEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];
const TABLES = ['af_users', 'af_sessions', 'af_ledger', 'af_campaigns', 'af_jobs'];

function mysqlStore(config) {
  const mysql = require('mysql2/promise');
  const pool = mysql.createPool({ ...config, connectionLimit: 5, charset: 'utf8mb4', dateStrings: true });
  const q = async (sql, params = []) => (await pool.execute(sql, params))[0];
  const one = async (sql, params) => (await q(sql, params))[0] || null;
  const userRow = (r) => (r ? { ...JSON.parse(r.data), id: r.id, email: r.email, credits: Number(r.credits) } : null);
  const campRow = (r) => (r ? JSON.parse(r.data) : null);
  async function tx(fn) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const out = await fn((sql, params = []) => conn.execute(sql, params).then((x) => x[0]));
      await conn.commit();
      return out;
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally { conn.release(); }
  }
  const campaignMeta = (d) => [d.launch ? d.launch.launchedAt : null, d.launch && d.launch.autoOptimize ? 1 : 0];

  return {
    kind: 'mysql',
    async init() { for (const sql of SCHEMA) await q(sql); },
    flush() {},
    async close() { await pool.end(); },
    // Only for the test suite, and only on a database whose name ends in _test.
    async resetForTests() {
      if (!/_test$/.test(config.database || '')) throw new Error('Refusing to reset a database not named *_test');
      for (const t of TABLES) await q(`DELETE FROM ${t}`);
    },
    users: {
      async create(u) {
        const { id, email, ...rest } = u;
        try {
          await q('INSERT INTO af_users (id, email, credits, data, created_at) VALUES (?, ?, 0, ?, ?)', [id, email, JSON.stringify({ ...rest, credits: undefined }), u.createdAt || Date.now()]);
        } catch (e) {
          if (e.code === 'ER_DUP_ENTRY') throw emailTaken();
          throw e;
        }
        return userRow(await one('SELECT * FROM af_users WHERE id = ?', [id]));
      },
      async get(id) { return userRow(await one('SELECT * FROM af_users WHERE id = ?', [id])); },
      async byEmail(email) { return userRow(await one('SELECT * FROM af_users WHERE email = ?', [email])); },
      async update(id, fields) {
        const { credits, id: _i, email: _e, ...rest } = fields;
        return tx(async (x) => {
          const r = (await x('SELECT data FROM af_users WHERE id = ? FOR UPDATE', [id]))[0];
          if (!r) return null;
          await x('UPDATE af_users SET data = ? WHERE id = ?', [JSON.stringify({ ...JSON.parse(r.data), ...rest }), id]);
          return userRow((await x('SELECT * FROM af_users WHERE id = ?', [id]))[0]);
        });
      },
      // Deletes the account and everything in it. The credit ledger (amounts and dates, no personal data) is kept
      // for bookkeeping.
      async delete(id) {
        await tx(async (x) => {
          for (const t of ['af_sessions', 'af_campaigns', 'af_jobs', 'af_users']) await x(`DELETE FROM ${t} WHERE ${t === 'af_users' ? 'id' : 'user_id'} = ?`, [id]);
        });
      },
    },
    async debit(userId, amount, reason) {
      return tx(async (x) => {
        const r = await x('UPDATE af_users SET credits = credits - ? WHERE id = ? AND credits >= ?', [amount, userId, amount]);
        if (!r.affectedRows) return null;
        await x('INSERT INTO af_ledger (id, user_id, delta, reason, ref, at) VALUES (?, ?, ?, ?, NULL, ?)', [newId('led'), userId, -amount, reason, Date.now()]);
        return Number((await x('SELECT credits FROM af_users WHERE id = ?', [userId]))[0].credits);
      });
    },
    // ref makes a credit happen at most once (e.g. one Stripe payment); a repeat returns null.
    async credit(userId, amount, reason, ref = null) {
      try {
        return await tx(async (x) => {
          await x('INSERT INTO af_ledger (id, user_id, delta, reason, ref, at) VALUES (?, ?, ?, ?, ?, ?)', [newId('led'), userId, amount, reason, ref, Date.now()]);
          const r = await x('UPDATE af_users SET credits = credits + ? WHERE id = ?', [amount, userId]);
          if (!r.affectedRows) throw Object.assign(new Error('no such user'), { noUser: true });
          return Number((await x('SELECT credits FROM af_users WHERE id = ?', [userId]))[0].credits);
        });
      } catch (e) {
        if (e.noUser || e.code === 'ER_DUP_ENTRY') return null;
        throw e;
      }
    },
    async ledger(userId, limit = 50) {
      const rows = await q(`SELECT id, user_id, delta, reason, at FROM af_ledger WHERE user_id = ? ORDER BY at DESC, id DESC LIMIT ${Math.max(1, Math.min(500, limit | 0))}`, [userId]);
      return rows.map((r) => ({ id: r.id, userId: r.user_id, delta: r.delta, reason: r.reason, at: Number(r.at) }));
    },
    sessions: {
      async create(userId) {
        const token = crypto.randomBytes(32).toString('hex');
        await q('INSERT INTO af_sessions (token_hash, user_id, created_at) VALUES (?, ?, ?)', [tokenHash(token), userId, Date.now()]);
        return token;
      },
      async user(token, maxAgeMs) {
        return userRow(await one('SELECT u.* FROM af_sessions s JOIN af_users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.created_at > ?', [tokenHash(token), Date.now() - maxAgeMs]));
      },
      async prune(maxAgeMs) { await q('DELETE FROM af_sessions WHERE created_at < ?', [Date.now() - maxAgeMs]); },
    },
    campaigns: {
      async create(c) {
        await q('INSERT INTO af_campaigns (id, user_id, created_at, launched_at, auto_opt, version, data) VALUES (?, ?, ?, ?, ?, 1, ?)', [c.id, c.userId, c.createdAt, ...campaignMeta(c), JSON.stringify(c)]);
        return clone(c);
      },
      async get(id) { return campRow(await one('SELECT data FROM af_campaigns WHERE id = ?', [id])); },
      async list(userId) { return (await q('SELECT data FROM af_campaigns WHERE user_id = ? ORDER BY created_at DESC', [userId])).map(campRow); },
      async launched(userId) {
        return (await q('SELECT data FROM af_campaigns WHERE user_id = ? AND launched_at IS NOT NULL ORDER BY launched_at DESC', [userId])).map(campRow);
      },
      async autoOptimized() { return (await q('SELECT data FROM af_campaigns WHERE auto_opt = 1')).map(campRow); },
      // The row lock (SELECT ... FOR UPDATE) makes parallel changes wait for each other; a throwing fn rolls back.
      async update(id, fn) {
        return tx(async (x) => {
          const r = (await x('SELECT data FROM af_campaigns WHERE id = ? FOR UPDATE', [id]))[0];
          if (!r) return null;
          const doc = JSON.parse(r.data);
          if (fn(doc) === false) return doc;
          await x('UPDATE af_campaigns SET data = ?, version = version + 1, launched_at = ?, auto_opt = ? WHERE id = ?', [JSON.stringify(doc), ...campaignMeta(doc), id]);
          return doc;
        });
      },
    },
    jobs: {
      async create(j) {
        await q('INSERT INTO af_jobs (id, user_id, data) VALUES (?, ?, ?)', [j.id, j.userId, JSON.stringify(j)]);
        return clone(j);
      },
      async get(id) { const r = await one('SELECT data FROM af_jobs WHERE id = ?', [id]); return r ? JSON.parse(r.data) : null; },
      async update(id, fields) {
        return tx(async (x) => {
          const r = (await x('SELECT data FROM af_jobs WHERE id = ? FOR UPDATE', [id]))[0];
          if (!r) return null;
          const j = { ...JSON.parse(r.data), ...fields };
          await x('UPDATE af_jobs SET data = ? WHERE id = ?', [JSON.stringify(j), id]);
          return j;
        });
      },
    },
  };
}

function dbConfig(env = process.env) {
  if (env.DATABASE_URL) {
    const u = new URL(env.DATABASE_URL);
    if (!/^mysql|^mariadb/.test(u.protocol)) throw new Error('DATABASE_URL must start with mysql://');
    return { host: u.hostname, port: +u.port || 3306, user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.slice(1) };
  }
  if (env.DB_NAME) return { host: env.DB_HOST || '127.0.0.1', port: +env.DB_PORT || 3306, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME };
  return null;
}

function createStore(env = process.env) {
  const conf = dbConfig(env);
  if (conf) return mysqlStore(conf);
  return memoryStore(env.DB_FILE || path.join(__dirname, '..', 'data', 'store.json'));
}

module.exports = { createStore, newId, dbConfig };
