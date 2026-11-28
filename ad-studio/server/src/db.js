import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// Loaded here (not with import) so that quiet.js can hide Node's
// "experimental" notice for it.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

// Everything the agency keeps lives in DATA_DIR: the database (clients,
// ads, approvals, connections) and the image and video files. By default
// it is outside the app folder (~/ad-studio-data), so redeploying the app
// never touches it.
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(os.homedir(), 'ad-studio-data'));
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'adstudio.db'));
// Hosts such as Hostinger run more than one copy of the app at a time, all
// using this database: a copy waits for another's write instead of failing.
db.exec(`
  PRAGMA busy_timeout = 10000;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS client_secrets (client_id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, client_id TEXT, batch_id TEXT, status TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS jobs_client ON jobs (client_id, created_at);
  CREATE INDEX IF NOT EXISTS jobs_batch ON jobs (batch_id);
  CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY, client_id TEXT, data TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS reviews (token TEXT PRIMARY KEY, job_id TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS reviews_job ON reviews (job_id);
  CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL);
`);

// Which copy of the app is working on a job, and when it last said so.
for (const column of ['worker TEXT', 'heartbeat INTEGER', 'busy INTEGER NOT NULL DEFAULT 0']) {
  try {
    db.exec(`ALTER TABLE jobs ADD COLUMN ${column}`);
  } catch {} // already there
}
db.exec('CREATE INDEX IF NOT EXISTS jobs_busy ON jobs (busy, heartbeat)');

export const now = () => new Date().toISOString();

export function parse(row) {
  return row ? JSON.parse(row.data) : null;
}
