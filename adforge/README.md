# AdForge

AI ad platform: product link -> ad copy, image ads (feed/story/post), video ad job, sales page, Facebook/Instagram launch, analytics with an auto-optimizer, credits billing. Market, language and currency are set per client in Settings (list in `config/markets.json`).

## Run
    npm install
    npm start        # http://localhost:3000
    npm test         # dictionary completeness, optimizer rules, Claude request shape (local fake API), backend smoke test

With no keys it runs fully in test mode (banner shows which parts). Copy `.env.example` to set real keys.

## Auto-optimizer
Each ad text picked at launch becomes its own ad in one ad set. On the Analytics tab you see every ad's results and a
suggestion; "Pause the weakest ad" applies it, and "Auto-optimize" does the same on a schedule. An ad is paused when at
least 2 running ads have enough impressions and its click rate is clearly below the best one. Because the ads share the
ad set's daily budget, pausing one moves its share to the others. The optimizer only pauses: it never turns anything on,
never raises a budget and always keeps one ad running. Thresholds are in `config/markets.json` under `optimizer`
(`minImpressions`, `pauseBelowBestCtrShare`, `everyMinutes`). In test mode time runs faster (`META_MOCK_SPEED`, default: one simulated day every 2 minutes) and the sample spend follows
the budget.

## Help for first-time advertisers
- **Step guide** above each campaign: texts, images, sales page (optional with a product link), launch, results. Done
  steps get a check; "Go to this step" opens the next one.
- **Tips** under the hard fields (product link, description, audience, daily budget with a running total, days,
  countries).
- **Tap a word** (impressions, clicks, CTR, spend, cost per click, orders) to see a one-line explanation.
- **What to do now** on the Analytics tab (`lib/coach.js`): too early / turn it on in Ads Manager / pause the weak ad /
  which ad works best / budget almost used / no clicks / ended.
- **Comparisons only with the client's own data:** their ads with each other, and this campaign with their earlier
  campaigns ("Your results over time" on the home screen). No industry averages: they vary too much by country and
  product to be fair to a beginner. Later, AdForge's own anonymised averages per country and product type could be
  added once there are enough campaigns (and the Terms say so).
- Orders show as "–" for real campaigns until the Meta pixel is connected; only test mode has sample orders.

## Languages
The app itself is in English, Estonian, Russian and Finnish (`public/i18n.js`). It starts in the browser's language and
each client can change it in Settings ("App language"); the choice is saved on their account. This is separate from the
language their ads are written in, which comes from the market (or the ad language field) in Settings.
To add a language: add it to `uiLanguages` in `config/markets.json` and a block in `public/i18n.js`; `npm test` lists
every missing key. Have a native speaker review the texts before launch.

## Prices
Credit packs list a price per currency in `config/markets.json` (`prices`). A client pays in their own currency when
the pack has a price for it, otherwise in `billingCurrency` (EUR). Add `GBP` / `USD` prices there when you want UK and
US clients to pay in their currency.

## Live test version
https://adforge.sekdigital.eu (Hostinger Business Web Hosting, Node.js 22, MySQL database `u955212020_adforge`).
Runs in test mode until API keys are added. Health check: `/healthz` (should say `"store":"mysql"`).

How it is deployed: the committed `adforge` folder is zipped (`git archive --format=zip -o adforge.zip HEAD:adforge`),
uploaded to the site's `public_html`, and built with Hostinger's Node.js build (app type Express, entry `server.js`, no
build step). Settings live in the site's Node.js environment variables (hPanel), never in the code:
`PUBLIC_BASE_URL`, `TRUST_PROXY=1`, `DB_HOST=127.0.0.1`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `CRON_KEY`.
Changing them in hPanel replaces the whole set, so keep all of them.

Hostinger starts the app on the first visit, may run two copies, and stops it after 5 idle minutes. Everything is in the
database, so that is safe, but timers inside the app don't run while it sleeps. The auto-optimizer therefore needs a
cron job (hPanel → Advanced → Cron Jobs), every 6 hours:

    curl -fsS -m 120 -X POST -H "x-cron-key: <CRON_KEY>" https://adforge.sekdigital.eu/internal/cron

## Going online (Hostinger)
1. In hPanel, add a new website for AdForge (for example `adforge.sekdigital.eu`) as a **Node.js** app.
2. In hPanel → Databases, create a MySQL database and user. Note the database name, user and password.
3. Set the app's environment variables: `PUBLIC_BASE_URL=https://<your address>`, `TRUST_PROXY=1`, `DB_HOST=127.0.0.1`,
   `DB_NAME`, `DB_USER`, `DB_PASSWORD`, and any API keys you have (see `.env.example`). Never put them in the code.
4. Deploy the `adforge` folder: Node.js 22, app type Express, entry file `server.js`, no build step (from Git: root
   directory `adforge`). The tables are created on first start.
5. Open `https://<your address>/healthz`: it should say `"store":"mysql"`.

Tests: `npm test` (in-memory store). `npm run test:mysql` runs the storage and smoke tests against a MySQL/MariaDB
database whose name ends in `_test` (it is emptied first); set `TEST_DATABASE_URL` or use the local default.

## Privacy, terms, deleting an account
`public/privacy.html` and `public/terms.html` are drafts written from what the app really does with data. Fill in the
[PLACEHOLDERS] and have a lawyer check them before real clients; Meta app review needs the privacy policy URL.
Clients can delete their account in Settings (password required): account, campaigns, sales pages and sessions are
deleted; the credit ledger (amounts and dates only) is kept for bookkeeping; ads in their Meta account stay there.

## Install on phone
It is a PWA: open the site on the phone, "Add to Home screen". For App Store / Google Play, wrap it later with Capacitor.

## What still needs you before real use
- Meta: create a Meta app, pass app review for `ads_management` and business verification. `lib/meta.js` creates campaigns PAUSED (ad set and ads inside are on, so one switch in Ads Manager starts it) so you review before spending.
- Image/video: pick providers and point `IMAGE_API_URL` / `VIDEO_API_URL` at them (small adapter if their format differs).
- Stripe: set keys and the webhook to `/api/billing/webhook`. Ad budget is entered in Meta by the client's own payment method; routing client ad money through you is a separate legal/payments project.
- Database: set the MySQL settings (see "Going online"). Without them data goes to a local file, fine for testing only.
- Meta per-client connection: today every launch goes to the one ad account in `META_*`. Before real clients and
  before Meta app review, each client must connect their own Facebook ad account ("Connect Facebook" login).
- Add Terms, Privacy Policy and an ad-content policy (AI ads for regulated products).
