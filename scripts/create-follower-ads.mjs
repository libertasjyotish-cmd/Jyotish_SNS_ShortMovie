#!/usr/bin/env node
// Creates a Meta traffic campaign that shows the rendered ad reels of drafts/ads/<lang>.json
// only to the followers of that language's Facebook page (Facebook placements only).
//   GOOGLE_SHEETS_ID=… GOOGLE_SERVICE_ACCOUNT_JSON=… node scripts/create-follower-ads.mjs <lang> <dailyJPY> <days>
// The campaign is created PAUSED and switched ACTIVE only after every ad was created.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';

const [lang, dailyArg, daysArg] = process.argv.slice(2);
if (!lang || !dailyArg || !daysArg) throw new Error('usage: <lang> <dailyJPY> <days>');
const daily = Number(dailyArg);
const days = Number(daysArg);
const AD_ACCOUNT = 'act_1417570552255023';
const GRAPH = 'https://graph.facebook.com/v21.0';
const AD_BASE = 'https://storage.googleapis.com/jyotish-sns-renders/ads/final';
const SITE = 'https://www.libertas-jyotish.com';
const PRODUCT_PATH = {
  yearly: 'yearly', career: 'career', karkundali: 'palm-chart', lifetime: 'pdf-purchase',
  karma: 'karma', compat: 'compat', premium: 'mypage',
};

const scripts = JSON.parse(readFileSync(path.join(process.cwd(), 'drafts', 'ads', `${lang}.json`), 'utf8'));

const auth = new google.auth.GoogleAuth({
  credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON),
  scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
});
const sheets = google.sheets({ version: 'v4', auth });
const { data } = await sheets.spreadsheets.values.get({ spreadsheetId: process.env.GOOGLE_SHEETS_ID, range: 'Channels' });
const [header, ...rows] = data.values;
const row = rows.find((r) => r[0] === `${lang}-facebook`);
if (!row) throw new Error(`no ${lang}-facebook channel`);
const token = row[header.indexOf('fb_page_access_token')];
const pageId = row[header.indexOf('fb_page_id')];

async function graph(method, p, params = {}) {
  const body = new URLSearchParams({ access_token: token });
  for (const [k, v] of Object.entries(params)) body.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  const res = method === 'GET'
    ? await fetch(`${GRAPH}/${p}?${body}`)
    : await fetch(`${GRAPH}/${p}`, { method, body });
  const json = await res.json();
  if (json.error) throw new Error(`${method} ${p}: ${JSON.stringify(json.error)}`);
  return json;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The page token cannot upload to the ad account (advideos → unknown error), so the reels go up as
// unpublished page videos, which ads can use.
// Resume a half-finished run with RESUME_VIDEOS='{"<id>":"<video id>",…}' and RESUME_CAMPAIGN=<id>.
const videos = JSON.parse(process.env.RESUME_VIDEOS ?? '{}');
for (const s of scripts) {
  if (videos[s.id]) continue;
  const { id } = await graph('POST', `${pageId}/videos`, {
    file_url: `${AD_BASE}/${s.id}.mp4`, title: s.id, published: 'false',
  });
  videos[s.id] = id;
  console.log('video', s.id, id);
}
for (const s of scripts) {
  for (let i = 0; ; i++) {
    const v = await graph('GET', videos[s.id], { fields: 'status,picture' });
    if (v.status?.video_status === 'ready' && v.picture) { videos[s.id] = { id: videos[s.id], picture: v.picture }; break; }
    if (v.status?.video_status === 'error' || i > 40) throw new Error(`video ${s.id}: ${JSON.stringify(v.status)}`);
    await sleep(15000);
  }
}

const start = new Date(Date.now() + 5 * 60_000);
const end = new Date(start.getTime() + days * 86_400_000);
const campaign = process.env.RESUME_CAMPAIGN ? { id: process.env.RESUME_CAMPAIGN } : await graph('POST', `${AD_ACCOUNT}/campaigns`, {
  name: `鑑定書7本・フォロワー限定（${lang}）`,
  objective: 'OUTCOME_TRAFFIC',
  status: 'PAUSED',
  special_ad_categories: [],
  daily_budget: String(daily),
  bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
});
console.log('campaign', campaign.id);
// `connections` targeting is deprecated, so the audience is the page's followers plus everyone who
// engaged with the page in the last year.
const audience = process.env.RESUME_AUDIENCE ? { id: process.env.RESUME_AUDIENCE } : await graph('POST', `${AD_ACCOUNT}/customaudiences`, {
  name: `${lang}ページのフォロワー`,
  rule: {
    inclusions: {
      operator: 'or',
      rules: [{
        event_sources: [{ id: pageId, type: 'page' }],
        retention_seconds: 0,
        filter: { operator: 'and', filters: [{ field: 'event', operator: 'eq', value: 'page_liked' }] },
      }],
    },
  },
  prefill: '1',
});
console.log('audience', audience.id);
// Meta won't combine page_liked with other events in one audience, so the engagers are a second one.
const engaged = process.env.RESUME_ENGAGED ? { id: process.env.RESUME_ENGAGED } : await graph('POST', `${AD_ACCOUNT}/customaudiences`, {
  name: `${lang}ページに反応した人（365日）`,
  rule: {
    inclusions: {
      operator: 'or',
      rules: [{
        event_sources: [{ id: pageId, type: 'page' }],
        retention_seconds: 31536000,
        filter: { operator: 'and', filters: [{ field: 'event', operator: 'eq', value: 'page_engaged' }] },
      }],
    },
  },
  prefill: '1',
});
console.log('engaged', engaged.id);
// Worldwide includes the EU, which requires the DSA beneficiary/payor; reuse the existing ad sets' values.
const { data: past } = await graph('GET', `${AD_ACCOUNT}/adsets`, { fields: 'dsa_beneficiary,dsa_payor', limit: '50' });
const dsa = past.find((a) => a.dsa_beneficiary) ?? {};
console.log('dsa', dsa.dsa_beneficiary, dsa.dsa_payor);
const adset = await graph('POST', `${AD_ACCOUNT}/adsets`, {
  dsa_beneficiary: dsa.dsa_beneficiary ?? 'Libertas Jyotish',
  dsa_payor: dsa.dsa_payor ?? dsa.dsa_beneficiary ?? 'Libertas Jyotish',
  name: `${lang}ページのフォロワー・Facebookのみ`,
  campaign_id: campaign.id,
  status: 'ACTIVE',
  optimization_goal: 'LINK_CLICKS',
  billing_event: 'IMPRESSIONS',
  destination_type: 'WEBSITE',
  start_time: start.toISOString(),
  end_time: end.toISOString(),
  targeting: {
    geo_locations: { country_groups: ['worldwide'] },
    // Taiwan and Singapore need verified advertiser declarations (*_UNIVERSAL) that this account lacks.
    excluded_geo_locations: { countries: ['TW', 'SG'] },
    custom_audiences: [{ id: audience.id }, { id: engaged.id }],
    age_min: 18,
    publisher_platforms: ['facebook'],
    facebook_positions: ['feed', 'story', 'facebook_reels'],
    targeting_automation: { advantage_audience: 0 },
    // Otherwise Meta widens delivery beyond the audience.
    targeting_relaxation_types: { lookalike: 0, custom_audience: 0 },
  },
});
console.log('adset', adset.id);

for (const s of scripts) {
  const key = s.id.replace(/^ad-/, '').replace(/-d-[a-z]+$/, '');
  const product = PRODUCT_PATH[key];
  if (!product) throw new Error(`no product page for ${s.id}`);
  const utm = `utm_source=meta&utm_medium=paid&utm_campaign=${s.id}`;
  const link = `${SITE}/${lang}/${product}?${utm}${key === 'premium' ? '#premium' : ''}`;
  const creative = await graph('POST', `${AD_ACCOUNT}/adcreatives`, {
    name: s.id,
    object_story_spec: {
      page_id: pageId,
      video_data: {
        video_id: videos[s.id].id,
        image_url: videos[s.id].picture,
        message: `${s.hook}\n\n${s.body}\n\n${s.cta}`,
        title: s.label ?? s.title.replace(/^[^:]+:\s*/, ''),
        link_description: s.note,
        call_to_action: { type: 'LEARN_MORE', value: { link } },
      },
    },
  });
  const ad = await graph('POST', `${AD_ACCOUNT}/ads`, {
    name: s.id, adset_id: adset.id, creative: { creative_id: creative.id }, status: 'ACTIVE',
  });
  console.log('ad', s.id, ad.id, link);
}
await graph('POST', campaign.id, { status: 'ACTIVE' });
console.log('campaign ACTIVE', campaign.id, start.toISOString(), '→', end.toISOString());
