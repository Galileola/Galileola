# Wingline

AI dating assistant (same idea as Flirtist.ai, original code and branding). Adults only (18+).

- **Openers**: first messages from a short description of who you are messaging
- **Replies**: paste a chat or upload a screenshot, get replies that fit the conversation
- **Profile**: upload or paste someone's profile, get personal openers
- **My Voice** (extra): paste a few of your own messages and suggestions match your writing style
- **Meaning line** (extra): every suggestion comes with a translation into your own language, so you know what you send
- Interface in English, Estonian, Russian, Finnish; messages can be written in 20+ languages (`config/app.json`)
- Credits with packs, saved messages, account deletion

## Run
    npm install
    npm start        # http://localhost:3000
    npm test

No keys = test mode (placeholder text). Set `ANTHROPIC_API_KEY` (and optionally `ANTHROPIC_MODEL`) for real suggestions.

## Safety built in
- Sign-up checks date of birth (18+) and then discards it; only "adult confirmed" is kept
- Under-18 mentions in the context are refused before any AI call and are not charged
- The AI is told to refuse pressure, coercion, harassment, stalking, deception about identity, and to respect "no"
- Pasted chats and screenshots are treated as data (prompt-injection safe) and screenshots are never stored
- Refusals and errors refund the credits

## Before real launch
- Privacy Policy and Terms are DRAFTS in public/privacy.html and public/terms.html: fill every [BRACKET] and have a lawyer review; translate them into et/ru/fi
- Age check is self-declared; add ID or age-estimation verification if you target regulated markets
- Screenshots contain other people's data: write the privacy policy, name your AI provider as a processor, set retention (currently none)
- Estonian, Russian, Finnish interface text was machine-written: get a native speaker to review
- Payments are mock only; wire Stripe (see the AdForge project for the pattern)
- Move the JSON store to Postgres before many users
