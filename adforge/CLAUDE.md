# AdForge: project context for Claude Code

Original AI ad platform with the same function set as Zeely AI (product link -> ad copy, image ads, video ad, sales page, Meta launch, analytics, credits). Owner: solopreneur targeting Baltic/Finnish clients first; market, language and currency must stay configurable per client (never hard-code a market).

## Commands
- `npm install`, `npm start` (http://localhost:3000), `npm test` (optimizer unit test, Claude request test against a local fake API, backend smoke test; must stay green)
- No keys needed: missing keys = mock mode (banner in the UI shows which parts)

## Layout
- `server.js`: Express API, auth (scrypt + bearer tokens), routes
- `lib/ai.js`: text (Claude via `@anthropic-ai/sdk`, structured JSON output, refusal handling, server-side fallback), image and video providers (HTTP adapters), sales page renderer, SSRF-guarded URL fetch (address checked at connect time, redirects re-checked)
- `lib/meta.js`: Meta Marketing API (campaign PAUSED -> adset -> one creative + ad per copy), per-ad report, pause ad, insights; test-mode simulation (`META_MOCK_SPEED`)
- `lib/optimizer.js`: `decide(ads, rules)`, pure function choosing at most one ad to pause
- `lib/credits.js`: credit ledger, `charged()` debits first and refunds on failure, Stripe signature check
- `lib/db.js`: JSON file store (replace with Postgres before real users)
- `config/markets.json`: markets, credit costs, packs (prices per currency), plans, optimizer rules
- `public/`: PWA (vanilla JS, `h()` DOM helper, textContent only, no innerHTML)
- `SPEC.md`: spec and acceptance checklist; `README.md`: setup

## Rules
- Every paid AI action goes through `charged()`.
- Never inject user or model text with innerHTML; sales page HTML is escaped in `renderPage` and served with a strict CSP.
- Never invent prices, claims or reviews in generated ad text.
- Meta campaigns are created PAUSED; do not auto-activate.
- The optimizer may only pause ads. It never activates anything, never raises a budget, and keeps at least one ad running.
- Do not add `::ffff:0:0/96` to the SSRF BlockList: Node matches every IPv4 address against it (test in `test/ai-stub.js`).
- Keep all provider calls behind env-configured adapters; add a mock branch for each.

## Roadmap (in order)
1. ~~Auto-optimizer~~ done: per-ad insights, pause the weakest ad (its budget share goes to the rest of the ad set)
2. Multi-language UI (Estonian, Russian, Finnish) via a small i18n dictionary
3. Shopify/WooCommerce product import
4. Google Ads and TikTok launch
5. Move to Postgres, real Stripe subscriptions (plans exist in config but only credit packs are wired)
6. Capacitor wrapper for iOS/Android

## Known gaps
Meta integration (including per-ad insights and pausing) is untested against a real account (needs app review + business verification). Image/video providers not chosen yet. Ad-budget routing through the platform is out of scope.
