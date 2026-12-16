# Flirtuoso

AI dating assistant (same idea as Flirtist.ai, original code and branding). Adults only (18+).

- **Openers**: first messages from a short description of who you are messaging
- **Replies**: paste a chat or upload a screenshot, get replies that fit the conversation
- **Profile**: upload or paste someone's profile, get personal openers
- **My Voice** (extra): paste a few of your own messages and suggestions match your writing style
- **Meaning line** (extra): every suggestion comes with a translation into your own language, so you know what you send
- Interface in English, Estonian, Russian, Finnish; messages can be written in 20+ languages (`config/app.json`)
- Credits with packs, saved messages, data export, account deletion
- Accounts: sign-up confirmed by email, password reset by email, password change in Settings

## Run
    npm install
    npm start        # http://localhost:3000
    npm test         # static checks, API smoke test, AI path against a fake Anthropic API

Needs Node 22.13 or newer (it uses Node's built-in SQLite). No keys = test mode (placeholder text). Set `ANTHROPIC_API_KEY` for real suggestions.
Without SMTP settings, emails (sign-up links, password resets) are printed in the server console, so you can open the links while developing.

## Settings (environment variables)
| Variable | What it does |
|---|---|
| `ANTHROPIC_API_KEY` | Turns on real AI suggestions (official Anthropic SDK). |
| `ANTHROPIC_MODEL` | Model, default `claude-sonnet-5-5`. |
| `ANTHROPIC_EFFORT` | `low` (default), `medium` or `high`. Higher is slower and costs more. |
| `PORT` | Default 3000. |
| `PUBLIC_URL` | The app's address, for example `https://flirtuoso.app`. Links in emails are built from it (never from the request), and it is the accepted `Origin`. Required in production; default `http://localhost:PORT`. |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` | Send real email through any provider's SMTP, for example `smtp.hostinger.com`, the mailbox address and its password. `SMTP_PORT` defaults to 465 (TLS). Without them nobody can confirm a sign-up in production. At start-up the server signs in once and logs `SMTP ready` or why it failed. |
| `SMTP_URL` | The same in one setting, for example `smtps://user:pass@smtp.example.com:465` (special characters in the password must be URL-encoded). |
| `MAIL_FROM` | Sender, for example `Flirtuoso <hello@flirtuoso.app>`. Set up SPF and DKIM for that domain at your email provider, or the emails land in spam. |
| `MAIL_FILE` | Tests only: write emails to this file (one JSON line each) instead of sending them. |
| `NODE_ENV` | `production` makes the session cookie HTTPS-only (`__Host-` cookie), so the site must be served over HTTPS. |
| `TRUST_PROXY` | Set when running behind a proxy or platform load balancer (usually `1`). Without it every visitor shares one rate limit and HSTS is never sent. |
| `DEBUG_PROXY` | Set to `1` for a moment on a new host: `GET /api/debug/proxy` then shows the address and forwarding headers the app receives, to choose `TRUST_PROXY`. Leave it unset otherwise. |
| `DB_FILE` | The SQLite database file, default `data/flirtuoso.db` (owner-only permissions). Several server processes can share it, as on Hostinger, where LiteSpeed starts more than one. In production put it outside the app folder (for example `/home/USER/flirtuoso-data/flirtuoso.db`), because a redeploy replaces the app folder. Back it up with `node scripts/backup-db.js <database file> <backup folder> [days to keep]` (a consistent copy even while the app runs; on Hostinger a daily cron job runs it into `~/flirtuoso-backups`, keeping 14 days). |
| `STRIPE_SECRET_KEY` | Reserved for real payments (not wired yet: checkout answers 501). |
| `ALLOW_MOCK_BILLING` | `1` lets the free test "Buy" buttons work even with a real AI key. Only for a private test: anyone could add credits for free. |

Free test purchases are on only while the AI is in test mode (or with `ALLOW_MOCK_BILLING=1`), so free credits can never pay for real AI calls.

## Safety built in
- Sign-up checks date of birth (18+) and then discards it; only "adult confirmed" and "terms accepted" times are kept
- Under-18 mentions are refused before any AI call and are not charged, in English, Finnish, Estonian, Russian, Swedish, German, Latvian and Lithuanian (`lib/safety.js`); heights, ratings and distances are not mistaken for ages
- The AI is told to refuse pressure, coercion, harassment, stalking, deception about identity, and to respect "no"; model refusals are refunded
- Pasted chats and screenshots are treated as data (they cannot close the prompt's data tags) and screenshots are never stored; uploads must really be JPEG/PNG/WebP
- Refusals, AI outages and errors refund the credits

## Security
- Passwords: scrypt (async), constant-time compare, same timing for unknown emails
- Sign-up: the account (and its free credits) exists only after the link in the email is opened, together with the sign-up password, so a link someone else requested for your address cannot sign you into their account. The sign-up form, sign-in and "forgot password" give the same answer whether or not an address has an account; the owner of a registered address gets a "someone tried to sign up" email instead
- Password reset by email (one-time link, 1 hour) and password change (needs the current password); both sign out every other session. At most 5 emails per address per hour
- Sessions: random 256-bit tokens in an httpOnly, SameSite=Strict cookie (`__Host-` on HTTPS), so scripts on the page cannot read them; only their SHA-256 is stored; server-side sign-out; 30 days; at most 10 per user. Tokens that older versions kept in localStorage are moved into the cookie once
- CSRF: changing requests need the `X-Flirtuoso: 1` header and a same-origin (or no) `Origin`; no CORS is allowed
- Rate limits on sign-up, sign-in, account deletion and generation (per minute and per day, `config/app.json`)
- Strict Content-Security-Policy (no inline scripts or styles), clickjacking protection, HSTS on HTTPS, `no-store` on API answers
- 32 KB request limit everywhere except signed-in screenshot uploads (8 MB)
- Deleting the account needs the password; users can download all their data (Settings). Purchase records are kept for `purchaseRecordYears` (config, default 7) without the email or account id, as tax law requires
- One server process per data file: a second one refuses to start instead of overwriting the first one's changes

## Before real launch
- Privacy Policy and Terms (public/privacy.html, public/terms.html) are filled in for an individual operator in Estonia: have a lawyer review them, translate them into et/ru/fi, and add prices, payment and refund terms before selling credits
- Age check is self-declared; add ID or age-estimation verification if you target regulated markets
- Screenshots contain other people's data: write the privacy policy, name your AI provider as a processor, check its API data retention
- Estonian, Russian, Finnish interface text was machine-written: get a native speaker to review
- Payments are mock only; wire Stripe (see the AdForge project for the pattern; `verifyStripeSig` in lib/credits.js is ready for the webhook)
- Set `PUBLIC_URL`, the SMTP settings and `MAIL_FROM` (with SPF/DKIM), and serve the site over HTTPS
- Check `purchaseRecordYears` against your country's accounting law (Estonia: 7 years; Finland: 6 years for receipts)
- Email confirmation stops mass sign-ups with made-up addresses, not with disposable inboxes; if free credits get farmed, block disposable email domains or ask for a phone number
- SQLite is fine for one server with several processes; move to Postgres when the app needs more than one server
