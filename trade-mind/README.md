# TRADE MIND

An AI that learns to trade, for iOS, Android and the web, built with Expo (React Native). It studies each stock's price history, gives a daily **BUY / SELL / HOLD / WAIT** signal, and shows its own out-of-sample record next to simply buying and holding. The interface is in English, Russian and Estonian.

**You decide every trade.** On its own the app only gives signals. In the phone app you can connect a **Trading 212** account (see *Connect Trading 212*). It then shows your cash and shares, sizes orders from your real cash, and sends an order only after you review and confirm that exact order. It never trades by itself.

## How the AI learns

For every stock it walks through up to 10 years of daily prices one day at a time, exactly as if it were living through them:

1. **Learn from yesterday.** An online logistic-regression model compares the forecast it made 5 trading days ago with what really happened and updates its weights. It only ever trains on days whose outcome is already known.
2. **Let the experts vote.** 16 classic trading rules (trend, momentum, breakouts, dip buying, MACD, a calm-market filter) plus the learning model each say "be in" or "be out".
3. **Keep score.** Each expert is scored on the money it would have made, with older results fading (half-life about 140 days). A "just hold it" expert gets a head start, because stocks rise over time and the others have to prove they do better.
4. **Decide.** If the weighted vote is high enough the AI is in. If it drops low enough it's out. In between, it keeps its position.

Trades are simulated at the next day's open, with 0.1% cost per buy or sell (you can change this). Because every decision was made before the AI saw the result, the whole backtest is out-of-sample. The same loop keeps learning from every new day.

## Daily news

On top of the AI's price-based signal, the app reads each stock's headlines (from Yahoo Finance) and lets strong news change the signal:

- **Every headline gets a score** from −2 (bad for the stock) to +2 (good). By default a built-in word list does this ("beats estimates", "cuts guidance", "downgraded to sell"…). It is quick but crude. If you add an Anthropic API key (below), **Claude** rates the headlines in the daily update instead, and the app says which reader scored each one.
- **News score:** the weighted average of the last 3 days of headlines, newer ones counting more (half weight after a day), from −1 to +1. Headlines that aren't really about the company, and opinion pieces, count less.
- **When news changes the signal:** only when the score passes ±0.40 **and the price moved the same way that day** (bad news and the price fell, or good news and it rose). The price is the check, because news is often priced in within minutes and a reader can misjudge a headline. The change holds for 5 trading days, then the AI's own signal takes over again. Strong news after the close waits for the next price to confirm it.
- Signals changed by news are tagged **NEWS**, on the cards, on the stock page and in the Record. The Record scores AI calls and news calls separately.
- **Honest limits:** the news layer can't be backtested like the rest, because there is no reliable archive of old headlines with exact times. It is judged live, in the Record.
- In **Settings → News** you can choose *Adjust signals* (default), *Show only*, or *Off*.

### Let Claude read the headlines (optional)

The daily GitHub job can send new headlines to Claude (`claude-opus-5-5`, low effort, structured JSON output) and publish its ratings with the news files. The app never holds a key; it only reads the published ratings.

1. Get an API key in the Claude Console (platform.claude.com → API keys).
2. In this GitHub repository: **Settings → Secrets and variables → Actions → New repository secret**, name `ANTHROPIC_API_KEY`.
3. The next run of the daily job uses it. Without the secret, the word list is used and nothing is sent anywhere.

Each run rates at most 600 new headlines from the last 3 days (each headline is rated once). Expect roughly $5–15 a month at Claude Opus 5.5 prices, depending on how busy the news is. To spend less, set the repository variable `NEWS_MAX` (fewer headlines per run) or `NEWS_MODEL` (for example `claude-haiku-5-5`, which costs much less but reads less carefully). If Claude declines a batch, a fallback model answers it; if the key is refused or rate-limited, the word scores stay.

## New listings and AI stocks

The **AI stocks** group on the Signals screen adds chip makers, cloud and AI software stocks and two AI funds (SMH, AIQ) with one tap. Two of them are new listings: **ANT** (Anthropic, listed 19 Nov 2026) and **CBRS** (Cerebras, listed 14 May 2026).

The AI normally needs about 1.5 years of prices (a one-year warm-up plus learning time). For younger stocks:

- **Listed at least 120 trading days ago:** the AI runs with a short warm-up (60 days) and labels the stock *Short history*. Rules whose window is longer than the history count as "just hold it" until they have enough data. Its record covers only a few months, so the app says it is too short to judge.
- **Listed less than 120 trading days ago:** there is too little to learn from. The signal comes from one plain, untested rule (in while the price is above its 10-day average), the page says so, and the news layer still applies. New listings often swing hard, and more shares can come up for sale when the lock-up ends, often about 6 months after listing.

## What testing showed (read this)

Tested day by day on 41 large US and Tallinn stocks and funds, with the default 0.1% cost:

| AI style | 2018–2026, yearly | 1990–2026, yearly | Worst drop, 1990–2026 (average) |
|---|---|---|---|
| Buy and hold | 15.8% | 16.3% | −67% |
| Patient (default) | 12.8% | 14.5% | −65% |
| Balanced | 9.9% | 11.8% | −60% |
| Active | 8.5% | 10.1% | −55% |

**No style beat buy-and-hold on average.** Active cut the worst drops by about 12 points but gave up a lot of return. Patient came closest to holding. Risk-adjusted, the AI beat holding on between 4 and 12 of the 41, depending on style and period, and did worse on the rest. The learning model's 5-day direction calls were right about 52–53% of the time, slightly *less* often than always guessing "up" (54%).

There's also a known bias: these are today's big winners, picked with hindsight, which flatters buy-and-hold. Treat the app as a disciplined second opinion with honest numbers, not a money machine. Every stock's page shows its own record, so you can see where the AI has and hasn't earned trust.

Re-run the test yourself on the published data (any options can be added):

```bash
npm run evaluate
```

```bash
npm run evaluate -- style=active cost=0.002
```

## Run on your iPhone (Expo Go)

1. On the iPhone, install **Expo Go** from the App Store.
2. On a computer, install Node.js 20.19.4 or newer.
3. In this folder, run `npm install`, then `npx expo start`.
4. Scan the QR code with the iPhone's Camera app and open it in Expo Go. If the phone can't connect, use `npx expo start --tunnel`.

The phone app loads prices straight from Yahoo Finance, so you can add **any** ticker your broker shows (Tallinn stocks end in `.TL`, e.g. `LHV1T.TL`).

## The web version (GitHub Pages)

`npm run build:pages` builds the web app into `docs/trade/`. It appears at `https://<owner>.github.io/<repo>/trade/`, and the site's main address (`docs/index.html`) forwards there. On an iPhone, open it in Safari and tap **Share → Add to Home Screen**.

Browsers aren't allowed to read Yahoo directly, so the web version uses price files in `docs/trade/data/` and headline files in `docs/trade/news/`. The workflow `.github/workflows/trade-mind-data.yml` refreshes them every weekday (headlines before the US open and after the close, prices after the close) and commits them. Notes:

- Scheduled workflows only run on the repository's **default branch**, so merge this work there. You can also start it by hand from the **Actions** tab ("TRADE MIND daily prices" → **Run workflow**).
- GitHub pauses scheduled workflows in a repository with no activity for 60 days. Re-enable it from the Actions tab.
- To change which tickers the web version offers, edit `tickers.json`.

## Connect Trading 212 (phone app only)

Trading 212's Public API (v0, still in beta) lets the phone app read your account and send orders you confirm. It works with **Invest** and **Stocks ISA** accounts only.

**Start with the Practice account.** Settings → Trading 212 offers *Practice account (play money)* and *Real-money account*. Real money needs an extra "I understand" tick. After that, every screen shows **● REAL MONEY** and the send button says **Send REAL order**.

1. In Trading 212, switch to the account you want to connect, then go to **Settings → API** and create an API key.
2. Allow the permissions: *account*, *portfolio*, *metadata*, *orders read* and *orders execute*. Leave *orders execute* off if you only want to look.
3. In TRADE MIND on the phone: **Settings → Trading 212**. Paste the API key and the API secret (Trading 212 shows the secret only once) and tap **Check and connect**. The app reads the account once to check the key before saving it.

What it does once connected:

- **Signals:** account value, cash to trade and profit/loss on top; "You own N" on stocks you hold.
- **Stock page:** your shares, average price, value and profit/loss; waiting orders with **Cancel**; **Buy…** and **Sell…**. If you own shares without a stop-loss, it offers **Set a stop-loss…** at the AI's stop price.
- **Order size:** Buy suggests a size from your *real* account value and cash, with the same rule as the plan (your risk per trade between price and stop, at most 25% of the account, never more than your cash). Prices in another currency are converted at the current rate (for example a USD stock in a EUR account).
- **Two steps for every order:** fill in, then a review that spells out the order ("BUY 5 shares of NVIDIA (NVDA_US_EQ) at the market price, about $627.85 (≈ €577.62)") and the account it goes to. Only the **Send** button on the review sends anything. Buys are market orders; stop-losses are stop orders that stay until you cancel them.
- **Record:** a list of the orders sent from this phone and the status Trading 212 gave.

Safety, and what to know:

- **The key stays on the phone.** The key and secret are kept in the phone's secure storage (iOS Keychain / Android Keystore, this device only) and sent only to `trading212.com`. **Disconnect** deletes them from the phone. You can also delete the key in Trading 212 at any time. The web version never asks for keys, because a browser has no safe place to keep them.
- **No automatic retries.** Trading 212's order endpoints aren't idempotent: sending the same request twice can create two orders. If an order gets no answer (timeout or network drop), the app says it *may or may not* have been placed. It then blocks every new order until you tap **Check now** and the account has been read again.
- **Market orders can fill at a different price** than shown, and wait for the next open when the market is closed. A stop becomes a market order when the price reaches it, so in a fast fall it can fill below the stop.
- **Which stocks:** US tickers match Trading 212's `…_US_EQ` instruments. Other exchanges need exactly one instrument with the same short name and currency. Anything else, including Tallinn (`.TL`) stocks, gets no order buttons.
- **Rate limits:** Trading 212 limits how often the app can ask (for example the account summary once every 5 seconds and the instrument list once every 50 seconds). The app spaces its requests and waits when told to slow down.
- **Account currency only.** Trading 212 places API orders in the account's main currency; multi-currency isn't supported.

`npm run test:broker` runs the unit tests for the Trading 212 client and the matching and sizing rules. They use a fake connection and no account.

## Settings

- **AI style:** Patient, Balanced or Active (see the table above).
- **Account size and risk per trade:** used to suggest a position size (with Trading 212 connected, the real account value replaces the account size). The stop-loss sits two average daily ranges (2 × ATR) below the close. Shares are sized so that being stopped out loses your chosen risk (0.5–2%), and one position is capped at 25% of the account.
- **Trading cost:** 0%, 0.1% or 0.25% per buy or sell. Applied to every backtest.
- **News:** Adjust signals, Show only, or Off (see *Daily news*).
- **Trading 212:** connect or disconnect (phone app only).

Settings, your list and the **live record** are saved on the device. The live record holds each stock's first signal and every new BUY and SELL, each checked 5 trading days later, with news-driven calls marked and scored separately.

## Project layout

- `App.js`: app shell, loading prices, running the AI, navigation
- `src/engine/`: the AI. `indicators.js` (moving averages, RSI, MACD, ATR…), `features.js` (19 inputs, scaled online), `model.js` (online logistic regression), `experts.js` (the trading rules), `brain.js` (the day-by-day learning loop), `backtest.js` (returns, drawdowns, trades), `index.js` (the signal, position plan and everything the screens show)
- `src/data/`: Yahoo Finance reader (split- and dividend-adjusted), compact storage format, price and headline sources with offline copies
- `src/news/`: `words.js` (the word-list headline reader), `yahoo.js` (headline feed, merging), `layer.js` (news score and how it changes a signal)
- `src/broker/`: the Trading 212 connection. `t212.js` (API client: Basic auth, request spacing, error codes, never retries orders), `match.js` (ticker matching, currency conversion, order sizing), `keys.js` (secure storage of the key), `useBroker.js` (account state and sending confirmed orders)
- `src/screens/`: Signals, Stock (detail), AI Lab, Record, Settings; `src/components/`: charts, the News section, `BrokerSettings.js` (connect) and `BrokerCard.js` (the order form with its review step)
- `src/content/{en,ru,et}.js`: all interface text, with identical structure in each language
- `scripts/`: `evaluate.mjs` (the honest scorecard), `fetch-data.mjs` (web price files), `fetch-news.mjs` (web headline files), `claude-news.mjs` (optional Claude ratings; its own `package.json` holds the Anthropic SDK for the daily job), `build-pages.mjs` (GitHub Pages), `test-broker.mjs` (Trading 212 unit tests)

## Please read

This app is for learning and research. It is not financial advice and not a recommendation to buy or sell anything. Prices come from Yahoo Finance's unofficial endpoint, for personal use, and may be delayed or wrong. Past results, including the AI's backtests, don't guarantee future results. Orders you confirm on a real-money Trading 212 account are real trades. Only trade money you can afford to lose.
