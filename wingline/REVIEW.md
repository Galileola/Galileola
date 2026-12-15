# Wingline review (December 2026)

What was found in the uploaded version, what changed, and what is still open. Every fix has a test in `test/` (`npm test`).

## Critical

1. **Unlimited free credits.** `POST /api/generate` with `"mode": "constructor"` (or `__proto__`, `toString`...) passed the mode check, because `cfg.costs.constructor` exists on every object. The charge then turned the balance into `NaN`, and `NaN < cost` is always false, so every later request was free. Reproduced: 19 paid generations on a 10-credit account. Fixed with own-key lookups (`own()`), plus `debit()`/`credit()` now reject non-integer amounts and non-numeric balances.
2. **Real AI did not work at all.** The default model `claude-sonnet-4-5` was retired on 30 Nov 2026, so with a key set, every request failed (and was refunded). The app now uses the official Anthropic SDK with `claude-sonnet-5-5`.
3. **Free credits paid for real AI.** The test "Buy" button added credits whenever `STRIPE_SECRET_KEY` was unset, including when a real Anthropic key was set. Anyone could add 1000 credits for free and spend your API budget. Test purchases now work only while the AI is in test mode, or with `ALLOW_MOCK_BILLING=1`.
4. **One damaged `db.json` wiped every account.** A file that failed to parse was silently replaced by an empty store, and the next save overwrote it. The server now refuses to start and leaves the file alone.
5. **Under-18 check missed common phrasings and blocked normal ones.** "a 16-year-old girl", "16-vuotias", "16-aastane" and "ей 16 лет" all passed, while `She's 5'6"`, "she is 10/10" and "I'm 2 blocks away" were refused. The new check (`lib/safety.js`) covers English, Finnish, Estonian, Russian, Swedish, German, Latvian and Lithuanian, and 49 test phrases pass.

## High / medium (security)

6. Session tokens were stored in plain text, sign-out was only in the browser (the token stayed valid for 30 days), and sessions were never cleaned up. Now only a SHA-256 hash is stored (old sessions are converted at start-up, so nobody is signed out), sign-out ends the session on the server, expired sessions are pruned and each user keeps at most 10.
7. Malformed JSON returned Express's HTML error page with a stack trace and server file paths. All errors are JSON now.
8. Anyone, without signing in, could make the server parse 8 MB JSON bodies. The limit is 32 KB, and 8 MB only for signed-in screenshot uploads.
9. Rate limits did not work behind a proxy: every visitor had the proxy's IP, so, for example, the whole site shared 10 sign-ups per hour. Sign-in was limited only per IP+email (so one IP could try unlimited emails), and the limiter's memory was never cleaned. Now: `TRUST_PROXY`, a per-IP sign-in limit as well, a cleaned-up limiter, and a daily generation cap (refused requests are refunded, so previously one account could run about 28,800 free AI calls a day).
10. Sign-in timing revealed which emails have accounts (scrypt ran only for existing ones), and the synchronous scrypt blocked all other requests for each sign-in. Now async scrypt runs for every attempt.
11. No Content-Security-Policy, clickjacking protection or HSTS. Added a strict CSP (all inline styles moved to CSS), `frame-ancestors 'none'`, HSTS on HTTPS, and `no-store` on API answers.
12. A stolen token alone could delete the account. Deletion now asks for the password.
13. Under steady traffic the store never saved: each change restarted a 50 ms timer. It now writes at most 50 ms after a change. The file is written with owner-only permissions (it holds password hashes).
14. Uploads were not checked against their declared type. The first bytes must now match JPEG, PNG or WebP.
15. Pasted chats could contain `</context>` and write outside the data block of the prompt. Those tags are removed.
16. An Anthropic error such as 401 (bad key) was passed to the browser as 401, which signs the user out. AI outages now show "AI is busy, credits returned" (503); other errors are logged.
17. `uiLang: "toString"` was accepted and sent "function toString()..." to the model as the user's language.
18. Passwords had no maximum length (an 8 MB password went into scrypt); emails over 120 characters were silently cut, registering a different address; birth dates like 1700-01-01 were accepted.

## Functional bugs

19. **The Saved page never showed saved messages.** It printed `[object HTMLDivElement]` (a nested array in the view). Found in a browser test.
20. Server error messages, credit history reasons, the test-mode banner and prices ("49 EUR") were English only in the et/ru/fi interface. Errors now carry codes with translations in all four languages, and prices use the local format ("49,00 €").
21. Sign-in and sign-out rendered the page twice, and a slow older render could overwrite a newer page.
22. The service worker cached error pages (404/500) as the offline copy.
23. Up to 5 suggestions in Russian or Japanese could exceed `max_tokens: 1200` and fail. The answer now uses structured JSON output with room to spare.
24. Smaller fixes: toasts that hid each other too early, labels not linked to their fields (screen readers), transparent screenshots turning black, iPhone HEIC photos rejected, a failed settings save that half-applied, refunds that recreated history rows for a deleted account, `verifyStripeSig` failing during a Stripe secret rotation, and leftover `campaigns`/`jobs` collections from another project.

## Changes in behaviour to know about

- **AI model and settings.** `claude-sonnet-5-5` at `effort: low`, the current Sonnet replacing the retired one, at $2 / $10 per million tokens. For higher quality, set `ANTHROPIC_MODEL=claude-opus-5-5` (about twice the price).
- **Refusal fallback is on.** Requests send `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`). If Anthropic's safety classifier declines a request, the API retries it on the model Anthropic recommends for that category. For this app it will almost never trigger; remove the two lines in `lib/ai.js` if you prefer plain refusals.
- **System prompt.** The format lines were replaced because the API now enforces the JSON shape:
  - Before: `Reply with JSON only: {"refused":false,"suggestions":[...],"tip":"..."}` / `If refusing: {"refused":true,"reason":"short, kind explanation"}`
  - After: `Fill the JSON fields: "text" is the message to send; "meaning" ...; "tip" is one short coaching tip in the meaning language. "refused" is false and "reason" is an empty string.` / `If refusing: "refused" is true, "reason" is a short, kind explanation in the meaning language, "suggestions" is empty and "tip" is an empty string.`
  - So refusal reasons now come in the user's interface language. All the safety rules are unchanged.
- An opaque hash of the user id is sent as `metadata.user_id`, so Anthropic can spot abuse without knowing who the user is (mentioned in the privacy policy draft).
- If a request has no valid tone or language, the user's saved defaults are used instead of flirty/English.
- New: Settings has "Download my data" (GDPR access and portability) and a password field for deleting the account.

## Still open (not changed)

- No email verification: one person can open many accounts for the free sign-up credits (now 10 new accounts per IP per hour).
- Sign-up still says "email already registered", which shows whether someone has an account. Fixing that needs email verification.
- The login token is kept in `localStorage`. Script injection would expose it; the CSP and the text-only DOM helper make that unlikely. An httpOnly cookie plus CSRF protection would be stronger.
- Account deletion deletes the credit history. Once real payments exist, purchase records must be kept as long as tax law requires.
- No password change or reset yet.
- JSON store: single process only; move to Postgres before many users.
- Age is self-declared. The legal pages are drafts, and the et/ru/fi text (including the new error messages) needs a native speaker's review.
- The real AI path was tested against a fake Anthropic API, not with a real key. Run one real request after deploying.
