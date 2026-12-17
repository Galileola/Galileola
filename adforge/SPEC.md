# AdForge: SPEC

Original app with the same function set as an AI ad-marketing platform (Zeely-style). No Zeely code, text, logos or assets are used.

## 1. Purpose and target user
Small business owners and creators. Input: a product link or short description. Output: ad images, ad copy, video ad scripts/jobs, a sales page, a launched Meta (Facebook/Instagram) campaign, and performance analytics. Per-client market, language and currency are configurable, never hard-coded.

## 2. Screens
1. Auth (register / login)
2. Onboarding: business name, goal, market (country, language, currency)
3. Create: product URL or description, tone, audience -> generate
4. Creatives: image ads (3 sizes: feed 1:1, story 9:16, post 4:5), copy variants (headline, text, CTA), video ad (script + avatar + voice job)
5. Sales page: generated page, editable fields, preview, download HTML
6. Launch: pick creatives, budget, days, country targeting -> Meta launch
7. Analytics: impressions, clicks, CTR, spend, orders per campaign; per-ad results and the auto-optimizer
8. Billing: credits balance, packs, subscription plans, ledger

## 3. Components
- Market selector (reads config/markets.json, per-tenant override)
- Credit meter (header), cost label on every generate button
- Creative card (image, copy, select checkbox, regenerate)
- Job status chip (queued / running / done / failed) for video
- Sales page preview iframe + field editor
- Campaign table with status and metrics
- Per-ad table, optimizer suggestion, "Pause the weakest ad" button, auto-optimize switch, change log

## 4. Design tokens
Colors: bg #0f1220, surface #181c30, text #eef0f8, muted #9aa1c0, accent #6c7bff, accent2 #2ee6a6, danger #ff5d73. Radius 14px. Font: system-ui stack. Spacing scale 4/8/12/16/24.

## 5. Data flow
- Backend: Node 22 + Express. Storage: MySQL/MariaDB in production (`lib/store.js`), a JSON file locally and in tests.
- Providers behind interfaces in lib/: text (Anthropic API), image (pluggable HTTP provider), video (pluggable), Meta Marketing API, Stripe. Each runs in MOCK mode when its key is missing, so the whole flow works with no keys.
- Credits ledger: every generation debits credits first, refunds on failure.
- Auth: scrypt password hash, bearer token.

## 6. Credit costs (configurable)
copy 1, image set 3, video 20, sales page 5, launch 0.

## 7. Acceptance checklist
- [ ] Register and login; wrong password rejected
- [ ] Market list served from config; client can set market/language/currency
- [ ] Generate copy in the client's language setting
- [ ] Generate 3 image sizes
- [ ] Create video job and see it finish
- [ ] Generate sales page HTML and edit fields
- [ ] Launch campaign (mock or real Meta) with budget validation
- [ ] Analytics endpoint returns metrics per campaign
- [ ] One ad per picked copy; per-ad results; optimizer waits for data, pauses only a clear loser, keeps one ad running, never activates or raises budget
- [ ] Auto-optimize can be switched on per campaign and runs on a schedule
- [ ] Credits debit, refuse at zero balance, refund on failure
- [ ] Buying a pack adds credits (mock checkout)
- [ ] Installable PWA (manifest + service worker)
- [ ] Beginner help: step guide, field tips, tap-to-explain words, "What to do now" advice, results over time; comparisons only with the client's own ads and campaigns (no industry averages)
- [ ] App UI in English, Estonian, Russian, Finnish; chosen per user, saved on the account, separate from the ad language; server errors and optimizer messages translated
- [ ] Works at 375px width

## 8. Out of scope (first version)
Real Meta app review and business verification (you must do these), real ad-budget payment routing, TikTok/Google ads, native app-store builds (wrap PWA with Capacitor later), team seats.
