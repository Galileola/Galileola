# Wingline

AI dating assistant (same idea as Flirtist.ai, original code and branding). Adults only (18+).

- **Openers**: first messages from a short description of who you are messaging
- **Replies**: paste a chat or upload a screenshot, get replies that fit the conversation
- **Profile**: upload or paste someone's profile, get personal openers
- **My Voice** (extra): paste a few of your own messages and suggestions match your writing style
- **Meaning line** (extra): every suggestion comes with a translation into your own language, so you know what you send
- Interface in English, Estonian, Russian, Finnish; messages can be written in 20+ languages (`config/app.json`)
- Credits with packs, saved messages, data export, account deletion

## Run
    npm install
    npm start        # http://localhost:3000
    npm test         # static checks, API smoke test, AI path against a fake Anthropic API

Needs Node 20 or newer. No keys = test mode (placeholder text). Set `ANTHROPIC_API_KEY` for real suggestions.

## Settings (environment variables)
| Variable | What it does |
|---|---|
| `ANTHROPIC_API_KEY` | Turns on real AI suggestions (official Anthropic SDK). |
| `ANTHROPIC_MODEL` | Model, default `claude-sonnet-5-5`. |
| `ANTHROPIC_EFFORT` | `low` (default), `medium` or `high`. Higher is slower and costs more. |
| `PORT` | Default 3000. |
| `TRUST_PROXY` | Set when running behind a proxy or platform load balancer (usually `1`). Without it every visitor shares one rate limit and HSTS is never sent. |
| `DB_FILE` | Where the JSON store lives, default `data/db.json` (written with owner-only permissions). |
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
- Sessions: random 256-bit tokens; only their SHA-256 is stored; server-side sign-out; 30 days; at most 10 per user
- Rate limits on sign-up, sign-in, account deletion and generation (per minute and per day, `config/app.json`)
- Strict Content-Security-Policy (no inline scripts or styles), clickjacking protection, HSTS on HTTPS, `no-store` on API answers
- 32 KB request limit everywhere except signed-in screenshot uploads (8 MB)
- Deleting the account needs the password; users can download all their data (Settings)

## Before real launch
- Privacy Policy and Terms are DRAFTS in public/privacy.html and public/terms.html: fill every [BRACKET] and have a lawyer review; translate them into et/ru/fi
- Age check is self-declared; add ID or age-estimation verification if you target regulated markets
- Screenshots contain other people's data: write the privacy policy, name your AI provider as a processor, check its API data retention
- Estonian, Russian, Finnish interface text was machine-written: get a native speaker to review
- Payments are mock only; wire Stripe (see the AdForge project for the pattern; `verifyStripeSig` in lib/credits.js is ready for the webhook)
- No email verification yet: one person can open many accounts for the free sign-up credits (limited to 10 new accounts per IP per hour)
- Account deletion also deletes the credit history; once real payments exist, keep purchase records for the period tax law requires
- Move the JSON store to Postgres before many users (the JSON store is single-process only)
