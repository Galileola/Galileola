import sharp from 'sharp';
import './tools.js';
import { writeEffect } from './director.js';
import { expandPhoto, startVideo, videoResult } from './fal.js';
import { jobFiles, saveFile, persist, beginWork, endWork } from './jobs.js';

// Effect videos: a real photo of a client's shop or product, and one
// spectacular AI effect around it (the kind of clip that stops the scroll
// on Reels and TikTok). Claude plans it from the photo, the photo is made
// the video's shape, and Kling films it with sound.

export const EFFECTS = {
  flames: { label: 'Flames', idea: 'Huge, roaring flames burst up behind the subject into the sky, like a spectacular pyrotechnic show; heat haze and glowing embers drift; the subject stays perfectly intact, lit by warm firelight.' },
  giant: { label: 'Giant product', idea: 'A gigantic version of the client’s signature product (decide what fits the photo and the business) rises up or lands behind the subject, towering over it, with a gentle ground shake; fun and surreal, photorealistic.' },
  splash: { label: 'Splash', idea: 'The product bursts into a slow-motion explosion of its ingredients and a liquid splash that swirls around it, then settles; a premium commercial look.' },
  fireworks: { label: 'Fireworks', idea: 'Dusk falls quickly, colourful fireworks burst in the sky above the subject and golden confetti drifts down; a festive grand-opening feeling.' },
  winter: { label: 'Winter magic', idea: 'Snow starts to fall, warm string lights and garlands light up, the windows glow; a cosy Christmas atmosphere.' },
  storm: { label: 'Lightning storm', idea: 'Dark clouds roll in fast, lightning strikes in the distance behind the subject and the wind picks up; dramatic and cinematic, the subject stays bright and safe.' },
  custom: { label: 'Your own idea', idea: null },
};
export const EFFECT_IDS = Object.keys(EFFECTS);

// What the video model must avoid.
const NEGATIVE = 'text, letters, captions, watermark, changed or warped signage, changed logo, building on fire, burning building, damaged building, collapse, smoke damage, injured people, people screaming, emergency vehicles, morphing, distortion, blur, low quality';

const SHAPES = {
  reel: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
};

const POLL_MS = 6000;
const GIVE_UP_MS = 25 * 60 * 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Makes the photo the video's shape. A photo close to the shape is cropped;
 * a wider one (a shop front photographed in landscape) is continued above
 * and below by an outpainting model that keeps the photo itself exactly as
 * it is.
 */
export async function prepareStill(photo, shapeId, extend) {
  const { width: W, height: H } = SHAPES[shapeId] || SHAPES.reel;
  const { width: w, height: h } = await sharp(photo).metadata();
  if (h / w >= (H / W) * 0.88) {
    return sharp(photo).resize(W, H, { fit: 'cover' }).jpeg({ quality: 92 }).toBuffer();
  }
  // Photo across the full width, a little below the middle: more room above for the effect.
  const ph = Math.round((h * W) / w);
  const top = Math.round((H - ph) * 0.6);
  const placed = await sharp(photo).resize(W, ph, { fit: 'fill' }).jpeg({ quality: 95 }).toBuffer();
  const expanded = await expandPhoto({
    image: placed,
    canvas: [W, H],
    size: [W, ph],
    location: [0, top],
    prompt: `${extend || ''} Seamless photorealistic continuation of the same photo, same light, perspective and colours.`,
  });
  return sharp(expanded).resize(W, H, { fit: 'cover' }).jpeg({ quality: 92 }).toBuffer();
}

/** Makes (or, after a restart, continues) an effect video. Runs in the background. */
export function runEffect(job) {
  beginWork(job);
  (async () => {
    const effect = job.effect;
    try {
      job.status = 'running';
      job.error = null;
      if (!effect.requestId) {
        const files = await jobFiles(job);
        const { request } = job;
        job.stage = 'idea';
        persist(job);
        const plan = await writeEffect({ photo: files.photo, request, idea: request.effect === 'custom' ? request.idea : EFFECTS[request.effect].idea });
        if (!plan.usable) {
          job.status = 'error';
          job.error = plan.problem || 'This photo doesn’t show a clear shop or product for an effect video.';
          return;
        }
        Object.assign(effect, { subject: plan.subject, prompt: plan.prompt, caption: plan.caption, hashtags: plan.hashtags });

        job.stage = 'still';
        persist(job);
        const still = await prepareStill(files.photo, request.shape, plan.extend);
        effect.still = saveFile(job.id, 'still.jpg', still);

        job.stage = 'filming';
        effect.startedAt = Date.now();
        effect.requestId = await startVideo({ image: still, prompt: plan.prompt, duration: request.duration, audio: request.sound, negative: NEGATIVE });
        persist(job);
        console.log(`[${job.id}] effect video: filming started`);
      } else {
        job.stage = 'filming';
        console.log(`[${job.id}] effect video: still filming, following it again`);
      }

      for (;;) {
        const result = await videoResult(effect.requestId);
        if (result.status === 'COMPLETED') {
          effect.url = saveFile(job.id, `effect-${Date.now()}.mp4`, result.video);
          break;
        }
        if (Date.now() - effect.startedAt > GIVE_UP_MS) throw new Error('Video took too long');
        await sleep(POLL_MS);
      }
      job.stage = 'done';
      job.status = 'done';
      console.log(`[${job.id}] effect video: done in ${Math.round((Date.now() - effect.startedAt) / 1000)}s`);
    } catch (err) {
      console.error(`[${job.id}] effect video failed:`, err.message);
      job.status = 'error';
      job.error = err.userMessage || 'The effect video could not be made. Please try again.';
    } finally {
      endWork(job);
    }
  })();
}
