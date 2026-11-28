import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const run = promisify(execFile);
const require = createRequire(import.meta.url);

// Small servers (shared hosting) count threads against a process limit, so
// image work uses few threads and little cache.
sharp.concurrency(Number(process.env.SHARP_CONCURRENCY) || 2);
sharp.cache({ memory: 64, items: 20 });

// ffmpeg: FFMPEG_PATH if set, else the system's, else the copy bundled
// through npm (ffmpeg-static), which works on hosting without ffmpeg.
function findFfmpeg() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return 'ffmpeg';
  } catch {
    try {
      return require('ffmpeg-static') || 'ffmpeg';
    } catch {
      return 'ffmpeg';
    }
  }
}

export const FFMPEG = findFfmpeg();

// Shared hosting limits how many threads one account may run (all its
// websites together), and ffmpeg otherwise starts about one per CPU core of
// the (large) server. With one thread per step ffmpeg needs about ten in all,
// which is still quick for 5-second clips.
const THREADS = String(Math.max(1, Number(process.env.FFMPEG_THREADS) || 1));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// "No thread or process free right now": worth waiting a little and trying again.
const isBusy = (err) => /Resource temporarily unavailable|EAGAIN/i.test(`${err?.code} ${err?.message} ${err?.stderr}`);

// Adds the thread limit before every input (decoding) and before the output
// file, which is always the last argument (encoding).
function withThreads(args) {
  const out = [];
  args.forEach((arg, i) => {
    if (arg === '-i' || i === args.length - 1) out.push('-threads', THREADS);
    out.push(arg);
  });
  return out;
}

// A short description of why ffmpeg failed, for the server log.
function describe(err) {
  if (!err) return '';
  const tail = String(err.stderr || '').trim().split('\n').slice(-3).join(' | ');
  return [err.code && `code ${err.code}`, err.signal && `signal ${err.signal}`, tail || err.message].filter(Boolean).join('; ').slice(0, 600);
}

export async function ffmpeg(args) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-filter_threads', '1', '-filter_complex_threads', '1', ...withThreads(args)], { maxBuffer: 20 * 1024 * 1024 });
    } catch (err) {
      if (isBusy(err) && attempt < 4) {
        await sleep(attempt * 8000);
        continue;
      }
      throw new Error(`ffmpeg failed: ${describe(err)}`);
    }
  }
}

/** Width, height and length of a video, read from ffmpeg's report (no ffprobe needed). */
export async function probe(file) {
  for (let attempt = 1; ; attempt++) {
    let report = '';
    let failure = null;
    try {
      await run(FFMPEG, ['-hide_banner', '-threads', '1', '-i', file], { maxBuffer: 5 * 1024 * 1024 });
    } catch (err) {
      // ffmpeg exits with an error when given no output; the report is still
      // there. Some hosts (Hostinger) leave err.stderr empty and put it only
      // in the message, so read both.
      report = `${err.stderr || ''}\n${err.message || ''}`;
      failure = err;
    }
    const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(report);
    const v = /Stream #[^\n]*Video:[^\n]*?,\s(\d{2,5})x(\d{2,5})/.exec(report);
    if (d && v) return { width: Number(v[1]), height: Number(v[2]), duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) };
    if (isBusy(failure) && attempt < 4) {
      await sleep(attempt * 8000);
      continue;
    }
    throw new Error(`Could not read the video (${describe(failure) || 'no report'})`);
  }
}

// Checked at start-up with a real (tiny) encode and read-back, the same work a
// video ad needs, and shown on /health. A host that can't do it is noticed
// before anyone pays for a video, and the reason is in the server log.
let ffmpegReady = null;
export async function checkFfmpeg() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adstudio-check-'));
  try {
    const clip = path.join(dir, 'check.mp4');
    await ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=24:duration=1', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', clip]);
    await probe(clip);
    if (ffmpegReady === false) console.log('Video tool (ffmpeg) works again.');
    ffmpegReady = true;
  } catch (err) {
    ffmpegReady = false;
    console.error(`Video tool (ffmpeg) does not work here: ${err.message}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
checkFfmpeg();

export function videoTools() {
  return { ready: ffmpegReady, source: FFMPEG === 'ffmpeg' ? 'system' : process.env.FFMPEG_PATH ? 'FFMPEG_PATH' : 'bundled' };
}
