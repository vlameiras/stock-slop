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
npm run deploy     # deploy to Cloudflare Workers (static assets from ./public)
```

The game is served as an assets-only Cloudflare Worker (`wrangler.jsonc`). Everything under `public/` is published; nothing else is.

## How it plays

| System | What it does |
| --- | --- |
| **Market** | Prices tick every 400 ms (1 day ≈ 24 s at 1x). News events start pumps, dumps, moonshots, sector and market-wide swings and memecoin **rug pulls**. About 30% of asset rumors are **fake**. Assets belong to sectors (Industrial, Tech, Finance, Crypto, Meme) that partly move together, and a market **mood** (calm / euphoria / panic) scales volatility for everyone. |
| **Trading** | Long/short with margin + leverage (1x → 25x). Liquidation when losses eat the margin. 1% fee. |
| **Debt** | Daily interest. A payment is due every 7 days. If you miss it, they take all your cash, add a late fee and give you a strike. Too many strikes and the run is over. |
| **Acts** | Uncle Sal → The Twins → MegaBank → The Syndicate → The Central Bank. Each act adds new assets. |
| **XP & skills** | XP comes from trades, profits, payments and liquidations. Each level gives a skill point. The tree has three branches: Degen (leverage, shorting, fees, seatbelt), Intel (insider whispers, chart astrology, rug-dar) and Hustle (shill army, lower interest, deadline extension, side hustle, casino luck). |
| **Desperation** | Payday loans, a pawn shop (ring, car, kidney, dignity) and a slot machine + double-or-nothing coin flip. |
| **Legacy** | When a run ends you earn Legacy points. They buy permanent perks: starting cash, skill points, extra strikes, XP bonus, starting leverage. |

Controls: **Space** pause · **1/2/4** speed · **Enter** in the amount box = long · **Esc** close menu. Opening any menu pauses the market.

## Code map

```
public/index.html, public/css/style.css
public/js/data.js         tuning constants + all content (assets, acts, skills, perks, headlines)
public/js/state.js        run/meta creation, save/load (localStorage), derived getters
public/js/market.js       price model (GBM + mean reversion + regimes), news events, whispers
public/js/trading.js      positions, fees, liquidation
public/js/economy.js      interest, deadlines, act progression, pawn/payday, casino
public/js/progression.js  XP, levels, skill & perk purchasing, legacy scoring
public/js/ui.js           DOM rendering, modals, input
public/js/chart.js        canvas price chart + sparklines
public/js/main.js         game loop + boot
```

To tune the game, start with `js/data.js`. On localhost, `window.slop` gives you the live game state for cheating and debugging (e.g. `slop.s.cash = 1e6`).
