// Meta Marketing API wrapper. Runs in MOCK mode unless META_ACCESS_TOKEN, META_AD_ACCOUNT_ID and META_PAGE_ID are set.
// The real branch follows the documented campaign -> adset -> creative -> ad flow but needs a Meta app with
// ads_management permission (app review + business verification) before it will work with real accounts.
const GRAPH = 'https://graph.facebook.com/v21.0';
const REAL = !!(process.env.META_ACCESS_TOKEN && process.env.META_AD_ACCOUNT_ID && process.env.META_PAGE_ID);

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

async function launch({ name, dailyBudgetMinor, days, countries, link, creatives }) {
  if (!REAL) {
    return { mock: true, metaCampaignId: 'mock_' + Date.now(), status: 'ACTIVE' };
  }
  const acc = 'act_' + process.env.META_AD_ACCOUNT_ID.replace(/^act_/, '');
  const campaign = await gcall(`/${acc}/campaigns`, { name, objective: 'OUTCOME_TRAFFIC', status: 'PAUSED', special_ad_categories: '[]' });
  const end = Math.floor(Date.now() / 1000) + days * 86400;
  const adset = await gcall(`/${acc}/adsets`, {
    name: name + ' set', campaign_id: campaign.id, daily_budget: String(dailyBudgetMinor), billing_event: 'IMPRESSIONS',
    optimization_goal: 'LINK_CLICKS', bid_strategy: 'LOWEST_COST_WITHOUT_CAP', end_time: String(end),
    targeting: JSON.stringify({ geo_locations: { countries } }), status: 'PAUSED',
  });
  for (const [i, c] of creatives.entries()) {
    const creative = await gcall(`/${acc}/adcreatives`, {
      name: `${name} creative ${i + 1}`,
      object_story_spec: JSON.stringify({ page_id: process.env.META_PAGE_ID, link_data: { link, message: c.text, name: c.headline, call_to_action: { type: 'LEARN_MORE' }, picture: c.imageUrl } }),
    });
    await gcall(`/${acc}/ads`, { name: `${name} ad ${i + 1}`, adset_id: adset.id, creative: JSON.stringify({ creative_id: creative.id }), status: 'PAUSED' });
  }
  // Left PAUSED on purpose: user activates after reviewing in Ads Manager.
  return { mock: false, metaCampaignId: campaign.id, status: 'PAUSED' };
}

async function insights(campaign) {
  if (!REAL || campaign.mock) {
    const hours = Math.max(1, (Date.now() - campaign.launchedAt) / 3600000);
    const seed = [...campaign.id].reduce((a, c) => a + c.charCodeAt(0), 0);
    const impressions = Math.round(hours * (180 + (seed % 90)));
    const clicks = Math.round(impressions * (0.012 + (seed % 7) / 1000));
    const spend = Math.min(campaign.totalBudget, +(clicks * 0.31).toFixed(2));
    return { impressions, clicks, ctr: +((clicks / impressions) * 100).toFixed(2), spend, orders: Math.round(clicks * 0.03), mock: true };
  }
  const url = `${GRAPH}/${campaign.metaCampaignId}/insights?fields=impressions,clicks,ctr,spend&access_token=${encodeURIComponent(process.env.META_ACCESS_TOKEN)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const j = await res.json();
  if (!res.ok || j.error) throw new Error('Meta: ' + ((j.error && j.error.message) || res.status));
  const d = (j.data && j.data[0]) || {};
  return { impressions: +d.impressions || 0, clicks: +d.clicks || 0, ctr: +d.ctr || 0, spend: +d.spend || 0, orders: 0, mock: false };
}

module.exports = { REAL, launch, insights };
