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

Browsers aren't allowed to read Yahoo directly, so the web version uses price files in `docs/trade/data/`. The workflow `.github/workflows/trade-mind-data.yml` refreshes them on weekdays after the US close and commits them. Notes:

- Scheduled workflows only run on the repository's **default branch**, so merge this work there. You can also start it by hand from the **Actions** tab ("TRADE MIND daily prices" → **Run workflow**).
- GitHub pauses scheduled workflows in a repository with no activity for 60 days. Re-enable it from the Actions tab.
- To change which tickers the web version offers, edit `tickers.json`.

## Settings

- **AI style:** Patient, Balanced or Active (see the table above).
- **Account size and risk per trade:** used only to suggest a position size. The stop-loss sits two average daily ranges (2 × ATR) below the close. Shares are sized so that being stopped out loses your chosen risk (0.5–2%), and one position is capped at 25% of the account.
- **Trading cost:** 0%, 0.1% or 0.25% per buy or sell. Applied to every backtest.

Settings, your list and the **live record** are saved on the device. The live record holds each stock's first signal and every new BUY and SELL, each checked 5 trading days later.

## Project layout

- `App.js`: app shell, loading prices, running the AI, navigation
- `src/engine/`: the AI. `indicators.js` (moving averages, RSI, MACD, ATR…), `features.js` (19 inputs, scaled online), `model.js` (online logistic regression), `experts.js` (the trading rules), `brain.js` (the day-by-day learning loop), `backtest.js` (returns, drawdowns, trades), `index.js` (the signal, position plan and everything the screens show)
- `src/data/`: Yahoo Finance reader (split- and dividend-adjusted), compact storage format, price source with offline copy
- `src/screens/`: Signals, Stock (detail), AI Lab, Record, Settings
- `src/content/{en,ru,et}.js`: all interface text, with identical structure in each language
- `scripts/`: `evaluate.mjs` (the honest scorecard), `fetch-data.mjs` (web price files), `build-pages.mjs` (GitHub Pages)

## Please read

This app is for learning and research. It is not financial advice and not a recommendation to buy or sell anything. Prices come from Yahoo Finance's unofficial endpoint, for personal use, and may be delayed or wrong. Past results, including the AI's backtests, don't guarantee future results. Only trade money you can afford to lose.
