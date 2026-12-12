// Human names for the AI's experts and inputs, in the current language.
import { fill } from './format';

const SHORT = {
  cross: (p) => `${p[0]}/${p[1]}`,
  above: (p) => `${p[0]}`,
  momentum: (p) => `${p[0]}`,
  breakout: (p) => `${p[0]}/${p[1]}`,
  rsi: (p) => `RSI ${p[0]}`,
};

export const expertName = (t, e) => {
  const [title] = t.experts[e.kind] || [e.kind];
  const short = SHORT[e.kind] ? SHORT[e.kind](e.params) : '';
  return short ? `${title} · ${short}` : title;
};

export const expertText = (t, e) => {
  const [, text] = t.experts[e.kind] || ['', ''];
  return fill(text, Object.fromEntries(e.params.map((v, i) => [i, v])));
};

// Message for a stock that couldn't be analysed.
export const errorText = (t, symbol, res) => {
  if (!res) return t.loadFailed;
  if (res.code === 'short') return fill(t.tooShort, { s: symbol, have: res.have, need: res.need });
  if (res.code === 'not-found') return fill(t.notFound, { s: symbol });
  if (res.code === 'web-missing') return fill(t.webMissing, { s: symbol }).replace(/[:：]\s*$/, '.');
  return t.loadFailed;
};

// Message for a Trading 212 error ({ code, message, scope, retryAt }).
export const brokerErrorText = (t, e) => {
  const E = t.broker.errors;
  if (!e) return '';
  const text = E[e.code] || E.unknown;
  const n = e.retryAt ? Math.max(1, Math.ceil((e.retryAt - Date.now()) / 1000)) : 5;
  return fill(text, { scope: e.scope || '', n, msg: e.message || e.code || '' });
};
