// Meta Marketing API wrapper. Runs in MOCK mode unless META_ACCESS_TOKEN, META_AD_ACCOUNT_ID and META_PAGE_ID are set.
// The real branch follows the documented campaign -> adset -> creative -> ad flow but needs a Meta app with
// ads_management permission (app review + business verification) before it will work with real accounts.
const crypto = require('crypto');

const VERSION = process.env.META_API_VERSION || 'v26.0';
const GRAPH = 'https://graph.facebook.com/' + VERSION;
const REAL = !!(process.env.META_ACCESS_TOKEN && process.env.META_AD_ACCOUNT_ID && process.env.META_PAGE_ID);
// Test mode: simulated hours of delivery per real hour (720 = one simulated day every 2 minutes), so the
// optimizer and the advice can be tried without waiting days.
const MOCK_SPEED = Math.max(1, +process.env.META_MOCK_SPEED || 720);

async function gcall(path, body) {
  const res = await fetch(GRAPH + path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...body, access_token: process.env.META_ACCESS_TOKEN }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json();
  if (!res.ok || j.error) throw new Error('Meta: ' + ((j.error && j.error.message) || res.status));
  return j;
}
async function gget(path, params) {
  const qs = new URLSearchParams({ ...params, access_token: process.env.META_ACCESS_TOKEN });
  const res = await fetch(GRAPH + path + '?' + qs, { signal: AbortSignal.timeout(30000) });
  const j = await res.json();
  if (!res.ok || j.error) throw new Error('Meta: ' + ((j.error && j.error.message) || res.status));
  return j;
}

// Creates campaign -> ad set -> one creative + ad per copy. The CAMPAIGN is created PAUSED, so nothing spends
// until the client turns it on in Ads Manager; ad set and ads are ACTIVE inside it so one switch starts everything.
async function launch({ name, dailyBudgetMinor, days, countries, link, creatives }) {
  if (!REAL) {
    return {
      mock: true, metaCampaignId: 'mock_' + Date.now(), adsetId: 'mockset_' + Date.now(), status: 'PAUSED',
      ads: creatives.map((c, i) => ({ id: 'mockad_' + crypto.randomBytes(5).toString('hex'), copyIndex: c.copyIndex, headline: c.headline, status: 'ACTIVE', rank: i })),
    };
  }
  const acc = 'act_' + process.env.META_AD_ACCOUNT_ID.replace(/^act_/, '');
  const campaign = await gcall(`/${acc}/campaigns`, { name, objective: 'OUTCOME_TRAFFIC', status: 'PAUSED', special_ad_categories: '[]' });
  const end = Math.floor(Date.now() / 1000) + days * 86400;
  const adset = await gcall(`/${acc}/adsets`, {
    name: name + ' set', campaign_id: campaign.id, daily_budget: String(dailyBudgetMinor), billing_event: 'IMPRESSIONS',
    optimization_goal: 'LINK_CLICKS', bid_strategy: 'LOWEST_COST_WITHOUT_CAP', end_time: String(end),
    targeting: JSON.stringify({ geo_locations: { countries } }), status: 'ACTIVE',
  });
  const ads = [];
  for (const [i, c] of creatives.entries()) {
    const creative = await gcall(`/${acc}/adcreatives`, {
      name: `${name} creative ${i + 1}`,
      object_story_spec: JSON.stringify({ page_id: process.env.META_PAGE_ID, link_data: { link, message: c.text, name: c.headline, call_to_action: { type: 'LEARN_MORE' }, picture: c.imageUrl } }),
    });
    const ad = await gcall(`/${acc}/ads`, { name: `${name} ad ${i + 1}`, adset_id: adset.id, creative: JSON.stringify({ creative_id: creative.id }), status: 'ACTIVE' });
    ads.push({ id: ad.id, copyIndex: c.copyIndex, headline: c.headline, status: 'ACTIVE' });
  }
  // Campaign left PAUSED on purpose: the client activates it after reviewing in Ads Manager.
  return { mock: false, metaCampaignId: campaign.id, adsetId: adset.id, status: 'PAUSED', ads };
}

const ctrOf = (clicks, impressions) => (impressions ? +((clicks / impressions) * 100).toFixed(2) : 0);

// Test mode numbers that follow the budget: each ad spends its share of the daily budget while running, at a
// simulated 2.50-4.40 per 1000 views, until the campaign's last day, so the total never exceeds daily x days.
// Click rates differ per ad (first picked copy best, later ones weaker, with a little noise).
function mockAd(launch, ad, now = Date.now()) {
  const seed = [...ad.id].reduce((a, ch) => a + ch.charCodeAt(0), 0);
  const until = Math.min(ad.pausedAt || now, now);
  const hours = Math.min(launch.days * 24, Math.max(1, ((until - launch.launchedAt) / 3600000) * MOCK_SPEED));
  const share = launch.dailyBudget / Math.max(1, (launch.ads || []).length);
  const spend = +((share * hours) / 24).toFixed(2);
  const impressions = Math.round((spend / (2.5 + (seed % 20) / 10)) * 1000);
  const rate = [0.016, 0.011, 0.006, 0.009, 0.013][(ad.rank || 0) % 5] + ((seed % 11) - 5) / 10000;
  const clicks = Math.round(impressions * rate);
  return { impressions, clicks, ctr: ctrOf(clicks, impressions), spend };
}

// Per-ad status and results: [{ id, headline, copyIndex, status, impressions, clicks, ctr, spend }]
async function adReport(launch) {
  const stored = launch.ads || [];
  if (!REAL || launch.mock) return stored.map((a) => ({ id: a.id, headline: a.headline, copyIndex: a.copyIndex, status: a.status, ...mockAd(launch, a) }));
  const [list, ins] = await Promise.all([
    gget(`/${launch.adsetId}/ads`, { fields: 'id,name,status,effective_status', limit: '50' }),
    gget(`/${launch.metaCampaignId}/insights`, { level: 'ad', fields: 'ad_id,impressions,clicks,spend', date_preset: 'maximum', limit: '50' }),
  ]);
  const byAd = Object.fromEntries((ins.data || []).map((d) => [d.ad_id, d]));
  return (list.data || []).map((a) => {
    const s = stored.find((x) => x.id === a.id) || {};
    const d = byAd[a.id] || {};
    const impressions = +d.impressions || 0, clicks = +d.clicks || 0;
    return { id: a.id, headline: s.headline || a.name, copyIndex: s.copyIndex, status: a.status, effectiveStatus: a.effective_status, impressions, clicks, ctr: ctrOf(clicks, impressions), spend: +d.spend || 0 };
  });
}

async function pauseAd(launch, adId) {
  if (!REAL || launch.mock) return;
  await gcall(`/${adId}`, { status: 'PAUSED' });
}

async function insights(campaign) {
  if (!REAL || campaign.mock) {
    if (campaign.ads && campaign.ads.length) {
      const rows = campaign.ads.map((a) => mockAd(campaign, a));
      const impressions = rows.reduce((s, r) => s + r.impressions, 0), clicks = rows.reduce((s, r) => s + r.clicks, 0);
      const spend = Math.min(campaign.totalBudget, +rows.reduce((s, r) => s + r.spend, 0).toFixed(2));
      return { impressions, clicks, ctr: ctrOf(clicks, impressions), spend, orders: Math.round(clicks * 0.03), mock: true };
    }
    // Campaigns launched before per-ad tracking existed.
    const hours = Math.max(1, (Date.now() - campaign.launchedAt) / 3600000);
    const seed = [...campaign.id].reduce((a, c) => a + c.charCodeAt(0), 0);
    const impressions = Math.round(hours * (180 + (seed % 90)));
    const clicks = Math.round(impressions * (0.012 + (seed % 7) / 1000));
    const spend = Math.min(campaign.totalBudget, +(clicks * 0.31).toFixed(2));
    return { impressions, clicks, ctr: ctrOf(clicks, impressions), spend, orders: Math.round(clicks * 0.03), mock: true };
  }
  const j = await gget(`/${campaign.metaCampaignId}/insights`, { fields: 'impressions,clicks,ctr,spend', date_preset: 'maximum' });
  const d = (j.data && j.data[0]) || {};
  // orders: null = unknown. Counting real sales needs the Meta pixel on the client's shop (not connected yet).
  return { impressions: +d.impressions || 0, clicks: +d.clicks || 0, ctr: +d.ctr || 0, spend: +d.spend || 0, orders: null, mock: false };
}

module.exports = { REAL, VERSION, launch, adReport, pauseAd, insights };
