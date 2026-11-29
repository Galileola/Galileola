# AdForge: project context for Claude Code

Original AI ad platform with the same function set as Zeely AI (product link -> ad copy, image ads, video ad, sales page, Meta launch, analytics, credits). Owner: solopreneur targeting Baltic/Finnish clients first; market, language and currency must stay configurable per client (never hard-code a market).

## Commands
- `npm install`, `npm start` (http://localhost:3000), `npm test` (backend smoke test, must stay green)
- No keys needed: missing keys = mock mode (banner in the UI shows which parts)

## Layout
- `server.js`: Express API, auth (scrypt + bearer tokens), routes
- `lib/ai.js`: text (Anthropic), image and video providers (HTTP adapters), sales page renderer, SSRF-guarded URL fetch
- `lib/meta.js`: Meta Marketing API (campaign -> adset -> creative -> ad, created PAUSED) + insights
- `lib/credits.js`: credit ledger, `charged()` debits first and refunds on failure, Stripe signature check
- `lib/db.js`: JSON file store (replace with Postgres before real users)
- `config/markets.json`: markets, credit costs, packs, plans
- `public/`: PWA (vanilla JS, `h()` DOM helper, textContent only, no innerHTML)
- `SPEC.md`: spec and acceptance checklist; `README.md`: setup

## Rules
- Every paid AI action goes through `charged()`.
- Never inject user or model text with innerHTML; sales page HTML is escaped in `renderPage` and served with a strict CSP.
- Never invent prices, claims or reviews in generated ad text.
- Meta campaigns are created PAUSED; do not auto-activate.
- Keep all provider calls behind env-configured adapters; add a mock branch for each.

## Roadmap (in order)
1. Auto-optimizer: per-ad insights, pause the weakest ad, shift budget to the best (needs per-ad data in `meta.insights`)
2. Multi-language UI (Estonian, Russian, Finnish) via a small i18n dictionary
3. Shopify/WooCommerce product import
4. Google Ads and TikTok launch
5. Move to Postgres, real Stripe subscriptions (plans exist in config but only credit packs are wired)
6. Capacitor wrapper for iOS/Android

## Known gaps
Meta integration is untested against a real account (needs app review + business verification). Image/video providers not chosen yet. Ad-budget routing through the platform is out of scope.
