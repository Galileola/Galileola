// Runs the real Claude code path (not mock mode) against a local fake API, to check the request we send
// and how replies and refusals are handled. No network, no cost.
process.env.DB_FILE = require('path').join(require('os').tmpdir(), 'adforge-ai-test-' + Date.now() + '.json');
process.env.ANTHROPIC_API_KEY = 'test-key';
delete process.env.ANTHROPIC_MODEL;
delete process.env.ANTHROPIC_EFFORT;
const http = require('http');
const assert = require('assert');

let last = null, next = null;
const message = (text, stop = 'end_turn') => ({
  id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5',
  content: text == null ? [] : [{ type: 'text', text }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
});

const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    last = { url: req.url, headers: req.headers, body: JSON.parse(body) };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(next));
  });
});

srv.listen(0, '127.0.0.1', async () => {
  process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:' + srv.address().port;
  const ai = require('../lib/ai');
  const product = { name: 'Wool socks', description: 'Warm wool socks', audience: 'hikers', tone: 'friendly' };
  const market = { name: 'Finland', language: 'Finnish', currency: 'EUR' };
  try {
    assert.strictEqual(ai.MOCK, false);

    // link guard: public addresses pass, private ones (also when written as IPv4-mapped IPv6) do not
    for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8']) assert(!ai.isPrivate(ip), ip + ' should be allowed');
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', 'not-an-ip']) assert(ai.isPrivate(ip), ip + ' should be blocked');

    const variants = [1, 2, 3, 4].map((n) => ({ headline: 'H' + n, text: 'T' + n, cta: 'Osta nyt' }));
    next = message(JSON.stringify({ variants }));
    const copy = await ai.generateCopy(product, market);
    assert.strictEqual(copy.variants.length, 3, 'keeps at most 3 variants');
    assert(last.url.startsWith('/v1/messages'), last.url);
    assert.strictEqual(last.body.model, 'claude-sonnet-5-5');
    assert.strictEqual(last.body.output_config.format.type, 'json_schema');
    assert(last.body.output_config.format.schema.properties.variants, 'copy schema sent');
    assert(!('effort' in last.body.output_config), 'effort left to the model default');
    assert.strictEqual(last.body.fallbacks, 'default');
    assert(String(last.headers['anthropic-beta']).includes('server-side-fallback-2026-07-01'));
    assert(/Finnish/.test(last.body.messages[0].content), 'brief asks for the market language');

    next = message(JSON.stringify({ script: 'Hei!' }));
    assert.strictEqual((await ai.generateVideoScript(product, market)).script, 'Hei!');

    const page = { hero: 'Socks', sub: 'Warm', benefits: ['a', 'b', 'c'], faq: [{ q: 'q?', a: 'a.' }], cta: 'Buy' };
    next = message(JSON.stringify(page));
    assert.deepStrictEqual(await ai.generatePageContent(product, market), page);

    next = message(null, 'refusal');
    await assert.rejects(ai.generateCopy(product, market), (e) => e.status === 400 && /declined/.test(e.message));

    next = message('{"variants": [', 'max_tokens');
    await assert.rejects(ai.generateCopy(product, market), /cut off/);

    console.log('AI STUB OK');
    srv.close(); process.exit(0);
  } catch (e) { console.error('AI STUB FAIL:', e.message); srv.close(); process.exit(1); }
});
