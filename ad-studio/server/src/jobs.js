import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { db, DATA_DIR, now, parse } from './db.js';

// A job is one ad: a product photo turned into banners (and videos) in
// one or more sizes. Its record is in the database; its pictures are in
// OUTPUT_DIR/<job id>/ and are served under /files.
export const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || path.join(DATA_DIR, 'files'));
const TTL_MS = (Number(process.env.JOB_TTL_DAYS) || 60) * 86400 * 1000;

// Hosts such as Hostinger run several copies of the app at once and send
// each request to any of them; a copy may also be stopped at any moment when
// it gets no requests. So the database is the shared truth:
// - every copy reads a job from the database and saves it by merging: the
//   parts it changed win, everything else is taken from the database, so
//   two copies working on one ad (say, two videos) don't undo each other;
// - a copy working on a job writes a heartbeat every few seconds; when the
//   heartbeat of an unfinished job stops, another copy takes the job over.
export const PROCESS_ID = `${os.hostname()}:${process.pid}`;
const HEARTBEAT_MS = 2000;
const STALE_MS = 45_000;

const live = new Map(); // id -> job object loaded in this copy (code holds on to it while working)
const bases = new Map(); // id -> the job as last read from or written to the database (JSON)
const activity = new Map(); // id -> number of tasks this copy is running for the job
const buffers = new Map(); // id -> pictures kept in memory while working

export const newId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url');

function dir(id) {
  return path.join(OUTPUT_DIR, id);
}

export function saveFile(id, name, buffer) {
  fs.mkdirSync(dir(id), { recursive: true });
  fs.writeFileSync(path.join(dir(id), name), buffer);
  return `/files/${id}/${name}`;
}

export function readFile(id, name) {
  try {
    return fs.readFileSync(path.join(dir(id), name));
  } catch {
    return null;
  }
}

export function filePath(url) {
  const m = /^\/files\/([\w-]+)\/([\w.-]+)$/.exec(url || '');
  return m ? path.join(dir(m[1]), m[2]) : null;
}

function decode(dataUri) {
  return Buffer.from(dataUri.slice(dataUri.indexOf(',') + 1), 'base64');
}

export async function prepareLogo(input) {
  if (!input) return null;
  const buffer = Buffer.isBuffer(input) ? input : decode(input);
  return sharp(buffer).trim({ threshold: 10 }).resize({ width: 800, height: 400, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
}

// Sub-objects merged key by key: one copy may work on the story video while
// another works on the post video.
const MAPS = new Set(['formats', 'videos', 'publishRuns', 'tones']);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Replaces the contents of `into` with `from`, keeping the object itself:
// running code may hold a reference to it.
function assignInPlace(into, from) {
  for (const key of Object.keys(into)) if (!(key in from)) delete into[key];
  Object.assign(into, from);
}

// Three-way merge into `mine`: what this copy changed since `base` wins,
// everything else is taken from the database (`theirs`).
function mergeInto(mine, base, theirs, nested = MAPS) {
  for (const key of new Set([...Object.keys(mine), ...Object.keys(base), ...Object.keys(theirs)])) {
    if (key === '_working') continue;
    if (nested.has(key) && (isObject(mine[key]) || isObject(theirs[key]))) {
      if (!isObject(mine[key])) mine[key] = {};
      mergeInto(mine[key], isObject(base[key]) ? base[key] : {}, isObject(theirs[key]) ? theirs[key] : {}, new Set());
      continue;
    }
    if (!same(mine[key], base[key])) continue; // changed here: keep
    if (same(mine[key], theirs[key])) continue;
    if (theirs[key] === undefined) delete mine[key];
    else if (isObject(mine[key]) && isObject(theirs[key])) assignInPlace(mine[key], structuredClone(theirs[key]));
    else mine[key] = structuredClone(theirs[key]);
  }
}

function serialise(job) {
  const { _working, ...data } = job;
  return JSON.stringify(data);
}

/**
 * Saves a job: merges this copy's changes with the database and brings the
 * object up to date with changes made by other copies. Returns false when
 * the job no longer exists.
 */
export function persist(job) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT data FROM jobs WHERE id = ?').get(job.id);
    if (!row) {
      db.exec('COMMIT');
      live.delete(job.id);
      bases.delete(job.id);
      return false;
    }
    const theirs = JSON.parse(row.data);
    mergeInto(job, bases.has(job.id) ? JSON.parse(bases.get(job.id)) : theirs, theirs);
    const json = serialise(job);
    const working = activity.has(job.id);
    if (json !== row.data || working) {
      db.prepare(`UPDATE jobs SET status = ?, data = ?, updated_at = ?, busy = ?,
        worker = CASE WHEN ? THEN ? ELSE worker END, heartbeat = CASE WHEN ? THEN ? ELSE heartbeat END WHERE id = ?`)
        .run(job.status, json, now(), busy(job) ? 1 : 0, working ? 1 : 0, PROCESS_ID, working ? 1 : 0, Date.now(), job.id);
    }
    db.exec('COMMIT');
    bases.set(job.id, json);
    return true;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw err;
  }
}

/** This copy starts a task for the job (making it, a video, publishing...). */
export function beginWork(job) {
  live.set(job.id, job);
  activity.set(job.id, (activity.get(job.id) || 0) + 1);
}

/** This copy finished one task for the job; saves it. */
export function endWork(job) {
  const left = (activity.get(job.id) || 1) - 1;
  if (left > 0) activity.set(job.id, left);
  else activity.delete(job.id);
  persist(job);
}

/**
 * Creates a job and stores its photo (and logo) on disk. `request` holds
 * the brief: brand, offer, details, style, language, formats and the brand
 * kit fields when the ad is for a saved client.
 */
export async function createJob(request, { photo, logo, clientId = null, batchId = null }) {
  const id = newId();
  const jpeg = await sharp(Buffer.isBuffer(photo) ? photo : decode(photo))
    .rotate()
    .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  saveFile(id, 'photo.jpg', jpeg);
  const logoPng = await prepareLogo(logo);
  if (logoPng) saveFile(id, 'logo.png', logoPng);

  const job = {
    id,
    clientId,
    batchId,
    createdAt: now(),
    status: 'queued',
    stage: 'queued',
    error: null,
    request,
    photo: `/files/${id}/photo.jpg`,
    brief: null,
    formats: Object.fromEntries(request.formats.map((f) => [f, { stage: 'waiting' }])),
    tones: {},
    videos: {},
    avatar: null,
    version: 1,
  };
  const json = serialise(job);
  // Marked as this copy's from the start, so no other copy takes it over
  // before it is queued.
  db.prepare('INSERT INTO jobs (id, client_id, batch_id, status, data, created_at, updated_at, busy, worker, heartbeat) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(id, clientId, batchId, job.status, json, job.createdAt, now(), PROCESS_ID, Date.now());
  live.set(id, job);
  bases.set(id, json);
  return job;
}

/** The job, up to date with the database (and with other copies' work). */
export function getJob(id) {
  const known = live.get(id);
  if (known) return persist(known) ? known : null;
  const row = db.prepare('SELECT data FROM jobs WHERE id = ?').get(id);
  if (!row) return null;
  const job = JSON.parse(row.data);
  live.set(id, job);
  bases.set(id, row.data);
  return job;
}

export function listJobs({ clientId, batchId, limit = 30 } = {}) {
  let sql = 'SELECT data FROM jobs';
  const args = [];
  if (batchId) {
    sql += ' WHERE batch_id = ?';
    args.push(batchId);
  } else if (clientId) {
    sql += ' WHERE client_id = ?';
    args.push(clientId);
  }
  sql += ' ORDER BY created_at DESC LIMIT ?';
  args.push(limit);
  return db.prepare(sql).all(...args).map((row) => {
    const job = parse(row);
    return activity.has(job.id) ? live.get(job.id) : job;
  });
}

/**
 * The pictures a job works with: the photo, the cut-out product, the
 * finished scenes and the brand (name and logo). Loaded from disk after a
 * restart.
 */
export async function jobFiles(job) {
  let f = buffers.get(job.id);
  if (!f) {
    f = { scenes: {} };
    buffers.set(job.id, f);
  }
  f.mime = 'image/jpeg';
  f.photo ??= readFile(job.id, 'photo.jpg');
  if (!f.cutout) {
    const buffer = readFile(job.id, 'cutout.png');
    if (buffer) {
      const { width, height } = await sharp(buffer).metadata();
      f.cutout = { buffer, width, height, aspect: height / width };
    }
  }
  // Scenes are reloaded when the file changed (another copy may have redone one).
  f.sceneStamps ??= {};
  for (const [formatId, state] of Object.entries(job.formats)) {
    if (!state.scene) continue;
    let stamp = null;
    try {
      stamp = fs.statSync(path.join(dir(job.id), path.basename(state.scene))).mtimeMs;
    } catch {}
    if (!f.scenes[formatId] || f.sceneStamps[formatId] !== stamp) {
      f.scenes[formatId] = readFile(job.id, path.basename(state.scene));
      f.sceneStamps[formatId] = stamp;
    }
  }
  if (!f.brand) {
    const logo = readFile(job.id, 'logo.png');
    let logoInfo = null;
    if (logo) {
      const { width, height } = await sharp(logo).metadata();
      logoInfo = { dataUri: `data:image/png;base64,${logo.toString('base64')}`, width, height };
    }
    f.brand = { name: job.request.brand, logo: logoInfo };
  }
  return f;
}

export function publicJob(job) {
  const { _working, ...rest } = job;
  return rest;
}

/**
 * Takes over unfinished jobs nobody is working on any more (their copy of
 * the app was stopped), and calls resume(job) for each.
 */
export function adoptOrphans(resume) {
  const cutoff = Date.now() - STALE_MS;
  const rows = db.prepare('SELECT id FROM jobs WHERE busy = 1 AND (heartbeat IS NULL OR heartbeat < ?)').all(cutoff);
  for (const { id } of rows) {
    if (activity.has(id)) continue;
    const claimed = db.prepare('UPDATE jobs SET worker = ?, heartbeat = ? WHERE id = ? AND busy = 1 AND (heartbeat IS NULL OR heartbeat < ?)')
      .run(PROCESS_ID, Date.now(), id, cutoff);
    if (claimed.changes !== 1) continue; // another copy was quicker
    live.delete(id);
    bases.delete(id);
    const job = getJob(id);
    if (!job) continue;
    console.log(`[${id}] taking over unfinished work`);
    try {
      resume(job);
    } catch (err) {
      console.error(`[${id}] could not take over:`, err.message);
    }
    if (!activity.has(id)) persist(job); // nothing left to do: clears the busy flag
  }
}

// Jobs saved before heartbeats existed: work out once whether they are unfinished.
function markOldBusyJobs() {
  for (const row of db.prepare('SELECT id, data FROM jobs WHERE heartbeat IS NULL AND busy = 0').all()) {
    if (busy(JSON.parse(row.data))) db.prepare('UPDATE jobs SET busy = 1 WHERE id = ?').run(row.id);
  }
}

function busy(job) {
  return job.status === 'running' || job.status === 'queued'
    || Object.values(job.formats).some((f) => !['done', 'error', 'waiting'].includes(f.stage))
    || Object.values(job.videos || {}).some((v) => ['starting', 'rendering', 'finishing'].includes(v.status))
    || job.avatar?.status === 'working'
    || Object.values(job.publishRuns || {}).some((r) => r.status === 'working');
}

// Some hosts (Hostinger's Node.js hosting, free plans elsewhere) put an app
// to sleep when no requests come in. While work is in progress, the server
// calls its own public address once a minute so it stays awake.
let selfUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || null;
export function rememberAddress(url) {
  if (!selfUrl && /^https?:\/\//.test(url)) selfUrl = url.replace(/\/+$/, '');
}

/**
 * Saves the jobs this copy works on every few seconds (that is also its
 * heartbeat), takes over abandoned jobs, and removes old jobs and their files.
 */
export function startHousekeeping(resume) {
  setInterval(() => {
    for (const id of activity.keys()) {
      const job = live.get(id);
      try {
        if (job) persist(job);
      } catch (err) {
        console.error(`[${id}] saving failed:`, err.message);
      }
    }
  }, HEARTBEAT_MS).unref();

  // Keeps this copy awake while it works (see rememberAddress).
  setInterval(() => {
    if (selfUrl && activity.size) fetch(`${selfUrl}/health`, { signal: AbortSignal.timeout(20_000) }).catch(() => {});
  }, 30_000).unref();

  markOldBusyJobs();
  const adopt = () => {
    try {
      adoptOrphans(resume);
    } catch (err) {
      console.error('Taking over unfinished work failed:', err.message);
    }
  };
  setTimeout(adopt, 3000).unref();
  setInterval(adopt, 15_000).unref();

  const sweep = () => {
    const cutoff = new Date(Date.now() - TTL_MS).toISOString();
    for (const row of db.prepare('SELECT id FROM jobs WHERE created_at < ?').all(cutoff)) {
      fs.rmSync(dir(row.id), { recursive: true, force: true });
      db.prepare('DELETE FROM reviews WHERE job_id = ?').run(row.id);
      db.prepare('DELETE FROM jobs WHERE id = ?').run(row.id);
      live.delete(row.id);
      bases.delete(row.id);
      buffers.delete(row.id);
    }
    // Jobs this copy doesn't work on don't need to stay in memory.
    for (const id of [...live.keys()]) {
      if (!activity.has(id)) {
        buffers.delete(id);
        live.delete(id);
        bases.delete(id);
      }
    }
    db.prepare('DELETE FROM oauth_states WHERE created_at < ?').run(new Date(Date.now() - 3600 * 1000).toISOString());
  };
  sweep();
  setInterval(sweep, 600 * 1000).unref();
}
