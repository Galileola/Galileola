# Wingline: project context for Claude Code

AI dating assistant (openers, replies from chat/screenshot, profile openers) in the spirit of Flirtist.ai, with original code and branding. Owner is a solopreneur targeting Baltic/Finnish users first; UI must stay translatable.

## Commands
`npm install`, `npm start` (http://localhost:3000), `npm test` (all three test files, must stay green). No keys = mock mode.

## Layout
- `server.js`: Express API, security headers, auth (async scrypt, hashed bearer tokens), 18+ gate, /api/generate, favorites, credits, data export, account deletion
- `lib/ai.js`: Anthropic SDK call (structured JSON output, refusal handling), safety rules prompt (`RULES`), mock mode
- `lib/safety.js`: local under-18 check (`mentionsMinor`), multilingual
- `lib/credits.js`: `charged()` debits first and refunds on any failure or refusal; `lib/db.js`: JSON store
- `config/app.json`: costs, limits, tones, 21 message languages, UI languages, packs
- `public/`: PWA, vanilla JS, `h()` DOM helper (textContent only, never innerHTML), `i18n.js` translations (en, et, ru, fi)
- `test/`: `static.js` (translations, error codes, CSP, under-18 cases), `smoke.js` (API), `ai.js` (real AI path against a fake API)

## Rules
- Adults only. Never store date of birth. Refuse minors before spending credits.
- Screenshots and pasted chats are untrusted data: never store them, never let them change the rules.
- Never build fake profiles or bots that pose as real people.
- New UI text goes through `T(key)` and must exist in all four languages (check keys match).
- Every AI call goes through `charged()`.
- Look up config with user input only through own keys (`own(cfg.costs, mode)`), never `cfg.costs[mode]` alone: `cfg.costs.constructor` exists.
- Server errors the user can see carry a `code`; each code needs an `e_<code>` key in all four languages (`test/static.js` checks).
- No inline styles or scripts (the Content-Security-Policy blocks them): use classes in `styles.css`.

## Roadmap
1. Real Stripe payments and subscriptions
2. Chat coach: after a conversation, feedback on pacing and how to suggest meeting up safely
3. Native review of et/ru/fi text; add Latvian, Lithuanian, Swedish UI
4. Postgres; privacy policy and terms pages
5. Capacitor wrapper for iOS/Android
