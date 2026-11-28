import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { STYLES, STYLE_IDS } from './styles.js';

// Claude is the art director: it studies the photo, writes the ad, briefs
// the image AI and checks every scene before it reaches the client.
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';

let client;
function claude() {
  client ??= new Anthropic();
  return client;
}

export function claudeConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

const LANGUAGES = { en: 'English', ru: 'Russian', et: 'Estonian' };

const Brief = z.object({
  usable: z.boolean().describe('false if the photo has no clear product to advertise'),
  problem: z.string().describe('if not usable: a short, friendly explanation for the user, in the ad language; otherwise empty'),
  product: z.object({
    name: z.string().describe('what the product is, e.g. "LUMEA vitamin C serum"'),
    look: z.string().describe('what it looks like: shape, material, colours, label, cap; precise enough to check a picture against it'),
    cutout: z.string().describe('instruction for the cut-out tool naming only the product, e.g. "only the amber glass dropper bottle"'),
  }),
  style: z.enum(STYLE_IDS),
  copy: z.object({
    headline: z.string(),
    subline: z.string(),
    cta: z.string(),
    badge: z.string().describe('short offer sticker such as "-30%" or "NEW", or empty when the brief gives no concrete offer'),
  }),
  palette: z.object({
    primary: z.string().describe('#rrggbb'),
    accent: z.string().describe('#rrggbb, used for the button and the badge'),
  }),
  scene: z.object({
    setting: z.string().describe('English. Surface the product stands on, background, at most three props; photorealistic and true to the product size'),
    lighting: z.string().describe('English. Light direction, quality and colour, camera feel'),
  }),
  video: z.object({
    motion: z.string().describe('English. 5-second camera move and atmosphere; the product itself stays still and unchanged'),
  }),
});

const Review = z.object({
  score: z.number().describe('1-10: how ready this is for a paid ad'),
  product_matches: z.boolean().describe('the product looks like the one in the reference photo: shape, colours, label text'),
  single_product: z.boolean().describe('exactly one product in the scene: no copies or extra products'),
  issues: z.array(z.string()),
  fix: z.string().describe('English instructions for the image AI to fix the issues on a second try; empty if none'),
});

const BRIEF_SYSTEM = `You are the senior art director of a top advertising agency. A client has sent a phone photo of their product. You plan a professional ad campaign image around it.

Your brief goes to three places:
1. Copy that is typeset on the banner by a designer.
2. A scene description for an image AI that keeps the client's real product and replaces everything around it with a photorealistic studio or lifestyle setting.
3. A short camera move for a 5-second video made from that scene.

Copy rules:
- Write the copy in the requested language with perfect grammar, spelling and diacritics.
- Headline: 2-5 words, at most 32 characters, specific to this product, no clichés like "the best".
- Subline: one short line, at most 60 characters, a concrete benefit or detail.
- Button text: 1-3 words, at most 18 characters.
- Badge: only when the client gave a concrete offer (discount, "new", free delivery). Keep it to at most 10 characters. Otherwise leave it empty.
- Only claim what the photo shows or the client said. Never invent prices, discounts, awards, ingredients or medical effects.

Scene rules:
- Real-world scale: a small bottle stands on a vanity or pedestal, a sofa sits in a living room.
- One surface, a background, at most three props that fit the product's world. No people, no other products, nothing with text or logos.
- Match the chosen style's mood. Choose colours that make the product stand out.
- Write the scene and lighting in English.

If the photo has no clear product (for example a blank image, a selfie or a landscape), set usable to false and explain why in one friendly sentence in the requested language.`;

const STYLE_LINES = Object.entries(STYLES).map(([id, s]) => `- ${id}: ${s.mood}`).join('\n');

function mimeOf(buffer) {
  if (buffer[0] === 0x89 && buffer[1] === 0x50) return 'image/png';
  if (buffer[0] === 0x52 && buffer[1] === 0x49) return 'image/webp';
  return 'image/jpeg';
}

function imageBlock(buffer) {
  return { type: 'image', source: { type: 'base64', media_type: mimeOf(buffer), data: buffer.toString('base64') } };
}

// Brand kit lines shared by every writing task.
function brandLines(request) {
  return [
    `Brand: ${request.brand || '(not given)'}.`,
    request.about ? `About the business: ${request.about}` : '',
    request.tone ? `Brand voice: ${request.tone}` : '',
    request.website ? `Website: ${request.website}` : '',
  ].filter(Boolean);
}

async function ask({ system, content, schema, effort }) {
  const response = await claude().beta.messages.parse({
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { format: zodOutputFormat(schema), effort },
    system,
    messages: [{ role: 'user', content }],
  });
  if (response.stop_reason === 'refusal') {
    const err = new Error('The art director declined this request.');
    err.userMessage = 'This product or request can’t be advertised with this tool.';
    throw err;
  }
  if (!response.parsed_output) throw new Error(`Art director returned no brief (stop reason: ${response.stop_reason})`);
  return response.parsed_output;
}

/** Studies the photo and writes the whole campaign brief. */
export async function writeBrief({ photo, mime, request }) {
  const lines = [
    `Ad language: ${LANGUAGES[request.language]}.`,
    ...brandLines(request),
    request.primary || request.accent ? `Brand colours: ${[request.primary, request.accent].filter(Boolean).join(' and ')}. Use them for the palette and let the scene work with them.` : '',
    `Offer: ${request.offer || '(none)'}.`,
    `Details from the client: ${request.details || '(none)'}.`,
    request.style === 'auto'
      ? `Style: choose the one that suits the product and brand best:\n${STYLE_LINES}`
      : `Style: ${request.style} (${STYLES[request.style].mood}). Use this style.`,
  ];
  const brief = await ask({
    system: BRIEF_SYSTEM,
    content: [imageBlock(photo), { type: 'text', text: lines.filter(Boolean).join('\n') }],
    schema: Brief,
    effort: 'medium',
  });
  if (request.style !== 'auto') brief.style = request.style;
  return brief;
}

/** Checks one finished scene (before text) against the original photo. */
export async function reviewScene({ photo, mime, scene, brief, textArea }) {
  const result = await ask({
    system: 'You are the creative director who approves ad images before they go to a paying client. Be strict but fair.',
    content: [
      { type: 'text', text: 'Reference: the client’s original product photo.' },
      imageBlock(photo),
      { type: 'text', text: 'Candidate ad scene (text is added later).' },
      imageBlock(scene),
      {
        type: 'text',
        text: `The product: ${brief.product.name}. ${brief.product.look}
The planned scene: ${brief.scene.setting}. ${brief.scene.lighting}
A headline will be placed over ${textArea}; that area should be calm and must not cover the product.
Check: Does the product match the reference (shape, colours, label text)? Is there exactly one product? Does it sit naturally in the scene (scale, perspective, contact shadow)? Any AI artefacts, garbled text or odd objects? Would a premium brand run this?`,
      },
    ],
    schema: Review,
    effort: 'low',
  });
  result.pass = result.score >= 7 && result.product_matches && result.single_product;
  return result;
}

const Slogans = z.object({
  slogans: z.array(z.object({
    text: z.string(),
    tone: z.enum(['premium', 'playful', 'bold', 'emotional', 'short']),
    why: z.string().describe('one short line in the ad language: why it works'),
  })),
});

const SLOGAN_SYSTEM = `You are an award-winning advertising copywriter. You write slogans that people remember: short, rhythmic, specific to the product and true.
Rules:
- Write in the requested language as a native copywriter would; use wordplay, rhyme or rhythm only where it sounds natural in that language. Never translate English idioms literally.
- At most 7 words each. No hashtags, no emojis, no quotation marks.
- Never invent facts, prices, awards or medical effects; only use what the photo shows or the client said.
- Avoid clichés such as "the best", "number one", "like never before", "quality you can trust".
- Give a spread of tones: premium, playful, bold, emotional and short (two or three words).`;

/** Writes slogan options for a product or brand. */
export async function writeSlogans({ photo, request, product, count = 10 }) {
  const content = [];
  if (photo) content.push(imageBlock(photo));
  content.push({
    type: 'text',
    text: [
      `Language: ${LANGUAGES[request.language] || 'English'}.`,
      ...brandLines(request),
      product ? `Product: ${product}` : '',
      request.offer ? `Offer: ${request.offer}` : '',
      request.details ? `Details: ${request.details}` : '',
      `Write ${count} slogans.`,
    ].filter(Boolean).join('\n'),
  });
  const result = await ask({ system: SLOGAN_SYSTEM, content, schema: Slogans, effort: 'medium' });
  return result.slogans.slice(0, count);
}

const Script = z.object({
  script: z.string().describe('the words the presenter says, in the ad language'),
  presenter: z.string().describe('English: what the AI presenter looks like and where they are, e.g. "a friendly woman in her thirties in a bright modern kitchen"'),
});

/** Writes what an AI presenter says about the product (about 12 seconds). */
export async function writeScript({ brief, request, presenter }) {
  return ask({
    system: `You write short spoken scripts for presenter-style video ads (the kind a real person records on their phone for Instagram or TikTok). Natural, warm and convincing, never pushy.
Rules:
- About 25 to 32 words, so it takes 10 to 13 seconds to say. Write in the requested language exactly as people speak it.
- Start with a hook in the first five words. Mention the product by name once. End with the call to action.
- Only say what is true: what the photo shows or the client said. Never invent prices, discounts, awards or health effects.
- Write words only: no stage directions, no emojis, no hashtags.`,
    content: [{
      type: 'text',
      text: [
        `Language: ${LANGUAGES[request.language]}.`,
        ...brandLines(request),
        `Product: ${brief.product.name}. ${brief.product.look}`,
        `Ad headline: ${brief.copy.headline}. ${brief.copy.subline}`,
        `Call to action: ${brief.copy.cta}.`,
        request.offer ? `Offer: ${request.offer}` : '',
        presenter ? `Presenter: ${presenter}` : 'Suggest a presenter who suits the product and brand.',
      ].filter(Boolean).join('\n'),
    }],
    schema: Script,
    effort: 'medium',
  });
}

const Caption = z.object({
  caption: z.string().describe('the post text in the ad language, 1 to 3 short sentences, may use one or two fitting emojis'),
  hashtags: z.array(z.string()).describe('3 to 6 relevant hashtags without the # sign'),
});

/** Writes the text that goes with a social media post. */
export async function writeCaption({ brief, request, platform }) {
  return ask({
    system: 'You write social media captions for brands. Short, natural, specific to the product, true. Match the brand voice. No invented facts.',
    content: [{
      type: 'text',
      text: [
        `Platform: ${platform}. Language: ${LANGUAGES[request.language]}.`,
        ...brandLines(request),
        `Product: ${brief.product.name}.`,
        `Ad: ${brief.copy.headline}. ${brief.copy.subline}. Button: ${brief.copy.cta}.`,
        request.offer ? `Offer: ${request.offer}` : '',
      ].filter(Boolean).join('\n'),
    }],
    schema: Caption,
    effort: 'low',
  });
}

// ---------- Effect videos: a real photo of a shop or product, a spectacular effect ----------

const EffectPlan = z.object({
  usable: z.boolean().describe('false if the photo shows no clear business, building or product, or mainly shows people'),
  problem: z.string().describe('if not usable: a short, friendly explanation in the requested language; otherwise empty'),
  subject: z.string().describe('English. What the photo shows, precisely: the building or product, its signage, colours and surroundings'),
  extend: z.string().describe('English, one or two sentences. If the photo must be made taller: what continues above and below it (sky, rooftops, pavement, table top), matching the photo'),
  prompt: z.string().describe('English prompt for the image-to-video model, 70 to 130 words: how the effect builds up and peaks over the given length, the camera movement, the light, and the sound effects'),
  caption: z.string().describe('post text in the requested language, 1 or 2 short sentences that fit the video, may use one fitting emoji'),
  hashtags: z.array(z.string()).describe('3 to 6 hashtags without the # sign'),
});

const EFFECT_SYSTEM = `You are the creative director of an advertising agency. You plan short, scroll-stopping AI effect videos for Reels and TikTok: an image-to-video model starts from a real photo of a client's business (shop, restaurant, building) or product and animates one spectacular effect.

Rules for the video prompt:
- The client's building, signage, logo and products stay exactly as in the photo: sharp, intact and recognisable from the first to the last frame. Say so in the prompt.
- Effects happen around, behind or above the subject and never harm it. Fire is a spectacular show behind or above the building, like stage pyrotechnics; the building itself is never burning, damaged, smoking or destroyed.
- No people in danger, no injuries, no emergency vehicles, no added crowds or faces.
- Photorealistic and cinematic, physically convincing. One clear idea that starts within the first second, builds up and peaks; the camera may slowly push in, rise or orbit a little.
- No text, letters or captions appear in the video.
- Sound: describe matching sound effects only (the roar of flames, whoosh, fizz, crackle, fireworks, wind, thunder). No speech, no singing.
- Fit the action to the requested length.

The caption is in the requested language, true to the photo and the client: no invented prices, offers or claims.`;

/** Plans an effect video from the photo: the video prompt, how to extend the photo, and a caption. */
export async function writeEffect({ photo, request, idea }) {
  const lines = [
    `Effect: ${idea}`,
    request.idea && request.effect !== 'custom' ? `Extra wishes from the agency: ${request.idea}` : '',
    `Length: ${request.duration} seconds. Shape: ${request.shape === 'square' ? 'square 1:1' : 'vertical 9:16 Reel'}.`,
    `Language for the caption and any problem message: ${LANGUAGES[request.language]}.`,
    ...brandLines(request),
    request.product ? `What the client sells: ${request.product}` : '',
  ];
  return ask({
    system: EFFECT_SYSTEM,
    content: [imageBlock(photo), { type: 'text', text: lines.filter(Boolean).join('\n') }],
    schema: EffectPlan,
    effort: 'medium',
  });
}
