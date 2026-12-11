// Number and date formatting without relying on the phone's Intl support.
const CUR = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', SEK: 'kr ', NOK: 'kr ', DKK: 'kr ' };

const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export const num = (x, digits = 2) => {
  if (!Number.isFinite(x)) return '—';
  const [i, f] = Math.abs(x).toFixed(digits).split('.');
  return (x < 0 ? '−' : '') + group(i) + (f ? '.' + f : '');
};

export const money = (x, cur = 'USD', digits) => {
  if (!Number.isFinite(x)) return '—';
  const d = digits ?? (Math.abs(x) >= 1000 ? 0 : 2);
  const sym = CUR[cur];
  return sym ? (x < 0 ? '−' : '') + sym + num(Math.abs(x), d) : `${num(x, d)} ${cur || ''}`.trim();
};

export const pct = (x, digits = 1, signed = false) => {
  if (!Number.isFinite(x)) return '—';
  const v = x * 100;
  const sign = signed && v > 0 ? '+' : '';
  return sign + num(v, digits) + '%';
};

export const times = (x) => (Number.isFinite(x) ? '×' + num(x, x >= 10 ? 0 : 1) : '—');

export const day = (d, months) => {
  if (!Number.isFinite(d)) return '—';
  const dt = new Date(d * 86400000);
  return `${dt.getUTCDate()} ${months[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
};

export const year = (d) => (Number.isFinite(d) ? new Date(d * 86400000).getUTCFullYear() : '—');

export const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));

// "3 h ago" style age of a unix time (seconds); t.ago holds the words.
export const ago = (sec, t, now = Date.now()) => {
  const m = Math.max(0, Math.round((now / 1000 - sec) / 60));
  if (m < 60) return fill(t.ago.min, { n: Math.max(1, m) });
  const h = Math.round(m / 60);
  if (h < 48) return fill(t.ago.h, { n: h });
  return fill(t.ago.d, { n: Math.round(h / 24) });
};
