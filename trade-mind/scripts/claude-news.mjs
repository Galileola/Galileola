// Optional: Claude reads new headlines and rates each one for the stock it is
// tagged with. This runs only in the daily data job, and only when the
// repository has an ANTHROPIC_API_KEY secret. The app itself never holds a key:
// it reads the ratings from the published news files.
import Anthropic from '@anthropic-ai/sdk';

export const MODEL = process.env.NEWS_MODEL || 'claude-opus-5-5';
const BATCH = 80;

// Models that take the server-side fallback (another model answers if this
// one declines a request).
const HAS_FALLBACK = /^claude-(opus-5(-5)?|fable-5-[12]|sonnet-5-5)$/;

const SYSTEM = `You rate stock-market news headlines for a personal trading app.
Each headline comes with the stock it was tagged with. Judge how the news is
likely to move THAT stock's price over the next few trading days:
 2 = clearly good for the stock (beat and raised guidance, major contract won, upgrade with a big move)
 1 = mildly good
 0 = neutral, unclear, not really about this company, an opinion piece or list, or old news
-1 = mildly bad
-2 = clearly bad (missed estimates, cut guidance, plunge, fraud, major lawsuit lost, downgrade to sell)
Rate from the headline alone and do not assume facts it does not state. Most
headlines are 0. Give "why" in at most 12 plain words, for example
"Cut its sales forecast on weak cloud demand". Rate every key you are given.`;

const SCHEMA = {
  type: 'object',
  properties: {
    ratings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          score: { type: 'integer', enum: [-2, -1, 0, 1, 2] },
          why: { type: 'string' },
        },
        required: ['key', 'score', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['ratings'],
  additionalProperties: false,
};

// entries: [{ key, symbol, name, title, pub }] -> Map(key -> { score, why })
export async function rateHeadlines(entries, { client = new Anthropic(), log = console.log } = {}) {
  const out = new Map();
  const usage = { input: 0, output: 0, requests: 0 };
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    // Short keys ("1", "2"…) keep the answer small; they map back to entries.
    const byKey = new Map(batch.map((e, j) => [String(j + 1), e]));
    const lines = batch.map((e, j) => JSON.stringify({ key: String(j + 1), stock: `${e.symbol}${e.name ? ` (${e.name})` : ''}`, headline: e.title, source: e.pub }));
    let res;
    try {
      res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
        messages: [{ role: 'user', content: `Rate these headlines:\n${lines.join('\n')}` }],
        ...(HAS_FALLBACK.test(MODEL) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
        log(`Claude: the API key was refused (${e.status}). Keeping the word scores.`);
        break;
      } else if (e instanceof Anthropic.RateLimitError) {
        log('Claude: rate limited. The rest waits for the next run.');
        break;
      } else if (e instanceof Anthropic.APIError) {
        log(`Claude: API error ${e.status ?? ''} ${e.message}`);
        continue;
      } else if (e instanceof Anthropic.APIConnectionError) {
        log(`Claude: could not connect (${e.message})`);
        continue;
      }
      throw e;
    }
    usage.requests++;
    usage.input += res.usage?.input_tokens || 0;
    usage.output += res.usage?.output_tokens || 0;
    if (res.stop_reason === 'refusal') { log('Claude: declined this batch.'); continue; }
    if (res.stop_reason === 'max_tokens') { log('Claude: answer was cut off; skipping this batch.'); continue; }
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    let data;
    try { data = JSON.parse(text); } catch (e) { log('Claude: answer was not valid JSON; skipping this batch.'); continue; }
    for (const r of (data && Array.isArray(data.ratings) ? data.ratings : [])) {
      const e = r && byKey.get(r.key);
      if (!e || out.has(e.key) || !Number.isInteger(r.score) || r.score < -2 || r.score > 2) continue;
      out.set(e.key, { score: r.score, why: typeof r.why === 'string' ? r.why.trim().slice(0, 120) : '' });
    }
  }
  log(`Claude (${MODEL}): rated ${out.size} of ${entries.length} headlines in ${usage.requests} requests, ${usage.input} input + ${usage.output} output tokens.`);
  return out;
}
