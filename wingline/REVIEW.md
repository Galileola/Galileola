# Flirtuoso review (December 2026)

The app was called Wingline when this review was written. It was renamed Flirtuoso (flirtuoso.app) afterwards; the names below are the current ones.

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

## Second round: the open points, fixed

1. **Email confirmation.** Signing up no longer creates an account: it sends a link (valid 24 hours). The account, and its 10 free credits, exist only once the link is opened. Made-up addresses get nothing, so one person can no longer collect free credits with invented emails. The link asks for the password chosen at sign-up, so a link someone else requested for your address cannot sign you into an account whose password they know. Signing in before confirming sends a fresh link.
2. **Sign-up no longer reveals who has an account.** A registered address gets the same answer, status and timing as a new one ("check your email"); its owner receives a "someone tried to sign up with your email" message instead, and nothing about the account changes. "Forgot password" answers the same way for every address.
3. **The login token is in an httpOnly cookie,** not `localStorage`: scripts on the page cannot read it, so even an injected script could not steal it. The cookie is `SameSite=Strict`, uses the `__Host-` prefix on HTTPS, and is never in a response body. CSRF protection: every changing request needs the `X-Flirtuoso: 1` header (a form or script on another site cannot send it without CORS, which is never allowed), and a foreign `Origin` is refused. Browsers signed in with the old version stay signed in: their token moves into the cookie once.
4. **Password reset and change.** "Forgot your password?" emails a one-time link (1 hour). Settings has "Change password" (needs the current one). Both sign out every other device; a change also emails the owner.
5. **Purchase records survive account deletion,** without the email address or account id, for `purchaseRecordYears` (config, default 7). Everything else is still deleted. Purchases now record pack, price and currency.
6. **Several server processes can share the data.** Two processes on one JSON file would silently overwrite each other's changes. The first fix (a lock file that refused a second process) broke on Hostinger, where LiteSpeed starts several Node processes per site: all but one crashed and visitors got 503 errors. The store is now SQLite (Node's built-in `node:sqlite`): every check-and-change runs in one transaction, credits are debited with one SQL statement, and rate limits are shared by all processes. Tested with four processes writing to one file at once: nothing lost.

Also in this round:
- Emails cannot be used to flood an inbox: at most 5 per address per hour, and 10 sign-ups per IP per hour. Each sign-up email holds only fixed text and the link, nothing the person signing up typed.
- Email links come from `PUBLIC_URL`, never from the request's `Host` header (otherwise an attacker could get reset links pointing at their own site).
- Addresses with commas, quotes, spaces or angle brackets are refused, and the mailer gets an address object, so an "address" can never turn into several recipients.
- Emails in en/et/ru/fi (the language chosen at sign-up); the default message language follows the interface language.
- New tests: the whole sign-up, reset and change flows (via `MAIL_FILE`), cookie flags, CSRF, the "someone else's link" case, link expiry after 5 wrong passwords, the email limit, purchase records, and a second process writing to the same database. A browser run (Estonian UI) went through sign-up on one device and confirmation on another, a password change signing out the other device, a reset, reuse of a reset link, the old-token move, and a sign-up with a registered address; there were no console or CSP errors.

To know when deploying this version:
- Set `PUBLIC_URL`, `SMTP_URL` and `MAIL_FROM` (with SPF/DKIM). Without SMTP nobody can finish signing up in production; the server warns at start.
- `NODE_ENV=production` makes the cookie HTTPS-only: serve the site over HTTPS.
- Existing accounts are treated as confirmed. Unconfirmed sign-ups are deleted after 24 hours.
- Other API clients must send `X-Flirtuoso: 1` on POST/PATCH/DELETE. A bearer token in the `Authorization` header still works (for a future native app).

## Still open

- Email confirmation stops invented addresses, not disposable inboxes. If free credits get farmed, block disposable email domains or ask for a phone number.
- SQLite: fine for one server (several processes). Move to Postgres if the app ever runs on several servers.
- Age is self-declared. The legal pages are drafts, and the et/ru/fi text (interface, error messages and now the emails) needs a native speaker's review.
- Tested against a fake Anthropic API and with emails written to a file, not with a real API key or a real SMTP server. After deploying, run one real AI request and one real sign-up.
