// A small, fast headline reader that runs on the phone and in the browser.
// It looks for words and phrases that usually move a stock (beats, cuts
// guidance, downgrade...) and gives the headline a score from -2 (bad for the
// stock) to +2 (good). It is crude next to a language model, so the app says
// which reader scored each headline.

const rules = [
  // Strongly good.
  [2, /\b(beats?|beat|tops?|topped|crush(es|ed)?|smash(es|ed)?) (\w+ )?(estimates|expectations|forecasts?|views?|consensus)/],
  [2, /\b(raises?|raised|lifts?|lifted|hikes?|hiked|boosts?|boosted|ups) (its |full-year |annual |fy |\w+ )?(guidance|outlook|forecast)/],
  [2, /\brecord (revenue|sales|profit|earnings|quarter|results)/],
  [2, /\bupgraded?s? (\w+ )?(to )?(buy|outperform|overweight|strong buy)/],
  [2, /\b(soars?|soared|soaring|skyrockets?|skyrocketed|rockets?|rocketed|surges?|surged|surging|zooms?|spikes?|spiked)\b/],
  [2, /\b(fda|regulatory) (approval|approves|clears)|\bwins? (fda )?approval/],
  [2, /\b(share )?(buyback|repurchase)|\b(raises|hikes|boosts) (its )?dividend/],
  [2, /\b(all-time|record) high/],
  // Good.
  [1, /\b(jumps?|jumped|rall(y|ies|ied)|climbs?|climbed|gains?|gained|rises?|rose|advances?|pops|popped|higher|rebounds?|rebounded)\b/],
  [1, /\b(upgrades?|upgraded|bullish|outperform|overweight|buy rating|top pick|strong buy)\b/],
  [1, /\b(raises?|raised|lifts?|boosts?|hikes?|ups) (\w+ )?price target|price target (raised|hiked|lifted|boosted)/],
  [1, /\b(beats?|beat|tops?)\b/],
  [1, /\bstrong (demand|growth|results|quarter|sales|earnings)|\b(partnership|partners with|teams up|signs? (a )?deal|lands? (a )?(deal|contract)|wins? (a )?(deal|contract|order))/],
  [1, /\b(expands?|launch(es|ed)?|unveils?|debuts?|optimis\w*|tailwinds?|momentum|in talks to acquire)\b/],
  // Bad.
  [-1, /\b(falls?|fell|drops?|dropped|declines?|declined|slips?|slipped|dips?|dipped|lower|slides?|slid|retreats?|eases?|weighs on|sell-?offs?|sells? off|sold off|nears? (its )?lows?|hits? (a )?(new )?lows?)\b/],
  [-1, /\b(downgrades?|bearish|underperform|underweight|sell rating|overvalued|bubble|short sellers?|short report)\b/],
  [-1, /\b(cuts?|lowers?|lowered|trims?|trimmed|slashes) (\w+ )?price target|price target (cut|lowered|trimmed|slashed)/],
  [-1, /\b(concerns?|worr(y|ies|ied)|fears?|risks?|pressure|weak(er|ness)?|slow(s|ing|down|er)|delays?|delayed|headwinds?|uncertain\w*)\b/],
  [-1, /\b(lawsuit|sues?|sued|probe|investigat\w+|scrutiny|antitrust|subpoena|fined?|penalty|recall(s|ed)?|outage|breach|hack(ed)?)\b/],
  [-1, /\b(layoffs?|job cuts|cuts? jobs|tariffs?|export (curbs|controls|ban|restrictions)|sanctions?|ban(s|ned)?)\b/],
  // Strongly bad.
  [-2, /\b(miss(es|ed)?|falls? short of|fell short of|trails?|trailed|lags?) (\w+ )?(estimates|expectations|forecasts?|views?|consensus)/],
  [-2, /\b(cuts?|lowers?|lowered|slashes|slashed|trims?|trimmed|withdraws?|pulls?|suspends?) (its |full-year |annual |fy |\w+ )?(guidance|outlook|forecast|dividend)/],
  [-2, /\b(warns?|warned|profit warning|disappoint\w*)\b/],
  [-2, /\b(plunges?|plunged|plummets?|plummeted|tumbles?|tumbled|sinks?|sank|crash(es|ed)?|slumps?|slumped|tanks?|tanked|craters?|cratered|nosedives?|dives?|dived|dove|routs?|collapses?|collapsed)\b/],
  [-2, /\bdowngraded?s? (\w+ )?(to )?(sell|underperform|underweight|neutral|hold|market perform|equal weight)/],
  [-2, /\b(bankrupt\w*|chapter 11|default(s|ed)?|fraud|accounting (issues|irregularities)|restate\w*|delist\w*|halts?|halted|sec (charges|sues|probe))\b/],
  [-2, /\b(record low|52-week low|multi-year low|lowest (level|close) since)/],
];

// "to $185 from $220": a price-target change we can read from the numbers.
const targetMove = /price target[^$\d]*(?:to )?\$?([\d,.]+)[^$\d]+from \$?([\d,.]+)/;

const OPINION = /^(is|are|should|could|can|will|would|why|what|how|here's|heres|here is|3|4|5|\d+ (stocks?|reasons?|things?))\b|\?$|\bstocks? to (buy|watch|own|avoid)\b|\b(best|top) \w+ stocks?\b|\bbuy the dip\b|\bmillionaire\b|\bshould you\b/;

const clamp = (v) => Math.max(-2, Math.min(2, v));

// Words that tie a headline to this company: its ticker and the first word of
// its name ("NVIDIA Corporation" -> "nvidia").
export const aliasesOf = (symbol, name) => {
  const out = new Set();
  const base = String(symbol || '').split('.')[0].toLowerCase();
  if (base.length >= 2) out.add(base);
  const first = String(name || '').toLowerCase().replace(/[^a-z0-9& ]/g, ' ').trim().split(/\s+/)[0];
  if (first && first.length >= 3 && !['the', 'ishares', 'vaneck', 'global', 'spdr', 'invesco', 'select'].includes(first)) out.add(first);
  return [...out];
};

const mentions = (text, aliases) => aliases.some((a) => new RegExp(`(^|[^a-z0-9])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(text));

// Score one headline for one stock.
// tickers: how many tickers the news site tagged on the story (many = market news).
export const scoreHeadline = (title, { symbol, name, tickers = 1 } = {}) => {
  const text = String(title || '').toLowerCase().replace(/[’']/g, "'").trim();
  const aliases = aliasesOf(symbol, name);
  const aboutIt = aliases.length ? mentions(text, aliases) : true;
  // A round-up headline ("Futures rise, oil dives, Nvidia nears lows"): read
  // only the parts that name this company.
  let focus = text;
  const parts = [];
  for (const p of text.split(/[,;]|\s[-–—|]\s/).map((x) => x.trim()).filter(Boolean)) {
    // "..., but guidance disappoints" still belongs to the part before it.
    if (parts.length && /^(but|however|yet|though|although|while|as|after|and|on|with)\b/.test(p)) parts[parts.length - 1] += `, ${p}`;
    else parts.push(p);
  }
  if (aboutIt && parts.length > 1) {
    const own = parts.filter((p) => mentions(p, aliases));
    if (own.length && own.length < parts.length) focus = own.join(', ');
  }
  // The main clause decides: "X falls despite beat" is about the fall;
  // "Sales beat, but outlook disappoints" is about the outlook.
  let clause = focus.split(/\bdespite\b|\beven as\b|\bin spite of\b/)[0];
  const but = clause.split(/\bbut\b|\bhowever\b|\byet\b/);
  if (but.length > 1 && but[but.length - 1].trim().length > 8) clause = but[but.length - 1];

  let score = 0;
  const hits = [];
  const target = clause.match(targetMove);
  if (target) {
    const to = parseFloat(target[1].replace(/,/g, ''));
    const from = parseFloat(target[2].replace(/,/g, ''));
    if (to > 0 && from > 0 && to !== from) { score += to > from ? 1 : -1; hits.push(to > from ? 'target raised' : 'target cut'); }
  }
  // Strong rules first; a weaker rule of the same sign adds nothing more.
  const seen = { pos: 0, neg: 0 };
  for (const [w, re] of rules) {
    if (target && /price target/.test(re.source)) continue;
    const m = clause.match(re);
    if (!m) continue;
    const side = w > 0 ? 'pos' : 'neg';
    if (Math.abs(w) <= seen[side]) continue;
    score += w - (w > 0 ? seen.pos : -seen.neg);
    seen[side] = Math.abs(w);
    hits.push(m[0].trim());
  }
  score = clamp(Math.round(score));

  let rel = aboutIt ? 1 : tickers > 3 ? 0.3 : 0.6;
  if (OPINION.test(text)) rel *= 0.35;
  return { score, why: hits.slice(0, 2).join(', '), rel: Math.round(rel * 100) / 100 };
};
