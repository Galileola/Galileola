# TRADE MIND

An AI that learns to trade, for iOS, Android and the web, built with Expo (React Native). It studies each stock's price history, gives a daily **BUY / SELL / HOLD / WAIT** signal, and shows its own out-of-sample record next to simply buying and holding. The interface is in English, Russian and Estonian.

**Signals only.** The app never places trades. You decide, and you place orders in your own broker.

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

## Settings

- **AI style:** Patient, Balanced or Active (see the table above).
- **Account size and risk per trade:** used only to suggest a position size. The stop-loss sits two average daily ranges (2 × ATR) below the close. Shares are sized so that being stopped out loses your chosen risk (0.5–2%), and one position is capped at 25% of the account.
- **Trading cost:** 0%, 0.1% or 0.25% per buy or sell. Applied to every backtest.
- **News:** Adjust signals, Show only, or Off (see *Daily news*).

Settings, your list and the **live record** are saved on the device. The live record holds each stock's first signal and every new BUY and SELL, each checked 5 trading days later, with news-driven calls marked and scored separately.

## Project layout

- `App.js`: app shell, loading prices, running the AI, navigation
- `src/engine/`: the AI. `indicators.js` (moving averages, RSI, MACD, ATR…), `features.js` (19 inputs, scaled online), `model.js` (online logistic regression), `experts.js` (the trading rules), `brain.js` (the day-by-day learning loop), `backtest.js` (returns, drawdowns, trades), `index.js` (the signal, position plan and everything the screens show)
- `src/data/`: Yahoo Finance reader (split- and dividend-adjusted), compact storage format, price and headline sources with offline copies
- `src/news/`: `words.js` (the word-list headline reader), `yahoo.js` (headline feed, merging), `layer.js` (news score and how it changes a signal)
- `src/screens/`: Signals, Stock (detail), AI Lab, Record, Settings; `src/components/`: charts and the News section
- `src/content/{en,ru,et}.js`: all interface text, with identical structure in each language
- `scripts/`: `evaluate.mjs` (the honest scorecard), `fetch-data.mjs` (web price files), `fetch-news.mjs` (web headline files), `claude-news.mjs` (optional Claude ratings; its own `package.json` holds the Anthropic SDK for the daily job), `build-pages.mjs` (GitHub Pages)

## Please read

This app is for learning and research. It is not financial advice and not a recommendation to buy or sell anything. Prices come from Yahoo Finance's unofficial endpoint, for personal use, and may be delayed or wrong. Past results, including the AI's backtests, don't guarantee future results. Only trade money you can afford to lose.
