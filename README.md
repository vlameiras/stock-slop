# STOCK SLOP

A degenerate trading roguelite. You start with **$1,000** and a **$10,000** debt to Uncle Sal.
Trade fictional stocks, crypto and memecoins to make the weekly payments. Clear the debt and a bigger creditor takes over.
There are 5 acts. Clear them all to beat capitalism.

Not financial advice. None of it is.

## Run

```bash
npm start          # → http://localhost:5173  (zero dependencies, needs Node 18+)
npm run sim        # headless balance check with a random-trading bot
npm run sim -- --smart   # bot that trades on upcoming news (Insider-style)
npm run sim -- --smart --quiet --runs=200 --no-boons   # flags: summary only, more runs, skip boon picks
npm run dev:worker # run the real Cloudflare Worker + Durable Object locally (Daily leaderboard)
npm run deploy     # deploy to Cloudflare Workers
```

`npm start` is a zero-dependency server that also serves `/api/daily` with an in-memory leaderboard (lost on restart).

In production the game is a Cloudflare Worker (`wrangler.jsonc`): everything under `public/` is served as static assets, and only `/api/*` runs `worker/index.js`, which keeps each UTC day's Daily scores in a SQLite Durable Object (`Leaderboard`, one instance per date). Nothing outside `public/` is published as an asset.

## How it plays

| System | What it does |
| --- | --- |
| **Market** | Prices tick every 400 ms (1 day ≈ 24 s at 1x). News events start pumps, dumps, moonshots, sector and market-wide swings and memecoin **rug pulls**. About 30% of asset rumors are **fake**. Assets belong to sectors (Industrial, Tech, Finance, Crypto, Meme) that partly move together, and a market **mood** (calm / euphoria / panic) scales volatility for everyone. |
| **Trading** | Long/short with margin + leverage (1x → 25x). Liquidation when losses eat the margin. 1% fee. |
| **Debt** | Daily interest. A payment is due every 7 days. If you miss it, they take all your cash, add a late fee and give you a strike. Too many strikes and the run is over. |
| **Acts** | Uncle Sal → The Twins → MegaBank → The Syndicate → The Central Bank. Each act adds new assets and its own act-wide creditor passive (e.g. Twin Volatility, MegaBank's idle cash fee, The Syndicate's disinformation desk). |
| **XP & skills** | XP comes from trades, profits, payments and liquidations. Each level gives a skill point. The tree has three branches: Degen (leverage, shorting, fees, seatbelt), Intel (insider whispers, chart astrology, rug-dar) and Hustle (shill army, lower interest, deadline extension, side hustle, casino luck). |
| **Desperation** | Payday loans, a pawn shop (ring, car, kidney, dignity) and a slot machine + double-or-nothing coin flip. Hitting `7️⃣7️⃣7️⃣` or `🚀🚀🚀` on a real bet erases a strike; `Lucky Socks` unlocks a daily free House Spin and bonus casino XP. |
| **Run modifiers** | Optional (toggle on the intro screen; the Daily always uses its own). A run rolls one twist (Eternal Bull, Bear Winter, Margin Madness, Memecoin Summer, Fake News Era, Sprint Weeks, Silver Spoon, Tax Season, Volatility Storm, Legacy Gambler). |
| **Boons** | After each payment pick 1 of 3 run-long boons (24 of them, common/uncommon/rare, most stack), including build-defining synergies like Crisis Profiteer, Rug Surfer, Blood in the Water, Loss Harvester, Comp'd High Roller, and Pump & Dumpster. Clearing an act or beating a boss week offers better odds. Offers are seeded and saved, so reloading can't re-roll them. |
| **Boss weeks** | Once per act (week 4, or earlier once the debt is halved) the creditor starts a scripted week: higher interest, fee hikes, a shorting ban, a leverage cap, plus scheduled pumps, dumps, squeezes and rugs. The intro lists what is coming. Pay that week's due to beat it for bonus XP and a better boon. |
| **Voices & sources** | Each creditor has its own voice for payments, strikes and warnings. Rumors come from six recurring personalities (Chad Brokerson, Dr. Penelope Quant, "Deep Throat" Dave, Big Mike, u/DiamondHandsDennis, Linda from the Dept. of Reassurance) with different reliability and a visible ✓/✗ record for the run. |
| **Daily run** | One shared seed per UTC date: same market, modifier, boss targets and boon offers for everyone (Legacy perks disabled for a fair playing field), one attempt per day, ranked by peak net worth on a daily leaderboard. |
| **Legacy** | When a run ends you earn Legacy points. They buy permanent perks: starting cash, skill points, extra strikes, XP bonus, starting leverage. |

Controls: **Space** pause · **1/2/4** speed · **Enter** in the amount box = long · **Esc** close menu. Opening any menu pauses the market.

## Code map

```
public/index.html, public/css/style.css
public/js/data.js         tuning constants + all content (assets, acts, skills, perks, headlines)
public/js/state.js        run/meta creation, save/load (localStorage), derived getters
public/js/market.js       price model (GBM + mean reversion + regimes), news events, whispers
public/js/trading.js      positions, fees, liquidation
public/js/economy.js      interest, deadlines, act progression, pawn/payday, casino, creditor voices
public/js/fx.js           boons + modifier + boss-week effects combined (feeMul, interestMul, ...)
public/js/boons.js        boon offers (seeded), picking, instant effects
public/js/boss.js         boss week start/end and the scripted events
public/js/daily.js        daily date/seed, score, leaderboard client
public/js/audio.js        sound effects + mute toggle (public/audio/*.mp3)
worker/index.js           Cloudflare Worker + Leaderboard Durable Object
worker/core.js            score validation shared by the Worker and server.js
public/js/progression.js  XP, levels, skill & perk purchasing, legacy scoring
public/js/ui.js           DOM rendering, modals, input
public/js/chart.js        canvas price chart + sparklines
public/js/main.js         game loop + boot
```

Randomness is split in two. The **world** stream (`rand/pick/chance/gauss` in `util.js`) is a seeded PRNG saved in the run (`s.rng`), so a seed always replays the same market and a reload resumes the same future. It must only be used by market/world logic. Anything the player triggers (casino, shill, flavor text) uses the **player** stream (`prand/ppick/pchance`) so it can never change the world. A run modifier, boss targets and boon offers are derived from the seed with `withRng(hashStr(...))`.

Daily scores are self-reported by the browser, so the server only rejects impossible values (it can't tell a cheated score from a good one). One attempt per day is enforced in `localStorage`, not on the server.

To tune the game, start with `js/data.js`. On localhost, `window.slop` gives you the live game state for cheating and debugging (e.g. `slop.s.cash = 1e6`).
