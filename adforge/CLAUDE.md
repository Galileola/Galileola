# AdForge: project context for Claude Code

Original AI ad platform with the same function set as Zeely AI (product link -> ad copy, image ads, video ad, sales page, Meta launch, analytics, credits). Owner: solopreneur targeting Baltic/Finnish clients first; market, language and currency must stay configurable per client (never hard-code a market).

## Commands
- `npm install`, `npm start` (http://localhost:3000), `npm test` (dictionary completeness, optimizer and advice unit tests, storage guarantees, Claude request test against a local fake API, backend smoke test; must stay green)
- `npm run test:mysql`: storage and smoke tests against MySQL/MariaDB (`TEST_DATABASE_URL`, database name must end in `_test`; it is emptied)
- No keys needed: missing keys = mock mode (banner in the UI shows which parts)

## Layout
- `server.js`: Express API, auth (scrypt + bearer tokens), routes
- `lib/ai.js`: text (Claude via `@anthropic-ai/sdk`, structured JSON output, refusal handling, server-side fallback), image and video providers (HTTP adapters), sales page renderer, SSRF-guarded URL fetch (address checked at connect time, redirects re-checked)
- `lib/meta.js`: Meta Marketing API (campaign PAUSED -> adset -> one creative + ad per copy), per-ad report, pause ad, insights; test-mode simulation (`META_MOCK_SPEED`)
- `lib/optimizer.js`: `decide(ads, rules)`, pure function choosing at most one ad to pause
- `lib/coach.js`: `advise(...)`, pure function giving beginner advice ("What to do now") as `advice.<code>` items; `GET /api/campaigns/:id/report` serves it with totals, per-ad results and the optimizer; `GET /api/results` lists the client's campaigns over time
- `lib/credits.js`: credit ledger, `charged()` debits first and refunds on failure, Stripe signature check
- `lib/store.js`: storage with one async API: MySQL/MariaDB when `DATABASE_URL` or `DB_NAME`/`DB_USER`/`DB_PASSWORD` are set (production, Hostinger), else in memory saved to `data/store.json` (local, tests). Tables `af_*` are created on start
- `public/privacy.html`, `public/terms.html`: DRAFT legal pages with [PLACEHOLDERS]; must be filled in and checked by a lawyer
- `config/markets.json`: markets, credit costs, packs (prices per currency), plans, optimizer rules
- `public/`: PWA (vanilla JS, `h()` DOM helper, textContent only, no innerHTML)
- `public/i18n.js`: UI dictionary (en, et, ru, fi), used through `t(key, vars)` in `app.js`; plural values are objects keyed by `Intl.PluralRules` categories
- `SPEC.md`: spec and acceptance checklist; `README.md`: setup

## Live test deployment
https://adforge.sekdigital.eu on Hostinger (see README "Live test version"): archive upload + Node.js build, MySQL, env
vars in hPanel (full-replace set incl. `CRON_KEY`). The app is started on demand and stopped after 5 idle minutes, and
two copies can run at once: never rely on in-process state or timers; scheduled work goes through `POST /internal/cron`
(header `x-cron-key`), called by a host cron job every 6 hours. Logs: write with `lib/log.js` (JSON lines), the only
format Hostinger's runtime log viewer shows.

## Rules
- Every paid AI action goes through `charged(store, userId, ...)`.
- All data goes through `store` (never keep app state in memory: there can be several processes and every deploy starts fresh). Change a campaign only with `store.campaigns.update(id, fn)`: fn runs on a fresh copy under a row lock, so keep it quick and synchronous (do AI/network calls before it). Credits only via `store.debit`/`store.credit` (atomic; `ref` makes a payment count once).
- Launching sets `launching` first so a double click cannot create two real Meta campaigns.
- Never inject user or model text with innerHTML; sales page HTML is escaped in `renderPage` and served with a strict CSP.
- Never invent prices, claims or reviews in generated ad text.
- Meta campaigns are created PAUSED; do not auto-activate.
- The optimizer may only pause ads. It never activates anything, never raises a budget, and keeps at least one ad running.
- Do not add `::ffff:0:0/96` to the SSRF BlockList: Node matches every IPv4 address against it (test in `test/ai-stub.js`).
- Keep all provider calls behind env-configured adapters; add a mock branch for each.
- Every text the app shows goes through `t()`, with the key added in ALL languages in `public/i18n.js` (`test/i18n.js` fails otherwise). Server errors are `bad(code, englishMsg, status, vars)` with a matching `err.<code>` key; optimizer results carry `code` + `vars` with an `opt.<code>` key. Fixed values sent to the AI (tone) stay English; only their labels are translated. The ad language field is free text and goes to the AI as typed.
- App language (`uiLang`, Settings) is separate from the ad language (market). Never derive one from the other.
- Advice compares only the client's own data (their ads with each other, their earlier campaigns). No industry benchmarks or averages unless they come from AdForge's own anonymised campaign data and the Terms allow it.
- A view may leave optional parts as `null`; `route()` filters them. Inside `h()` children null is skipped, but `replaceChildren(...)` prints it, so filter before spreading.

## Roadmap (in order)
1. ~~Auto-optimizer~~ done: per-ad insights, pause the weakest ad (its budget share goes to the rest of the ad set)
2. ~~Multi-language UI~~ done: English, Estonian, Russian, Finnish (`public/i18n.js`)
3. Shopify/WooCommerce product import
4. Google Ads and TikTok launch
5. ~~Real database~~ done (MySQL/MariaDB); real Stripe subscriptions still open (plans exist in config but only credit packs are wired)
6. Capacitor wrapper for iOS/Android

## Known gaps
Biggest gap before real clients and Meta app review: each client must connect their own Facebook ad account (Facebook Login for Business, `ads_management`); today every launch goes to the single ad account in `META_*` env vars. Meta integration (including per-ad insights and pausing) is untested against a real account (needs app review + business verification). Image/video providers not chosen yet. Ad-budget routing through the platform is out of scope.
