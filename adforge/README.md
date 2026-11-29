# AdForge

AI ad platform: product link -> ad copy, image ads (feed/story/post), video ad job, sales page, Facebook/Instagram launch, analytics, credits billing. Market, language and currency are set per client in Settings (list in `config/markets.json`).

## Run
    npm install
    npm start        # http://localhost:3000
    npm test         # backend smoke test

With no keys it runs fully in test mode (banner shows which parts). Copy `.env.example` to set real keys.

## Install on phone
It is a PWA: open the site on the phone, "Add to Home screen". For App Store / Google Play, wrap it later with Capacitor.

## What still needs you before real use
- Meta: create a Meta app, pass app review for `ads_management` and business verification. `lib/meta.js` creates campaigns PAUSED so you review before spending.
- Image/video: pick providers and point `IMAGE_API_URL` / `VIDEO_API_URL` at them (small adapter if their format differs).
- Stripe: set keys and the webhook to `/api/billing/webhook`. Ad budget is entered in Meta by the client's own payment method; routing client ad money through you is a separate legal/payments project.
- Database: JSON file store is for one server. Move to Postgres before many users.
- Add Terms, Privacy Policy and an ad-content policy (AI ads for regulated products).
