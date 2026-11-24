// Headless smoke test: runs the game logic without a browser.
// Strategy: random leveraged trades + pays the weekly due. Prints how runs end.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { newRun, defaultMeta, netWorth, dueRemaining, asset } = await import('../public/js/state.js');
const { stepMarket } = await import('../public/js/market.js');
const { checkLiquidations, openPosition, closePosition, leverageOptions, maxMargin } = await import('../public/js/trading.js');
const { onNewDay, payDebt, updatePeak } = await import('../public/js/economy.js');
const { buySkill } = await import('../public/js/progression.js');
const { currentOffer, takeBoon } = await import('../public/js/boons.js');
const { TICKS_PER_DAY, SKILLS } = await import('../public/js/data.js');
const { bus } = await import('../public/js/util.js');

const SMART = process.argv.includes('--smart');
const NO_BOONS = process.argv.includes('--no-boons'); // skip boon picks, to measure what boons add
const RUNS = Number((process.argv.find(a => a.startsWith('--runs=')) || '').slice(7)) || 40;
const QUIET = process.argv.includes('--quiet');
const results = [];
for (let run = 0; run < RUNS; run++) {
  const s = newRun(defaultMeta());
  let over = false;
  bus.on('gameOver', () => { over = true; });
  while (!s.over && !s.won && s.t < TICKS_PER_DAY * 120) {
    s.t++;
    stepMarket(s); checkLiquidations(s);
    if (s.t % TICKS_PER_DAY === 0) onNewDay(s);
    updatePeak(s);
    if (SMART) {
      // trade only on news we "heard" 8 ticks early (≈ Insider I)
      for (const e of s.events.filter(e => e.fireAt - s.t === 8 && e.sym)) {
        const side = ['pump', 'moon'].includes(e.type) ? 'long' : s.skills.short ? 'short' : null;
        if (!side) continue;
        const levs = leverageOptions(s);
        const lev = levs[Math.min(levs.length - 1, 2)];
        openPosition(s, e.sym, side, maxMargin(s, lev) * 0.5, lev);
      }
    } else if (s.t % 15 === 0 && s.positions.length < 3 && s.cash > 10) {
      const a = s.assets[Math.floor(Math.random() * s.assets.length)];
      const levs = leverageOptions(s);
      const lev = levs[Math.floor(Math.random() * levs.length)];
      openPosition(s, a.sym, Math.random() < 0.6 || !s.skills.short ? 'long' : 'short', maxMargin(s, lev) * 0.3, lev);
    }
    for (const p of [...s.positions]) if (s.t - p.openedAt > (SMART ? 28 : 40)) closePosition(s, p.id);
    const due = dueRemaining(s);
    if (due > 0 && s.cash > due * 1.2) payDebt(s, due);
    if (s.cash > s.debt * 1.05) payDebt(s, s.debt);
    for (const sk of SKILLS) buySkill(s, sk.id);
    while (s.boonQueue.length && !NO_BOONS) { const o = currentOffer(s); takeBoon(s, o.ids[Math.floor(Math.random() * o.ids.length)]); }
  }
  results.push({ mod: s.modifier, boons: Object.values(s.boons).reduce((x, y) => x + y, 0), bosses: s.stats.bossesBeaten, days: Math.floor(s.t / TICKS_PER_DAY), act: s.actIdx + 1, lvl: s.level, strikes: s.strikes, nw: Math.round(netWorth(s)), over: s.over, won: s.won, trades: s.stats.trades, liq: s.stats.liquidations });
}
if (!QUIET) console.table(results);
const avg = k => (results.reduce((x, r) => x + r[k], 0) / results.length).toFixed(1);
console.log({ avgDays: avg('days'), avgAct: avg('act'), avgLevel: avg('lvl'), maxAct: Math.max(...results.map(r => r.act)) });
