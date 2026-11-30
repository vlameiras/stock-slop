# STOCK SLOP

A degenerate trading roguelite. You start with **$1,250** and a **$10,000** debt to Uncle Sal. Trade fictional stocks, crypto, and memecoins to make the weekly payments, clear 5 escalating creditors, and beat capitalism.

Not financial advice. None of it is.

![STOCK SLOP gameplay screenshot](docs/screenshot.png)

## Quick start

```bash
npm start            # http://localhost:5173 (zero dependencies, Node 18+)
npm test             # run unit & determinism tests (node --test)
npm run sim          # headless balance sim with a random-trading bot
npm run sim -- --smart --quiet --runs=200 --no-boons
npm run dev:worker   # local Cloudflare Worker + Durable Object (Daily leaderboard)
npm run deploy       # deploy to Cloudflare Workers
```

`npm start` serves static files from `public/` plus an in-memory `/api/daily` leaderboard (resets on restart).

In production (`wrangler.jsonc`), `public/` is served as static assets and `/api/*` runs `worker/index.js`, storing each UTC day's Daily leaderboard in a SQLite Durable Object (`Leaderboard`). Nothing outside `public/` is published as an asset.

## How it plays

| System | What it does |
| --- | --- |
| **Archetypes** | Pick 1 of 5 starting playstyles: **Retail Degen**, **Permabear**, **Whistleblower**, **Finfluencer**, or **Pit Boss** — each with starting skills/boons, a unique upside, and a trade-off. |
| **Market & Intel** | Prices tick every 400 ms (1 day ≈ 24 s at 1x) across 5 correlated sectors (Industrial, Tech, Finance, Crypto, Meme) and 3 market moods (Calm / Euphoria / Panic). Named sources leak rumors (~30% fake) with visible ✓/✗ accuracy records, tiered Insider Whispers, chart event pins, and Rug-dar warnings before memecoin rug pulls. |
| **Trading** | Long/short with 1x–25x leverage, Take Profit / Stop Loss orders, partial closes, position flips, win-streak tracking, and liquidation protection (`Seatbelt`, `Trailing Stop`, `Second Wind`). |
| **Debt & Acts** | Daily compounding interest and weekly payments across 5 acts: **Uncle Sal → The Twins → MegaBank → The Syndicate → The Central Bank**. Each creditor adds new assets and an act-wide passive rule. Miss a payment and you lose your cash, take a late fee, and earn a strike. |
| **Boss weeks** | Mandatory act climax (Week 3, or when paying debt down to ≤30%) with a live scripted timeline HUD: fee hikes, interest spikes, shorting bans, leverage caps, and scheduled squeezes/rugs. Clear the boss week for bonus XP, a trophy, and a high-tier Boon draft. |
| **Boons & Dark Pool** | Draft 1 of 3 run-long boons after payments (with seeded rerolls and itemized synergy receipts on trade close), including high-risk **Cursed Dark Pool** deals like *Naked Shorting*, *Ponzi License*, and *Illegal Wiretap*. |
| **Mid-run dilemmas** | Once per non-boss week, face a seeded 3-choice encounter (SEC audits, tabloid exclusives, sketchy tips) with explicit rewards and risks. |
| **Skills & Desperation** | Spend level-up skill points across **Degen**, **Intel**, and **Hustle**. When desperate, take payday loans, pawn persistent items (ring, car, kidney, dignity — buyable back at 1.5x), or hit the Casino slots & coin flip. |
| **Modifiers & Daily** | Optional run modifiers (Eternal Bull, Bear Winter, Margin Madness, Memecoin Summer, Fake News Era, Sprint Weeks, etc.). The **Daily Run** shares one UTC seed, archetype, modifier, bosses, and boon offers for everyone (Legacy perks disabled) on a global daily leaderboard. |
| **Legacy & Audio** | Runs earn Legacy points for permanent meta-perks. Pause menu (`Esc` or `☰ Menu`) includes master volume, SFX/UI click toggles, mute, and instant run restart. |

### Controls

- **Space** — pause / resume
- **1 / 2 / 4** — simulation speed
- **Enter** (in margin input) — open long
- **Esc** — close modal or open pause menu (any modal pauses the market)

## Architecture

```text
public/
  index.html, css/style.css   UI shell & dark terminal theme
  audio/*.mp3                 Sound effects
  js/
    data.js                   Tuning constants, assets, acts, archetypes, skills, boons, headlines
    state.js                  Run/meta state, localStorage persistence & schema migrations
    market.js                 GBM + mean-reversion price model, regimes, news, whispers, chart pins
    trading.js                Positions, fees, TP/SL, partial close, flip, liquidation & streak logic
    economy.js                Interest, deadlines, acts, payday loans, persistent pawn shop, casino
    encounters.js             Seeded mid-run 3-choice dilemma encounters
    boons.js                  Seeded boon drafts, rerolls, synergy tags, Dark Pool cursed boons
    boss.js                   Act climax boss weeks & live scripted event timeline
    fx.js                     Combined modifier / boon / boss / encounter effect resolvers
    progression.js            XP, levels, skill/perk purchases, Legacy scoring
    daily.js                  UTC daily seed, score submission & leaderboard client
    juice.js                  Floating popups, stamps, confetti, rAF counters, reduced-motion support
    audio.js                  SFX engine, pitch escalation, volume/SFX/click settings
    chart.js                  Canvas price chart, moving average, entry/TP/SL lines, event pins
    ui.js                     DOM rendering, modals, pause menu, keyboard shortcuts
    main.js                   Game loop & bootstrap
worker/
  index.js                    Cloudflare Worker + Leaderboard Durable Object
  core.js                     Shared score validation (used by Worker and server.js)
scripts/sim.js                Headless simulation harness
tests/*.test.js               Node test suite (trading, economy, boons, boss, intel, determinism, etc.)
```

### Determinism

Randomness is split into two streams:

- **World stream** (`rand` / `pick` / `chance` / `gauss` in `util.js`): seeded PRNG saved inside the run (`s.rng`), used strictly by market and world logic so reloading or replaying a seed produces the exact same trajectory.
- **Player stream** (`prand` / `ppick` / `pchance`): used for player-triggered actions (casino, shill, flavor text) so they never perturb the world stream. Modifiers, boss targets, encounters, and boon offers are derived from the seed via `withRng(hashStr(...))`.

### Debugging & tuning

Start in `public/js/data.js`. On `localhost`, `window.slop` exposes live game state (e.g., `slop.s.cash = 1e6`).
