import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { ffmpeg, probe } from './tools.js';
import { startVideo, videoResult } from './fal.js';
import { renderOverlay } from './typeset.js';
import { jobFiles, saveFile, persist, filePath, beginWork, endWork } from './jobs.js';

const POLL_MS = 6000;
const GIVE_UP_MS = 25 * 60 * 1000;

// Puts the banner text on the AI video: it fades in after half a second.
async function addText(job, formatId, rawVideo) {
  const files = await jobFiles(job);
  const state = job.formats[formatId];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adstudio-'));
  try {
    const input = path.join(dir, 'in.mp4');
    const overlayFile = path.join(dir, 'text.png');
    const output = path.join(dir, 'out.mp4');
    fs.writeFileSync(input, rawVideo);
    const { width, height } = await probe(input);
    const overlay = await renderOverlay({
      formatId, layoutId: state.layout, width, height, styleId: job.brief.style,
      copy: job.brief.copy, brand: files.brand, palette: job.brief.palette, tone: job.tones[formatId],
    });
    fs.writeFileSync(overlayFile, overlay);
    await ffmpeg([
      '-y', '-i', input, '-loop', '1', '-i', overlayFile,
      '-filter_complex', '[1:v]format=rgba,fade=in:st=0.5:d=0.7:alpha=1[t];[0:v][t]overlay=0:0:shortest=1,format=yuv420p',
      '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-movflags', '+faststart', '-an', output,
    ]);
    return fs.readFileSync(output);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Adds the text to the AI clip and saves the finished video.
async function finish(job, formatId, rawVideo) {
  const video = job.videos[formatId];
  video.status = 'finishing';
  const started = Date.now();
  const finished = await addText(job, formatId, rawVideo);
  video.url = saveFile(job.id, `video-${formatId}-v${job.version}.mp4`, finished);
  video.status = 'done';
  endWork(job);
  console.log(`[${job.id}] video ${formatId}: done (text added in ${((Date.now() - started) / 1000).toFixed(0)}s)`);
}

function fail(job, formatId, err) {
  console.error(`[${job.id}] video ${formatId} failed:`, err.message);
  const video = job.videos[formatId];
  video.status = 'error';
  video.error = 'The video could not be made. Please try again.';
  endWork(job);
}

// Waits for the AI video in the background, then adds the text.
export function followVideo(job, formatId) {
  beginWork(job); // ends in finish() or fail()
  const video = job.videos[formatId];
  const poll = async () => {
    try {
      const result = await videoResult(video.requestId);
      if (result.status !== 'COMPLETED') {
        if (Date.now() - video.startedAt > GIVE_UP_MS) throw new Error('Video took too long');
        setTimeout(poll, POLL_MS);
        return;
      }
      console.log(`[${job.id}] video ${formatId}: filmed in ${Math.round((Date.now() - video.startedAt) / 1000)}s`);
      saveFile(job.id, `video-${formatId}-clean.mp4`, result.video);
      await finish(job, formatId, result.video);
    } catch (err) {
      fail(job, formatId, err);
    }
  };
  setTimeout(poll, POLL_MS);
}

// The AI clip (without text) is kept. If it was made from the picture that
// is in the banner now, a new try only adds the text again: no new AI video
// is ordered, so it is quick and costs nothing.
function reusableClip(job, formatId) {
  const clip = filePath(`/files/${job.id}/video-${formatId}-clean.mp4`);
  const scene = filePath(job.formats[formatId]?.scene);
  try {
    if (clip && scene && fs.statSync(clip).mtimeMs >= fs.statSync(scene).mtimeMs) return fs.readFileSync(clip);
  } catch {}
  return null;
}

/** Starts a video ad for one finished format and follows it in the background. */
export async function makeVideo(job, formatId) {
  const clip = reusableClip(job, formatId);
  if (clip) {
    beginWork(job); // ends in finish() or fail()
    job.videos[formatId] = { status: 'finishing', startedAt: Date.now(), reused: true };
    persist(job);
    console.log(`[${job.id}] video ${formatId}: reusing the clip already filmed`);
    finish(job, formatId, clip).catch((err) => fail(job, formatId, err));
    return;
  }
  const files = await jobFiles(job);
  const image = await sharp(files.scenes[formatId]).jpeg({ quality: 92 }).toBuffer();
  const prompt = `${job.brief.video.motion} The ${job.brief.product.name} stays perfectly still, sharp and unchanged, with its label exactly as it is. No text appears.`;
  job.videos[formatId] = { status: 'starting', startedAt: Date.now() };
  job.videos[formatId].requestId = await startVideo({ image, prompt });
  job.videos[formatId].status = 'rendering';
  persist(job);
  console.log(`[${job.id}] video ${formatId}: filming started`);
  followVideo(job, formatId);
}

/** Takes over the videos of a job whose copy of the app stopped. */
export function resumeVideosOf(job) {
  for (const [formatId, video] of Object.entries(job.videos || {})) {
    if (['rendering', 'finishing'].includes(video.status) && video.requestId) {
      console.log(`[${job.id}] video ${formatId}: still filming, following it again`);
      video.status = 'rendering';
      followVideo(job, formatId);
    } else if (video.status === 'finishing' && video.reused) {
      makeVideo(job, formatId).catch((err) => {
        console.error(`[${job.id}] video ${formatId} failed:`, err.message);
        job.videos[formatId] = { status: 'error', error: 'The video could not be made. Please try again.' };
        persist(job);
      });
    } else if (['starting', 'rendering', 'finishing'].includes(video.status)) {
      video.status = 'error';
      video.error = 'The video was interrupted. Please try again.';
    }
  }
}
