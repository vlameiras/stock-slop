import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage, stepTicks } from './helpers.js';
import { ACTS, BOONS, FEE_STEPS, RARITY_WEIGHTS, SKILLS, SOURCES, TICKS_PER_DAY } from '../public/js/data.js';
import { asset, defaultMeta, loadRun, newRun } from '../public/js/state.js';
import {
  MAX_BOON_REROLLS,
  boonDef,
  boonSynergies,
  currentOffer,
  ownedTags,
  queueBoon,
  rerollBoonOffer,
  rerollCashCost,
  rerollCost,
  rerollTabCost,
  skipBoon,
  takeBoon,
} from '../public/js/boons.js';
import {
  bailFloor,
  checkLiquidations,
  closeAll,
  closePosition,
  diamondLockTicks,
  feeRate,
  flipPosition,
  leverageOptions,
  liquidationPrice,
  lossAllowed,
  openPosition,
  partialClosePosition,
} from '../public/js/trading.js';
import { interestRate, onNewDay } from '../public/js/economy.js';
import { hasSourceIntel, shortFeeMul } from '../public/js/fx.js';
import { sourceAccuracy, visibleWhispers } from '../public/js/market.js';
import { bus } from '../public/js/util.js';

const tradeSummaries = [];
const toasts = [];
bus.on('tradeClosed', s => tradeSummaries.push(s));
bus.on('toast', t => toasts.push(t));

describe('Boons overhaul (#5): synergy breakdowns, seeded rerolls, tags, and Dark Pool cursed boons', () => {
  beforeEach(() => {
    resetStorage();
    tradeSummaries.length = 0;
    toasts.length = 0;
  });

  it('gives every skill and boon synergy tags and defines all 7 cursed Dark Pool boons', () => {
    for (const sk of SKILLS) {
      assert.ok(Array.isArray(sk.tags) && sk.tags.length > 0, `Skill ${sk.id} missing tags`);
    }
    assert.equal(BOONS.length, 31);
    for (const b of BOONS) {
      assert.ok(Array.isArray(b.tags) && b.tags.length > 0, `Boon ${b.id} missing tags`);
    }
    const cursed = BOONS.filter(b => b.rarity === 'cursed');
    assert.deepEqual(
      cursed.map(b => b.id),
      ['nakedshort', 'ponzi', 'wiretap', 'diamondhands', 'bloodpact', 'insiderkickback', 'doubleornothing'],
    );
    for (const b of cursed) assert.equal(b.max, 1);
    assert.ok(RARITY_WEIGHTS.cursedChance.week > 0 && RARITY_WEIGHTS.cursedChance.big > RARITY_WEIGHTS.cursedChance.week);

    // Synergy matching across owned skills and owned boons
    const s = makeRun({ archetype: 'bear' }); // starts with short skill + vulture boon
    const tags = ownedTags(s);
    assert.ok(tags.has('short'));
    assert.ok(tags.has('profit'));
    assert.deepEqual(boonSynergies(s, 'nakedshort'), ['short', 'profit']);
    assert.deepEqual(boonSynergies(s, 'botfarm'), []);
    s.skills.shill = 1;
    assert.deepEqual(boonSynergies(s, 'botfarm'), ['shill']);
  });

  it('emits itemized tradeClosed breakdown, reconciles finalPnl, and tracks s.stats.boonEarned', () => {
    const s = makeRun({ archetype: 'bear' }); // longProfitTax = 0.15
    s.cash = 10_000;
    s.modifier = 'tax'; // profitTax = 0.10
    s.boons.carry = 2; // +16%
    s.boons.vulture = 1; // +20% (in panic mood)
    s.boons.bloodmoney = 1; // +15% per strike
    s.strikes = 2; // +30%
    s.mood = { name: 'panic', ticks: 50 };
    s.casinoBoost = 0.25; // +25% High Roller

    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 1000, 1);
    asset(s, 'SLOP').price = 150;
    toasts.length = 0;

    const summary = closePosition(s, s.positions[0].id, 'manual');
    assert.ok(summary && !summary.blocked);
    assert.equal(tradeSummaries.length, 1);
    assert.deepEqual(tradeSummaries[0], summary);
    assert.ok(summary.basePnl > 0);

    // Items: carry, vulture, bloodmoney, casinoBoost, profitTax, longProfitTax
    assert.deepEqual(
      summary.items.map(x => x.id),
      ['carry', 'vulture', 'bloodmoney', 'casinoBoost', 'profitTax', 'longProfitTax'],
    );
    const sumItems = summary.items.reduce((acc, x) => acc + x.amt, 0);
    assert.ok(Math.abs((summary.basePnl + sumItems) - summary.finalPnl) < 1e-9);
    assert.equal(s.casinoBoost, 0);

    // Plain "Closed ..." toast suppressed when items fired so Synergy Receipt handles display
    assert.equal(toasts.some(t => /^Closed /.test(t.msg)), false);

    // boonEarned tracks only boons (not modifiers or archetype taxes)
    assert.ok(Math.abs(s.stats.boonEarned.carry - summary.basePnl * 0.16) < 1e-9);
    assert.ok(Math.abs(s.stats.boonEarned.vulture - summary.basePnl * 0.20) < 1e-9);
    assert.ok(Math.abs(s.stats.boonEarned.bloodmoney - summary.basePnl * 0.30) < 1e-9);
    assert.ok(Math.abs(s.stats.boonEarned.highroller - summary.basePnl * 0.25) < 1e-9);
    assert.equal(s.stats.boonEarned.profitTax, undefined);
    assert.equal(s.stats.boonEarned.longProfitTax, undefined);

    // Zero-multiplier winning trade emits plain toast & empty items
    const plain = makeRun({ archetype: 'whistleblower' });
    plain.cash = 5000;
    asset(plain, 'SLOP').price = 100;
    openPosition(plain, 'SLOP', 'long', 1000, 1);
    asset(plain, 'SLOP').price = 120;
    toasts.length = 0;
    const plainSum = closePosition(plain, plain.positions[0].id, 'manual');
    assert.equal(plainSum.items.length, 0);
    assert.equal(plainSum.finalPnl, plainSum.basePnl);
    assert.equal(toasts.some(t => /^Closed SLOP: \+/.test(t.msg)), true);

    // Break-even and losing trades have items: [], while rescues/instant/daily boons update boonEarned
    const sEdge = makeRun({ archetype: 'whistleblower' });
    sEdge.cash = 5000;
    sEdge.boons.carry = 1;
    sEdge.boons.secondwind = 1;
    sEdge.boons.gig = 1;
    sEdge.skills.leverage = 1;
    asset(sEdge, 'SLOP').price = 100;
    // Break-even: close fee makes basePnl < 0 if price = 100, so match basePayout = margin
    openPosition(sEdge, 'SLOP', 'long', 1000, 1);
    asset(sEdge, 'SLOP').price = 100 / (1 - feeRate(sEdge));
    const beSum = closePosition(sEdge, sEdge.positions[0].id, 'manual');
    assert.ok(Math.abs(beSum.basePnl) < 1e-6);
    assert.equal(beSum.items.length, 0);

    // Second Wind rescue credits boonEarned.secondwind
    asset(sEdge, 'SLOP').price = 100;
    openPosition(sEdge, 'SLOP', 'long', 400, 2);
    asset(sEdge, 'SLOP').price = 10;
    checkLiquidations(sEdge);
    assert.equal(sEdge.stats.boonEarned.secondwind, 200);

    // Gig Economy credits boonEarned.gig on new day
    sEdge.t += TICKS_PER_DAY;
    onNewDay(sEdge);
    assert.equal(sEdge.stats.boonEarned.gig, 15);
  });

  it('supports seeded boon rerolls (cash, tab debt, max 3, persistence, world PRNG isolation, and seen exclusion)', () => {
    const s1 = makeRun({ seed: 10101 });
    const s2 = makeRun({ seed: 10101 });
    s1.cash = 500;
    s2.cash = 500;
    queueBoon(s1, 'week');
    queueBoon(s2, 'week');

    const init1 = { ...currentOffer(s1), ids: [...currentOffer(s1).ids] };
    const init2 = { ...currentOffer(s2), ids: [...currentOffer(s2).ids] };
    assert.deepEqual(init1, init2);
    assert.equal(init1.rerolls, 0);
    assert.equal(s1.boonRolls, 1);
    assert.equal(rerollCashCost(s1, 0), 150);
    assert.equal(rerollTabCost(s1, 0), 250);

    // Reload right after seeing offer preserves exact offer & roll counter
    const reloaded0 = loadRun();
    assert.deepEqual(reloaded0.boonOffer, init1);
    assert.equal(reloaded0.boonRolls, 1);

    // Reroll #1 with cash (-150)
    const r1 = rerollBoonOffer(s1);
    const r2 = rerollBoonOffer(s2);
    assert.equal(r1.ok, true);
    assert.equal(r1.paidCash, 150);
    assert.equal(s1.cash, 350);
    assert.equal(s1.boonRolls, 2);
    assert.equal(s1.boonOffer.rerolls, 1);
    assert.deepEqual(r1.offer, r2.offer);
    // Excluded just-seen IDs when plenty of unseen boons remain
    for (const id of r1.offer.ids) {
      if (boonDef(id).rarity !== 'cursed') assert.equal(init1.ids.includes(id), false);
    }

    // Reload preserves rerolled offer and reroll count
    const reloaded1 = loadRun();
    assert.deepEqual(reloaded1.boonOffer, r1.offer);
    assert.equal(reloaded1.boonRolls, 2);
    assert.equal(reloaded1.cash, 350);

    // Reroll #2 costs 300 cash (350 -> 50)
    assert.equal(rerollCost(s1).cashCost, 300);
    const r2Cash = rerollBoonOffer(s1);
    assert.equal(r2Cash.ok, true);
    assert.equal(r2Cash.paidCash, 300);
    assert.equal(s1.cash, 50);

    // Reroll #3 needs 600 cash; without onTab it fails cleanly
    const failNoTab = rerollBoonOffer(s1);
    assert.equal(failNoTab.ok, false);
    assert.equal(failNoTab.reason, 'Not enough cash');
    assert.equal(failNoTab.cashCost, 600);
    assert.equal(failNoTab.tabCost, 1000);
    assert.equal(s1.boonOffer.rerolls, 2);

    // Put it on the tab (+1000 debt)
    const debtBefore = s1.debt;
    const r3Tab = rerollBoonOffer(s1, { onTab: true });
    assert.equal(r3Tab.ok, true);
    assert.equal(r3Tab.addedDebt, 1000);
    assert.equal(s1.debt, debtBefore + 1000);
    assert.equal(s1.boonOffer.rerolls, 3);
    assert.equal(rerollCost(s1).exhausted, true);

    // 4th reroll rejected at MAX_BOON_REROLLS = 3
    assert.equal(MAX_BOON_REROLLS, 3);
    const r4 = rerollBoonOffer(s1, { onTab: true });
    assert.equal(r4.ok, false);
    assert.equal(r4.reason, 'Max rerolls reached');

    // Rerolls never perturb world RNG
    const clean = makeRun({ seed: 10101 });
    stepTicks(s1, 120);
    stepTicks(clean, 120);
    assert.equal(s1.rng, clean.rng);

    // Skip and take immediately persist via saveRun
    skipBoon(s1);
    assert.equal(loadRun().boonOffer, null);
    assert.equal(loadRun().boonQueue.length, 0);

    queueBoon(s2, 'week');
    const offer2 = currentOffer(s2);
    takeBoon(s2, offer2.ids[0]);
    assert.equal(loadRun().boons[offer2.ids[0]], 1);
    assert.equal(loadRun().boonOffer, null);

    // Fallback when <3 unseen eligible normal boons remain
    const starved = makeRun({ seed: 555 });
    starved.cash = 10_000;
    for (const b of BOONS) {
      if (b.rarity !== 'cursed' && b.max < 99) starved.boons[b.id] = b.max;
    }
    queueBoon(starved, 'week');
    const firstStarved = currentOffer(starved);
    assert.equal(firstStarved.ids.length, 3);
    const rrStarved = rerollBoonOffer(starved);
    assert.equal(rrStarved.ok, true);
    assert.equal(rrStarved.offer.ids.length, 3);
  });

  it('rolls Dark Pool (cursed) boons only on slot 3 at ~15%/~35% rates and gates nakedshort', () => {
    let weekCursed = 0;
    let bigCursed = 0;
    const N = 500;
    for (let i = 1; i <= N; i++) {
      const sw = makeRun({ seed: i * 17, archetype: 'whistleblower' });
      queueBoon(sw, 'week');
      const ow = currentOffer(sw);
      assert.notEqual(boonDef(ow.ids[0]).rarity, 'cursed');
      assert.notEqual(boonDef(ow.ids[1]).rarity, 'cursed');
      assert.equal(ow.ids.includes('nakedshort'), false); // shorting locked
      if (boonDef(ow.ids[2]).rarity === 'cursed') weekCursed++;

      const sb = makeRun({ seed: i * 17, archetype: 'bear' }); // shorting unlocked
      queueBoon(sb, 'big');
      const ob = currentOffer(sb);
      assert.notEqual(boonDef(ob.ids[0]).rarity, 'cursed');
      assert.notEqual(boonDef(ob.ids[1]).rarity, 'cursed');
      if (boonDef(ob.ids[2]).rarity === 'cursed') bigCursed++;
    }
    assert.ok(weekCursed >= 45 && weekCursed <= 110, `week cursed count ${weekCursed}/500 out of range`);
    assert.ok(bigCursed >= 135 && bigCursed <= 215, `big cursed count ${bigCursed}/500 out of range`);

    // Verify nakedshort becomes eligible once shorting is unlocked (via short skill or bearpass)
    let sawNakedShort = false;
    for (let i = 1; i <= 400; i++) {
      const sb = makeRun({ seed: i * 31, archetype: 'bear' });
      queueBoon(sb, 'big');
      const ob = currentOffer(sb);
      if (ob.ids.includes('nakedshort')) { sawNakedShort = true; break; }
    }
    assert.equal(sawNakedShort, true);
  });

  it('implements Naked Shorting (nakedshort): +40% short profit and 2x short fees', () => {
    const s = makeRun({ archetype: 'bear' }); // shortFeeMul = 0.75, longProfitTax = 0.15
    assert.equal(shortFeeMul(s), 0.75);
    s.boons.nakedshort = 1;
    assert.equal(shortFeeMul(s), 1.5);
    assert.ok(Math.abs(feeRate(s, 'short') - FEE_STEPS[0] * 1.5) < 1e-12);
    assert.ok(Math.abs(feeRate(s, 'long') - FEE_STEPS[0]) < 1e-12);

    s.cash = 5000;
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'short', 1000, 1);
    asset(s, 'SLOP').price = 80;
    const sum = closePosition(s, s.positions[0].id, 'manual');
    const nsItem = sum.items.find(x => x.id === 'nakedshort');
    assert.ok(nsItem);
    assert.ok(Math.abs(nsItem.pct - 0.4) < 1e-12);
    assert.ok(Math.abs(s.stats.boonEarned.nakedshort - sum.basePnl * 0.4) < 1e-9);
  });

  it('implements Ponzi License (ponzi): +12% daily cash inflows and +40% debt interest', () => {
    const s = makeRun({ archetype: 'whistleblower' });
    s.boons.ponzi = 1;
    assert.ok(Math.abs(interestRate(s) - ACTS[0].rate * 1.4) < 1e-12);

    s.cash = 1000;
    s.debt = 10_000;
    s.t += TICKS_PER_DAY;
    onNewDay(s);
    assert.ok(Math.abs(s.debt - 10_000 * (1 + ACTS[0].rate * 1.4)) < 1e-6);
    assert.ok(Math.abs(s.cash - 1120) < 1e-6);
    assert.ok(Math.abs(s.stats.boonEarned.ponzi - 120) < 1e-6);

    // No ponzi inflows after winning
    s.won = true;
    const cashWon = s.cash;
    s.t += TICKS_PER_DAY;
    onNewDay(s);
    assert.equal(s.cash, cashWon);
  });

  it('implements Illegal Wiretap (wiretap): +12 ticks rumor lead, +20% accuracy, source intel, and +2 strikes', () => {
    const s = makeRun({ archetype: 'bear' }); // insider = 0, sourceIntel = false
    assert.equal(hasSourceIntel(s), false);
    assert.equal(sourceAccuracy(s, 'chad'), null);

    s.boons.wiretap = 1;
    assert.equal(hasSourceIntel(s), true);
    assert.ok(Math.abs(sourceAccuracy(s, 'chad') - (1 - (SOURCES.chad.fake - 0.2))) < 1e-9);

    s.events = [
      { id: 1, fireAt: 12, type: 'pump', sym: 'SLOP', text: 'early', fake: false, conf: 0.7, src: 'chad' },
      { id: 2, fireAt: 13, type: 'pump', sym: 'GRUG', text: 'too far', fake: false, conf: 0.7, src: 'chad' },
    ];
    const ws = visibleWhispers(s);
    assert.equal(ws.length, 1);
    assert.equal(ws[0].id, 1);

    // Missing payment adds +2 strikes (killing at maxStrikes = 3 after 1 -> 3 or 0 -> 2)
    s.cash = 0;
    s.t = (s.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(s);
    assert.equal(s.strikes, 2);
    assert.equal(s.over, false);

    s.cash = 0;
    s.t = (s.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(s);
    assert.equal(s.strikes, 4);
    assert.equal(s.over, true);
  });

  it('implements Diamond Hands Curse (diamondhands): +35% hold bonus >=25t and <15t losing close lock', () => {
    const s = makeRun({ archetype: 'whistleblower' });
    s.cash = 10_000;
    s.skills.leverage = 2;
    s.boons.diamondhands = 1;
    asset(s, 'SLOP').price = 100;

    openPosition(s, 'SLOP', 'long', 1000, 2);
    const pid = s.positions[0].id;

    // Losing at t=5 (<15 ticks): manual close blocked, lock countdown = 10
    s.t = 5;
    asset(s, 'SLOP').price = 90;
    assert.equal(diamondLockTicks(s, s.positions[0]), 10);
    const blocked = closePosition(s, pid, 'manual');
    assert.deepEqual(blocked, { blocked: true, reason: 'diamondhands', ticksLeft: 10, id: pid, sym: 'SLOP' });
    assert.equal(s.positions.length, 1);
    assert.equal(closeAll(s), 1);
    assert.equal(s.positions.length, 1);

    // Winning at t=5 (<15 ticks): manual close allowed
    asset(s, 'SLOP').price = 110;
    assert.equal(diamondLockTicks(s, s.positions[0]), 0);
    const winEarly = closePosition(s, pid, 'manual');
    assert.ok(!winEarly.blocked);
    assert.equal(winEarly.items.some(x => x.id === 'diamondhands'), false);

    // Losing at t=5 (<15 ticks): forced liquidation NEVER blocked
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 500, 5);
    s.t = 8;
    asset(s, 'SLOP').price = 75;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.liquidations, 1);

    // Held >=25 ticks on winning close: +35% diamondhands bonus
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 1000, 1);
    s.t += 25;
    asset(s, 'SLOP').price = 120;
    const heldWin = closePosition(s, s.positions[0].id, 'manual');
    const dhItem = heldWin.items.find(x => x.id === 'diamondhands');
    assert.ok(dhItem);
    assert.ok(Math.abs(dhItem.pct - 0.35) < 1e-12);
    assert.ok(Math.abs(s.stats.boonEarned.diamondhands - heldWin.basePnl * 0.35) < 1e-9);
  });

  it('implements Margin Pact (bloodpact): +2 leverage tiers, -120% liq floor, and 20% liquidation debt penalty', () => {
    const s = makeRun({ archetype: 'bear' }); // 0 leverage skill
    assert.deepEqual(leverageOptions(s), [1]);
    s.boons.bloodpact = 1;
    assert.deepEqual(leverageOptions(s), [1, 2, 5]);
    s.boss = { act: 4 }; // levCap = 5 respected
    assert.deepEqual(leverageOptions(s), [1, 2, 5]);
    s.boss = null;

    assert.ok(Math.abs(bailFloor(s) - (-0.2)) < 1e-12);
    assert.ok(Math.abs(lossAllowed(s) - 1.2) < 1e-12);

    // Seatbelt takes precedence over bloodpact's -120% floor
    s.skills.seatbelt = 1;
    assert.equal(bailFloor(s), 0.4);
    assert.equal(lossAllowed(s), 0.6);
    s.skills.seatbelt = 0;

    s.cash = 5000;
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 500, 5); // qty = 25; liq price = 100 - 600/25 = 76
    const p = s.positions[0];
    assert.ok(Math.abs(liquidationPrice(s, p) - 76) < 1e-9);

    // At -104% (price = 79.2, v = -20): survives!
    asset(s, 'SLOP').price = 79.2;
    checkLiquidations(s);
    assert.equal(s.positions.length, 1);

    // At -120% (price = 76, v = -100): liquidates + 20% margin (100) penalty debt
    const debtBefore = s.debt;
    asset(s, 'SLOP').price = 76;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.liquidations, 1);
    assert.ok(Math.abs((s.debt - debtBefore) - 100) < 1e-9);
    assert.ok(Math.abs(s.stats.boonEarned.bloodpact - (-100)) < 1e-9);
  });

  it('implements Shell Company (insiderkickback): 0% fees, 12% profit tax, and preserves freeday', () => {
    const s = makeRun({ archetype: 'degen' }); // normal fee = 1.15%
    s.boons.insiderkickback = 1;
    s.boons.freeday = 1;
    s.cash = 2000;
    assert.equal(feeRate(s, 'long'), 0);
    assert.equal(feeRate(s, 'short'), 0);

    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 1000, 1);
    // freeday NOT consumed because fees are already 0%
    assert.equal(s.daily.freeUsed, false);
    assert.equal(s.cash, 1000);

    asset(s, 'SLOP').price = 150;
    const sum = closePosition(s, s.positions[0].id, 'manual');
    const taxItem = sum.items.find(x => x.id === 'insiderkickback');
    assert.ok(taxItem);
    assert.ok(Math.abs(taxItem.pct - (-0.12)) < 1e-12);
    assert.ok(Math.abs(sum.finalPnl - sum.basePnl * 0.88) < 1e-9);
    // Saved open fee (1000 * 0.0115 = 11.5) + saved close fee (1500 * 0.0115 = 17.25) - 12% tax (60)
    const expectedNet = 11.5 + 17.25 - 500 * 0.12;
    assert.ok(Math.abs(s.stats.boonEarned.insiderkickback - expectedNet) < 1e-9);
  });

  it('implements All-In Mentality (doubleornothing): >=75% cash grants +30% profit, liq wipes 25% remaining cash', () => {
    const s = makeRun({ archetype: 'whistleblower' });
    s.boons.doubleornothing = 1;
    s.skills.leverage = 1;
    s.cash = 1000;
    asset(s, 'SLOP').price = 100;

    // < 75% cash does NOT flag allIn
    openPosition(s, 'SLOP', 'long', 500, 1);
    assert.equal(Boolean(s.positions[0].allIn), false);
    asset(s, 'SLOP').price = 120;
    const smallWin = closePosition(s, s.positions[0].id, 'manual');
    assert.equal(smallWin.items.some(x => x.id === 'doubleornothing'), false);

    // >= 75% cash sets allIn = true and grants +30% profit
    s.cash = 1000;
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 800, 2);
    assert.equal(s.positions[0].allIn, true);
    asset(s, 'SLOP').price = 125;
    const bigWin = closePosition(s, s.positions[0].id, 'manual');
    const donItem = bigWin.items.find(x => x.id === 'doubleornothing');
    assert.ok(donItem);
    assert.ok(Math.abs(donItem.pct - 0.30) < 1e-12);

    // Liquidation wipes 25% of remaining cash
    s.cash = 1000;
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 200, 2); // remaining cash = 1000 - 200 - 4 = 796
    const cashBeforeLiq = s.cash;
    asset(s, 'SLOP').price = 40;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.ok(Math.abs(s.cash - cashBeforeLiq * 0.75) < 1e-9);
    assert.ok(Math.abs(tradeSummaries[tradeSummaries.length - 1].wipedCash - cashBeforeLiq * 0.25) < 1e-9);
    assert.ok(s.cash >= 0);
  });

  it('integrates #5 cursed boons & synergy receipts with #6 partialClosePosition, flipPosition, and TP/SL', () => {
    const s = makeRun({ archetype: 'whistleblower' });
    s.cash = 1000;
    s.skills.leverage = 2;
    s.skills.short = 1;
    s.boons.diamondhands = 1;
    s.boons.doubleornothing = 1;
    asset(s, 'SLOP').price = 100;

    // Open >= 75% cash with TP/SL
    openPosition(s, 'SLOP', 'long', 800, 2, { tpPct: 1, slPct: 0.5 });
    const pos = s.positions[0];
    assert.equal(pos.allIn, true);
    assert.equal(pos.openedAt, 0);

    // Losing at t=5 (<15 ticks): partialClosePosition and flipPosition are BOTH blocked by diamondhands
    s.t = 5;
    asset(s, 'SLOP').price = 90;
    const partBlocked = partialClosePosition(s, pos.id, 0.5);
    assert.deepEqual(partBlocked, { blocked: true, reason: 'diamondhands', ticksLeft: 10, id: pos.id, sym: 'SLOP' });
    const flipBlocked = flipPosition(s, pos.id);
    assert.deepEqual(flipBlocked, { blocked: true, reason: 'diamondhands', ticksLeft: 10, id: pos.id, sym: 'SLOP' });
    assert.equal(s.positions.length, 1);
    assert.equal(pos.margin, 800);

    // Held >= 25 ticks & winning: partialClosePosition emits synergy breakdown, preserves openedAt/allIn & TP/SL, and updates boonEarned
    s.t = 25;
    asset(s, 'SLOP').price = 130;
    tradeSummaries.length = 0;
    assert.equal(partialClosePosition(s, pos.id, 0.5), null);
    assert.equal(s.positions.length, 1);
    assert.equal(pos.margin, 400);
    assert.equal(pos.openedAt, 0);
    assert.equal(pos.allIn, true);
    assert.equal(pos.tpPrice, 150);
    assert.equal(tradeSummaries.length, 1);
    assert.equal(tradeSummaries[0].reason, 'partial');
    assert.deepEqual(tradeSummaries[0].items.map(x => x.id), ['diamondhands', 'doubleornothing']);
    assert.ok(s.stats.boonEarned.diamondhands > 0);
    assert.ok(s.stats.boonEarned.doubleornothing > 0);

    // Flip winning remaining slice: closes long with synergy breakdown and opens short
    tradeSummaries.length = 0;
    assert.equal(flipPosition(s, pos.id), null);
    assert.equal(tradeSummaries.length, 1);
    assert.equal(s.positions.length, 1);
    assert.equal(s.positions[0].side, 'short');
    assert.equal(s.positions[0].lev, 2);

    // TP trigger with synergy boon emits tradeClosed + preserves TP toast
    s.boons.carry = 1;
    s.positions[0].tpPrice = 110;
    asset(s, 'SLOP').price = 105;
    tradeSummaries.length = 0;
    toasts.length = 0;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(tradeSummaries.length, 1);
    assert.equal(tradeSummaries[0].reason, 'tp');
    assert.ok(tradeSummaries[0].items.some(x => x.id === 'carry'));
    assert.ok(toasts.some(t => t.tone === 'good' && t.msg.startsWith('🎯 Take-profit hit on $SLOP:')));
  });
});
