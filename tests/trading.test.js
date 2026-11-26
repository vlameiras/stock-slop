import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage } from './helpers.js';
import { ACTS, FEE_STEPS, MODIFIERS } from '../public/js/data.js';
import { asset, posValue } from '../public/js/state.js';
import { bus } from '../public/js/util.js';
import {
  canShort,
  checkLiquidations,
  closePosition,
  feeRate,
  flipPosition,
  leverageOptions,
  liquidationPrice,
  maxMargin,
  openFee,
  openPosition,
  partialClosePosition,
  shortBanned,
  tpSlPrices,
  trailingStopPrice,
} from '../public/js/trading.js';

let capturedToasts = [];
bus.on('toast', t => capturedToasts.push(t));

describe('Trading math, guard rails, liquidations, and trading boons', () => {
  beforeEach(() => {
    resetStorage();
    capturedToasts = [];
  });

  it('computes feeRate across skill ranks, modifiers, and Boss 2 Fee Hike', () => {
    const s = makeRun(); // default archetype is degen (+15% fees)
    for (let rank = 0; rank < FEE_STEPS.length; rank++) {
      s.skills.fees = rank;
      assert.ok(Math.abs(feeRate(s) - FEE_STEPS[rank] * 1.15) < 1e-12);
    }
    s.skills.fees = 0;
    s.modifier = 'bull';
    const bullMod = MODIFIERS.find(m => m.id === 'bull');
    assert.ok(Math.abs(feeRate(s) - FEE_STEPS[0] * bullMod.feeMul * 1.15) < 1e-12);
    s.modifier = null;
    s.boss = { act: 2 };
    assert.ok(Math.abs(feeRate(s) - FEE_STEPS[0] * 3 * 1.15) < 1e-12);
  });

  it('computes leverageOptions across skill ranks, marginmate, and Boss 4 levCap', () => {
    const s = makeRun({ archetype: 'bear' });
    assert.deepEqual(leverageOptions(s), [1]);
    s.skills.leverage = 2;
    assert.deepEqual(leverageOptions(s), [1, 2, 5]);
    s.boons.marginmate = 1;
    assert.deepEqual(leverageOptions(s), [1, 2, 5, 10]);
    s.skills.leverage = 4;
    assert.deepEqual(leverageOptions(s), [1, 2, 5, 10, 25]);
    s.boss = { act: 4 };
    assert.deepEqual(leverageOptions(s), [1, 2, 5]);
  });

  it('enforces openPosition guard rails (unknown asset, short lock/ban, bearpass, leverage cap, cash)', () => {
    const s = makeRun();
    s.cash = 1000;

    assert.equal(openPosition(s, 'NOPE', 'long', 100, 1), 'Unknown asset');
    assert.equal(canShort(s), false);
    assert.equal(openPosition(s, 'SLOP', 'short', 100, 1), 'Short selling is locked');

    s.boons.bearpass = 1;
    assert.equal(canShort(s), true);
    assert.equal(openPosition(s, 'SLOP', 'short', 100, 1), null);

    s.skills.short = 1;
    s.boss = { act: 3 };
    assert.equal(shortBanned(s), true);
    assert.equal(openPosition(s, 'SLOP', 'short', 100, 1), 'Short selling is banned this week');
    s.boss = null;

    assert.equal(openPosition(s, 'SLOP', 'long', 100, 5), 'Leverage locked');
    s.skills.leverage = 4;
    s.boss = { act: 4 };
    assert.equal(openPosition(s, 'SLOP', 'long', 100, 10), 'Leverage locked');
    s.boss = null;

    assert.equal(openPosition(s, 'SLOP', 'long', 0, 1), 'Enter an amount');
    assert.equal(openPosition(s, 'SLOP', 'long', -50, 1), 'Enter an amount');
    assert.equal(openPosition(s, 'SLOP', 'long', 1000, 1), 'Not enough cash');
  });

  it('opens a position, deducts margin + fee, tracks stats, and computes liquidationPrice', () => {
    const s = makeRun();
    s.cash = 2000;
    s.skills.leverage = 2;
    s.skills.short = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    const err = openPosition(s, 'SLOP', 'long', 500, 5);
    assert.equal(err, null);
    const expectedFee = 500 * 5 * FEE_STEPS[0] * 1.15;
    assert.ok(Math.abs(s.cash - (2000 - 500 - expectedFee)) < 1e-9);
    assert.equal(s.positions.length, 1);
    assert.equal(s.stats.trades, 1);
    assert.ok(Math.abs(s.xp - 3 * 1.15) < 1e-9);

    const pLong = s.positions[0];
    assert.equal(pLong.qty, 25);
    // Long liq price at 100% loss: 100 - 500 / 25 = 80
    assert.ok(Math.abs(liquidationPrice(s, pLong) - 80) < 1e-9);

    s.skills.seatbelt = 1;
    // With seatbelt (40% bail floor, 60% loss allowed): 100 - (500 * 0.6) / 25 = 88
    assert.ok(Math.abs(liquidationPrice(s, pLong) - 88) < 1e-9);

    s.skills.seatbelt = 0;
    assert.equal(openPosition(s, 'SLOP', 'short', 500, 5), null);
    const pShort = s.positions[1];
    assert.ok(Math.abs(liquidationPrice(s, pShort) - 120) < 1e-9);
  });

  it('handles Comp Account (freeday) free first trade and maxMargin cleanly', () => {
    const s = makeRun();
    s.cash = 1000;
    s.skills.leverage = 1;

    // Standard maxMargin (degen feeRate = 0.0115)
    assert.ok(Math.abs(maxMargin(s, 2) - 1000 / (1 + 2 * FEE_STEPS[0] * 1.15)) < 1e-9);

    // Comp Account active and unused
    s.boons.freeday = 1;
    assert.equal(openFee(s, 500, 2), 0);
    const m = maxMargin(s, 2);
    assert.ok(m >= 1000 / (1 + 2 * feeRate(s)) - 1e-9 && m <= 1000 + 1e-9);
    assert.equal(openPosition(s, 'SLOP', 'long', m, 2), null);
    assert.equal(s.daily.freeUsed, true);

    // Explicit $500 trade test on fresh day
    const s2 = makeRun();
    s2.cash = 1000;
    s2.skills.leverage = 1;
    s2.boons.freeday = 1;
    assert.equal(openPosition(s2, 'SLOP', 'long', 500, 2), null);
    assert.equal(s2.cash, 500);
    assert.equal(s2.daily.freeUsed, true);
    assert.ok(openFee(s2, 200, 2) > 0);
  });

  it('closes manual profits and losses accurately', () => {
    const s = makeRun();
    s.cash = 2000;
    s.skills.leverage = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    openPosition(s, 'SLOP', 'long', 500, 2); // qty = 10, degen feeRate = 0.0115
    a.price = 150; // value = 500 + 10*50 = 1000, close fee = 10*150*0.0115 = 17.25 -> payout = 982.75
    const cashBeforeClose = s.cash;
    closePosition(s, s.positions[0].id, 'manual');
    assert.equal(s.positions.length, 0);
    assert.ok(Math.abs(s.cash - (cashBeforeClose + 982.75)) < 1e-9);
    assert.ok(Math.abs(s.stats.realized - 482.75) < 1e-9);
    assert.equal(s.stats.wins, 1);
    assert.ok(Math.abs(s.stats.biggestWin - 482.75) < 1e-9);

    // Manual loss
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 500, 2); // qty = 10
    a.price = 80; // value = 500 - 200 = 300, close fee = 10*80*0.0115 = 9.2 -> payout = 290.8 -> pnl = -209.2
    closePosition(s, s.positions[0].id, 'manual');
    assert.equal(s.stats.losses, 1);
    assert.ok(Math.abs(s.stats.realized - (482.75 - 209.2)) < 1e-9);
  });

  it('liquidates positions at zero when unshielded (long and short)', () => {
    const s = makeRun();
    s.cash = 5000;
    s.skills.leverage = 2;
    s.skills.short = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    openPosition(s, 'SLOP', 'long', 500, 5);
    a.price = 79; // v < 0
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.liquidations, 1);
    assert.equal(s.stats.losses, 1);

    a.price = 100;
    const cashBefore = s.cash;
    openPosition(s, 'SLOP', 'short', 500, 5);
    const cashAfterOpen = s.cash;
    assert.ok(cashAfterOpen < cashBefore);
    a.price = 121; // v < 0
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.cash, cashAfterOpen);
    assert.equal(s.stats.liquidations, 2);
  });

  it('triggers Seatbelt bailout at -60% without incrementing liquidations', () => {
    const s = makeRun();
    s.cash = 2000;
    s.skills.leverage = 2;
    s.skills.seatbelt = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    openPosition(s, 'SLOP', 'long', 500, 5); // qty = 25
    const cashAfterOpen = s.cash;
    a.price = 88; // v = 500 + 25 * (-12) = 200 = 0.4 * 500
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.liquidations, 0);
    assert.equal(s.stats.losses, 1);
    const closeFee = 25 * 88 * FEE_STEPS[0] * 1.15;
    assert.ok(Math.abs(s.cash - (cashAfterOpen + (200 - closeFee))) < 1e-9);
  });

  it('arms Trailing Stop at +50% and closes on -25% giveback from peak', () => {
    const s = makeRun();
    s.cash = 2000;
    s.skills.leverage = 1;
    s.boons.trailing = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    openPosition(s, 'SLOP', 'long', 500, 2); // qty = 10, margin = 500
    // Below +50% arm (peak 700 < 750) then drop to 500: should NOT trigger
    a.price = 120; // v = 700
    checkLiquidations(s);
    assert.equal(s.positions.length, 1);
    a.price = 100; // v = 500 <= 0.75 * 700, but peak < 750
    checkLiquidations(s);
    assert.equal(s.positions.length, 1);

    // Arm at 2.0 * margin = 1000
    a.price = 150; // v = 1000
    checkLiquidations(s);
    assert.equal(s.positions.length, 1);

    // Stay open above 0.75 * 1000 = 750
    a.price = 130; // v = 800
    checkLiquidations(s);
    assert.equal(s.positions.length, 1);

    // Trigger at <= 750
    a.price = 125; // v = 750
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.wins, 1);
  });

  it('uses Second Wind 50% rescue once and liquidates to $0 next time', () => {
    const s = makeRun();
    s.cash = 3000;
    s.skills.leverage = 2;
    s.boons.secondwind = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    openPosition(s, 'SLOP', 'long', 500, 5);
    const cashAfterFirst = s.cash;
    a.price = 70; // v <= 0
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.boons.secondwind, 0);
    assert.equal(s.cash, cashAfterFirst + 250);
    assert.equal(s.stats.liquidations, 1);
    assert.equal(s.stats.losses, 1);

    a.price = 100;
    openPosition(s, 'SLOP', 'long', 500, 5);
    const cashAfterSecond = s.cash;
    a.price = 70;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.cash, cashAfterSecond);
    assert.equal(s.stats.liquidations, 2);
  });

  it('applies Rug Surfer long 50% bailout and short +50% profit bonus', () => {
    const s = makeRun();
    s.cash = 3000;
    s.skills.leverage = 1;
    s.skills.short = 1;
    s.boons.rugsurfer = 1;
    const m = asset(s, 'MOONPUP');
    m.price = 10;

    // Long rugged -> 50% bailout, no liquidation increment
    openPosition(s, 'MOONPUP', 'long', 400, 2);
    const cashAfterLong = s.cash;
    s.positions[0].rugged = true;
    m.price = 1;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.cash, cashAfterLong + 200);
    assert.equal(s.stats.liquidations, 0);
    assert.equal(s.stats.losses, 1);

    // Short rugged -> +50% bonus over base profit
    const sNoRug = makeRun();
    for (const run of [s, sNoRug]) {
      run.cash = 3000;
      run.skills.leverage = 1;
      run.skills.short = 1;
      asset(run, 'MOONPUP').price = 10;
      openPosition(run, 'MOONPUP', 'short', 400, 2);
      run.positions[0].rugged = true;
      asset(run, 'MOONPUP').price = 2;
      closePosition(run, run.positions[0].id, 'manual');
    }
    const basePnl = sNoRug.stats.realized;
    assert.ok(basePnl > 0);
    const expectedBonusPnl = basePnl * 1.5;
    assert.ok(Math.abs((s.stats.realized - -200) - expectedBonusPnl) < 1e-6);
  });

  it('applies Crisis Profiteer (vulture) and Blood in the Water (bloodmoney) profit multipliers', () => {
    const base = makeRun();
    const vultureNormal = makeRun();
    const vulturePanic = makeRun();
    const vultureShort = makeRun();
    const blood0 = makeRun();
    const blood2 = makeRun();

    for (const r of [base, vultureNormal, vulturePanic, vultureShort, blood0, blood2]) {
      r.cash = 2000;
      r.skills.leverage = 1;
      r.skills.short = 1;
      asset(r, 'SLOP').price = 100;
    }
    vultureNormal.boons.vulture = 1;
    vulturePanic.boons.vulture = 1;
    vulturePanic.mood = { name: 'panic', ticks: 50 };
    vultureShort.boons.vulture = 1;
    blood0.boons.bloodmoney = 1;
    blood0.strikes = 0;
    blood2.boons.bloodmoney = 1;
    blood2.strikes = 2;

    for (const r of [base, vultureNormal, vulturePanic, blood0, blood2]) {
      openPosition(r, 'SLOP', 'long', 500, 2);
      asset(r, 'SLOP').price = 120;
      closePosition(r, r.positions[0].id, 'manual');
    }

    const basePnl = base.stats.realized;
    assert.ok(Math.abs(vultureNormal.stats.realized - basePnl) < 1e-9);
    assert.ok(Math.abs(vulturePanic.stats.realized - basePnl * 1.2) < 1e-9);
    assert.ok(Math.abs(blood0.stats.realized - basePnl) < 1e-9);
    assert.ok(Math.abs(blood2.stats.realized - basePnl * 1.3) < 1e-9);

    // Short under vulture in normal mood
    const baseShort = makeRun();
    baseShort.cash = 2000;
    baseShort.skills.leverage = 1;
    baseShort.skills.short = 1;
    asset(baseShort, 'SLOP').price = 100;
    openPosition(baseShort, 'SLOP', 'short', 500, 2);
    openPosition(vultureShort, 'SLOP', 'short', 500, 2);
    asset(baseShort, 'SLOP').price = 80;
    asset(vultureShort, 'SLOP').price = 80;
    closePosition(baseShort, baseShort.positions[0].id, 'manual');
    closePosition(vultureShort, vultureShort.positions[0].id, 'manual');
    assert.ok(Math.abs(vultureShort.stats.realized - baseShort.stats.realized * 1.2) < 1e-9);
  });

  it('applies Loss Harvester (taxwriteoff) on losing trades to shave debt and grant XP', () => {
    const s = makeRun();
    s.cash = 5000;
    s.skills.leverage = 1;
    s.boons.taxwriteoff = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    openPosition(s, 'SLOP', 'long', 1000, 2); // qty = 20, xp = 3
    const debtBefore = s.debt;
    const xpBefore = s.xp;
    a.price = 75; // value = 500, close fee = 20*75*0.01 = 15, payout = 485 -> loss = 515
    closePosition(s, s.positions[0].id, 'manual');

    const loss = -s.stats.realized;
    assert.ok(loss > 0);
    const expectedCut = Math.min(Math.max(0, debtBefore - 1), loss * 0.05);
    assert.ok(Math.abs((debtBefore - s.debt) - expectedCut) < 1e-6);
    const expectedHarvestXP = Math.min(20, Math.max(2, Math.round((loss / ACTS[0].debt) * 90)));
    assert.ok(Math.abs((s.xp - xpBefore) - (expectedHarvestXP + 1.15)) < 1e-9);

    // Debt clamp >= 1 when debt is small
    const sSmall = makeRun();
    sSmall.cash = 5000;
    sSmall.debt = 5;
    sSmall.boons.taxwriteoff = 1;
    asset(sSmall, 'SLOP').price = 100;
    openPosition(sSmall, 'SLOP', 'long', 1000, 1);
    asset(sSmall, 'SLOP').price = 50;
    closePosition(sSmall, sSmall.positions[0].id, 'manual');
    assert.equal(sSmall.debt, 1);
  });

  it('applies whale profit taper only above 0.30 * act.debt exposure and fires firstShort/firstWin once', () => {
    // Oversized whale position in Act 2 gets dampened positive PnL while preserving boon advantage
    const sNoBoon = makeRun();
    const sCarry = makeRun();
    for (const r of [sNoBoon, sCarry]) {
      r.actIdx = 1;
      r.debt = ACTS[1].debt;
      r.cash = ACTS[1].debt * 5;
      r.skills.leverage = 3; // 10x
      asset(r, 'SLOP').price = 100;
    }
    sCarry.boons.carry = 2; // +16%

    const whaleMargin = ACTS[1].debt * 0.5; // exposure = 5.0 * debt (> 0.30 * debt whaleCap)
    openPosition(sNoBoon, 'SLOP', 'long', whaleMargin, 10);
    openPosition(sCarry, 'SLOP', 'long', whaleMargin, 10);
    asset(sNoBoon, 'SLOP').price = 120;
    asset(sCarry, 'SLOP').price = 120;
    closePosition(sNoBoon, sNoBoon.positions[0].id, 'manual');
    closePosition(sCarry, sCarry.positions[0].id, 'manual');

    // Undampened gross pnl at 10x +20% move = ~2.0 * margin - fees
    assert.ok(sNoBoon.stats.realized > 0, 'whale profit stays positive');
    assert.ok(sNoBoon.stats.realized < whaleMargin * 1.5, 'whale profit should be tapered below untapered ~1.76x margin');
    assert.ok(sCarry.stats.realized > sNoBoon.stats.realized, 'boon multiplier still outperforms no-boon on whale trades');

    // firstShort and firstWin milestones fire once each
    const ms = makeRun();
    ms.cash = 5000;
    ms.skills.short = 1;
    asset(ms, 'SLOP').price = 100;
    openPosition(ms, 'SLOP', 'short', 100, 1);
    assert.equal(ms.milestones.firstShort, true);
    const lvl1 = ms.level;
    const xp1 = ms.xp;
    openPosition(ms, 'SLOP', 'short', 100, 1);
    // Second short only adds +3 open XP, not +15 milestone XP
    assert.equal(ms.level, lvl1);
    assert.equal(ms.xp - xp1, 3);

    asset(ms, 'SLOP').price = 80;
    closePosition(ms, ms.positions[0].id, 'manual');
    assert.equal(ms.milestones.firstWin, true);
  });

  it('computes tpSlPrices ROI-% math and guards non-positive/non-finite levels including 1x short +100% TP', () => {
    const long5 = tpSlPrices(100, 'long', 5, 0.5, 0.2);
    assert.ok(Math.abs(long5.tpPrice - 110) < 1e-9);
    assert.ok(Math.abs(long5.slPrice - 96) < 1e-9);

    const short5 = tpSlPrices(100, 'short', 5, 0.5, 0.2);
    assert.ok(Math.abs(short5.tpPrice - 90) < 1e-9);
    assert.ok(Math.abs(short5.slPrice - 104) < 1e-9);

    // 1x short +100% TP would require price <= $0 and must be omitted
    const short1x100 = tpSlPrices(100, 'short', 1, 1, 0.5);
    assert.equal(short1x100.tpPrice, undefined);
    assert.ok(Math.abs(short1x100.slPrice - 150) < 1e-9);

    // 1x long -100% SL would require price <= $0 and must be omitted
    const long1x100Sl = tpSlPrices(100, 'long', 1, 0.5, 1);
    assert.ok(Math.abs(long1x100Sl.tpPrice - 150) < 1e-9);
    assert.equal(long1x100Sl.slPrice, undefined);

    // Invalid / zero / negative inputs omitted
    const invalid = tpSlPrices(100, 'long', 2, 0, -0.2);
    assert.equal(invalid.tpPrice, undefined);
    assert.equal(invalid.slPrice, undefined);
    const nonFinite = tpSlPrices(100, 'long', 2, NaN, Infinity);
    assert.equal(nonFinite.tpPrice, undefined);
    assert.equal(nonFinite.slPrice, undefined);

    // 5-arg openPosition omits tpPrice/slPrice, 6-arg sets them
    const s = makeRun();
    s.cash = 5000;
    s.skills.leverage = 2;
    s.skills.short = 1;
    asset(s, 'SLOP').price = 100;
    assert.equal(openPosition(s, 'SLOP', 'long', 500, 5), null);
    assert.equal('tpPrice' in s.positions[0], false);
    assert.equal('slPrice' in s.positions[0], false);

    assert.equal(openPosition(s, 'SLOP', 'short', 500, 1, { tpPct: 1, slPct: 0.35 }), null);
    assert.equal('tpPrice' in s.positions[1], false);
    assert.ok(Math.abs(s.positions[1].slPrice - 135) < 1e-9);

    assert.equal(openPosition(s, 'SLOP', 'long', 500, 5, { tpPrice: 123, slPrice: 91 }), null);
    assert.equal(s.positions[2].tpPrice, 123);
    assert.equal(s.positions[2].slPrice, 91);
  });

  it('executes TP/SL on long & short with fees, boons, Loss Harvester, and dedicated toasts', () => {
    const s = makeRun({ archetype: 'influencer' }); // fee-neutral archetype
    s.cash = 5000;
    s.skills.leverage = 2;
    s.skills.short = 1;
    s.boons.carry = 1;
    s.boons.taxwriteoff = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    // Long TP (+50% ROI at 5x -> price 110)
    openPosition(s, 'SLOP', 'long', 500, 5, { tpPct: 0.5, slPct: 0.2 });
    const cashAfterLongOpen = s.cash;
    capturedToasts = [];
    a.price = 110;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.wins, 1);
    const grossLongPnl = 250 - 25 * 110 * FEE_STEPS[0];
    const expectedLongPnl = grossLongPnl * 1.08;
    assert.ok(Math.abs(s.cash - (cashAfterLongOpen + 500 + expectedLongPnl)) < 1e-6);
    assert.ok(capturedToasts.some(t => t.tone === 'good' && t.msg.startsWith('🎯 Take-profit hit on $SLOP:')));

    // Short TP (+50% ROI at 5x -> price 90)
    a.price = 100;
    openPosition(s, 'SLOP', 'short', 500, 5, { tpPct: 0.5, slPct: 0.2 });
    capturedToasts = [];
    a.price = 90;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.wins, 2);
    assert.ok(capturedToasts.some(t => t.tone === 'good' && t.msg.startsWith('🎯 Take-profit hit on $SLOP:')));

    // Short SL (-20% ROI at 5x -> price 104) + Loss Harvester debt shave
    a.price = 100;
    const debtBefore = s.debt;
    openPosition(s, 'SLOP', 'short', 500, 5, { tpPct: 0.5, slPct: 0.2 });
    capturedToasts = [];
    a.price = 104;
    checkLiquidations(s);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.losses, 1);
    assert.ok(s.debt < debtBefore);
    assert.ok(capturedToasts.some(t => t.tone === 'bad' && t.msg.startsWith('🛑 Stop-loss triggered on $SLOP:')));

    // Legacy position without tpPrice/slPrice remains unaffected
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 500, 2);
    delete s.positions[0].tpPrice;
    delete s.positions[0].slPrice;
    a.price = 130;
    checkLiquidations(s);
    assert.equal(s.positions.length, 1);
  });

  it('enforces exact deterministic checkLiquidations priority: Rug Surfer -> Trailing Stop -> TP -> SL -> Seatbelt -> Liquidation/Second Wind', () => {
    // 1. Rug Surfer > Trailing Stop & SL
    const s1 = makeRun();
    s1.cash = 5000;
    s1.skills.leverage = 1;
    s1.boons.rugsurfer = 1;
    s1.boons.trailing = 1;
    const m1 = asset(s1, 'MOONPUP');
    m1.price = 100;
    openPosition(s1, 'MOONPUP', 'long', 400, 2, { slPct: 0.5 });
    s1.positions[0].peak = 800; // armed trail
    s1.positions[0].rugged = true;
    const cash1 = s1.cash;
    m1.price = 50; // triggers trail, SL, and rugsurf
    checkLiquidations(s1);
    assert.equal(s1.positions.length, 0);
    assert.equal(s1.cash, cash1 + 200); // rugsurf 50% bailout

    // 2. Trailing Stop > TP & SL
    const s2 = makeRun();
    s2.cash = 5000;
    s2.skills.leverage = 1;
    s2.boons.trailing = 1;
    asset(s2, 'SLOP').price = 100;
    openPosition(s2, 'SLOP', 'long', 500, 2, { tpPrice: 125, slPrice: 125 });
    s2.positions[0].peak = 1000; // armed; 0.75 * 1000 = 750 at price 125
    capturedToasts = [];
    asset(s2, 'SLOP').price = 125;
    checkLiquidations(s2);
    assert.equal(s2.positions.length, 0);
    assert.ok(capturedToasts.some(t => t.msg.includes('Trailing stop')));

    // 3. TP > SL
    const s3 = makeRun();
    s3.cash = 5000;
    s3.skills.leverage = 1;
    asset(s3, 'SLOP').price = 100;
    openPosition(s3, 'SLOP', 'long', 500, 2, { tpPrice: 110, slPrice: 115 });
    capturedToasts = [];
    asset(s3, 'SLOP').price = 112;
    checkLiquidations(s3);
    assert.equal(s3.positions.length, 0);
    assert.ok(capturedToasts.some(t => t.msg.startsWith('🎯 Take-profit hit')));

    // 4. SL > Seatbelt
    const s4 = makeRun();
    s4.cash = 5000;
    s4.skills.leverage = 2;
    s4.skills.seatbelt = 1;
    asset(s4, 'SLOP').price = 100;
    openPosition(s4, 'SLOP', 'long', 500, 5, { slPct: 0.5 }); // slPrice = 90; seatbelt = 88
    capturedToasts = [];
    asset(s4, 'SLOP').price = 87;
    checkLiquidations(s4);
    assert.equal(s4.positions.length, 0);
    assert.ok(capturedToasts.some(t => t.msg.startsWith('🛑 Stop-loss triggered')));

    // 5. SL > Second Wind / Liquidation (secondwind preserved!)
    const s5 = makeRun();
    s5.cash = 5000;
    s5.skills.leverage = 2;
    s5.boons.secondwind = 1;
    asset(s5, 'SLOP').price = 100;
    openPosition(s5, 'SLOP', 'long', 500, 5, { slPct: 0.5 }); // slPrice = 90
    capturedToasts = [];
    asset(s5, 'SLOP').price = 70; // v <= 0
    checkLiquidations(s5);
    assert.equal(s5.positions.length, 0);
    assert.equal(s5.boons.secondwind, 1);
    assert.equal(s5.stats.liquidations, 0);
    assert.ok(capturedToasts.some(t => t.msg.startsWith('🛑 Stop-loss triggered')));

    // 6. Seatbelt > Second Wind / Liquidation
    const s6 = makeRun();
    s6.cash = 5000;
    s6.skills.leverage = 2;
    s6.skills.seatbelt = 1;
    s6.boons.secondwind = 1;
    asset(s6, 'SLOP').price = 100;
    openPosition(s6, 'SLOP', 'long', 500, 5);
    capturedToasts = [];
    asset(s6, 'SLOP').price = 70; // v <= 0
    checkLiquidations(s6);
    assert.equal(s6.positions.length, 0);
    assert.equal(s6.boons.secondwind, 1);
    assert.equal(s6.stats.liquidations, 0);
    assert.ok(capturedToasts.some(t => t.msg.includes('Seatbelt')));
  });

  it('computes trailingStopPrice and partialClosePosition math with p.peak scaling and guards', () => {
    const s = makeRun({ archetype: 'influencer' }); // fee-neutral archetype
    s.cash = 5000;
    s.skills.leverage = 1;
    s.boons.carry = 1;
    s.boons.trailing = 1;
    const a = asset(s, 'SLOP');
    a.price = 100;

    // Invalid guards
    assert.equal(partialClosePosition(s, 999, 0.5), 'Position not found');
    openPosition(s, 'SLOP', 'long', 1000, 2, { tpPct: 1, slPct: 0.5 });
    const pos = s.positions[0];
    assert.equal(partialClosePosition(s, pos.id, 0), 'Invalid close fraction');
    assert.equal(partialClosePosition(s, pos.id, -0.5), 'Invalid close fraction');
    assert.equal(partialClosePosition(s, pos.id, 1.5), 'Invalid close fraction');
    assert.equal(partialClosePosition(s, pos.id, NaN), 'Invalid close fraction');

    // Unarmed peak (+40% -> peak 1400 < 1500): trailingStopPrice is null
    a.price = 120; // v = 1400
    checkLiquidations(s);
    assert.equal(trailingStopPrice(s, pos), null);

    // 50% partial close scales margin, qty, and peak proportionally; keeps wins/losses at 0; preserves TP/SL
    const cashBeforePartial = s.cash;
    const xpBefore = s.xp;
    capturedToasts = [];
    assert.equal(partialClosePosition(s, pos.id, 0.5), null);
    assert.equal(s.positions.length, 1);
    assert.equal(pos.margin, 500);
    assert.equal(pos.qty, 10);
    assert.equal(pos.peak, 700);
    assert.equal(pos.tpPrice, 150);
    assert.equal(pos.slPrice, 75);
    assert.equal(s.stats.wins, 0);
    assert.equal(s.stats.losses, 0);
    assert.ok(s.xp > xpBefore);
    // Remaining slice peak (700) is still < 1.5 * 500 (750), so NOT falsely armed!
    assert.equal(trailingStopPrice(s, pos), null);
    const closeFee = 10 * 120 * FEE_STEPS[0];
    const expectedPnl = (700 - closeFee - 500) * 1.08;
    assert.ok(Math.abs(s.cash - (cashBeforePartial + 500 + expectedPnl)) < 1e-6);
    assert.ok(Math.abs(s.stats.realized - expectedPnl) < 1e-6);
    assert.ok(Math.abs(s.stats.biggestWin - expectedPnl) < 1e-6);
    assert.ok(capturedToasts.some(t => t.tone === 'good' && t.msg.startsWith('✂️ Closed 50% of $SLOP:')));

    // Armed trailing stop: price moves up to 150 -> v = 500 + 10*50 = 1000 (2x margin), peak = 1000
    a.price = 150;
    // avoid triggering TP (150) during checkLiquidations by setting tpPrice higher for trail test
    pos.tpPrice = 200;
    checkLiquidations(s);
    const trailBefore = trailingStopPrice(s, pos);
    assert.ok(trailBefore !== null);
    assert.ok(Math.abs(posValue(pos, trailBefore) - pos.peak * 0.75) < 1e-6);

    // Partial close 50% while armed keeps exact trailingStopPrice!
    assert.equal(partialClosePosition(s, pos.id, 0.5), null);
    assert.equal(pos.margin, 250);
    assert.equal(pos.qty, 5);
    assert.equal(pos.peak, 500);
    assert.ok(Math.abs(trailingStopPrice(s, pos) - trailBefore) < 1e-9);

    // fraction = 1 closes position fully and records win
    assert.equal(partialClosePosition(s, pos.id, 1), null);
    assert.equal(s.positions.length, 0);
    assert.equal(s.stats.wins, 1);
  });

  it('flips positions cleanly with side legality, Boss 3 shortBan, Boss 4 levCap, freeday, and zero-proceeds guards', () => {
    const s = makeRun({ archetype: 'influencer' }); // fee-neutral archetype
    s.cash = 2000;
    s.skills.leverage = 2;
    const a = asset(s, 'SLOP');
    a.price = 100;

    assert.equal(flipPosition(s, 999), 'Position not found');

    // Long -> Short rejected when short is locked, without closing original Long
    openPosition(s, 'SLOP', 'long', 500, 5, { tpPct: 0.5, slPct: 0.2 });
    const cashLocked = s.cash;
    assert.equal(flipPosition(s, s.positions[0].id), 'Short selling is locked');
    assert.equal(s.positions.length, 1);
    assert.equal(s.positions[0].side, 'long');
    assert.equal(s.cash, cashLocked);

    // Long -> Short rejected during Boss 3 shortBan, without closing original Long
    s.skills.short = 1;
    s.boss = { act: 3 };
    assert.equal(flipPosition(s, s.positions[0].id), 'Short selling is banned this week');
    assert.equal(s.positions.length, 1);
    s.boss = null;

    // Long -> Short succeeds: reinvests exact close payout, clears TP/SL
    a.price = 110; // value = 500 + 25*10 = 750; close fee = 25*110*0.01 = 27.5; payout = 722.5
    const cashBeforeFlip = s.cash;
    const tradesBefore = s.stats.trades;
    assert.equal(flipPosition(s, s.positions[0].id), null);
    assert.equal(s.positions.length, 1);
    const flipped = s.positions[0];
    assert.equal(flipped.side, 'short');
    assert.equal(flipped.lev, 5);
    assert.equal('tpPrice' in flipped, false);
    assert.equal('slPrice' in flipped, false);
    assert.equal(s.stats.trades, tradesBefore + 1);
    const expectedPayout = 750 - 25 * 110 * FEE_STEPS[0];
    const expectedNewMargin = expectedPayout / (1 + 5 * FEE_STEPS[0]);
    assert.ok(Math.abs(flipped.margin - expectedNewMargin) < 1e-9);
    // Unrelated wallet cash untouched!
    assert.ok(Math.abs(s.cash - cashBeforeFlip) < 1e-6);

    // Short -> Long succeeds EVEN during Boss 3 shortBan!
    s.boss = { act: 3 };
    assert.equal(flipPosition(s, flipped.id), null);
    assert.equal(s.positions.length, 1);
    assert.equal(s.positions[0].side, 'long');
    s.boss = null;

    // Boss 4 levCap clamp: 25x position flips to 5x
    s.skills.leverage = 4;
    openPosition(s, 'SLOP', 'long', 200, 25);
    const pos25 = s.positions[s.positions.length - 1];
    s.boss = { act: 4 };
    assert.equal(flipPosition(s, pos25.id), null);
    const clampedPos = s.positions[s.positions.length - 1];
    assert.equal(clampedPos.side, 'short');
    assert.equal(clampedPos.lev, 5);
    s.boss = null;

    // Comp Account (freeday) makes flipped open free and sets freeUsed
    const sFree = makeRun({ archetype: 'influencer' }); // fee-neutral archetype
    sFree.cash = 1000;
    sFree.skills.leverage = 1;
    sFree.skills.short = 1;
    asset(sFree, 'SLOP').price = 100;
    openPosition(sFree, 'SLOP', 'long', 500, 2);
    sFree.boons.freeday = 1;
    sFree.daily.freeUsed = false;
    assert.equal(flipPosition(sFree, sFree.positions[0].id), null);
    assert.equal(sFree.daily.freeUsed, true);
    const closeProceeds = 500 - 10 * 100 * FEE_STEPS[0];
    assert.ok(Math.abs(sFree.positions[0].margin - closeProceeds) < 1e-9);

    // Zero/negative proceeds guard preserves original position
    const sZero = makeRun({ archetype: 'influencer' }); // fee-neutral archetype
    sZero.cash = 1000;
    sZero.skills.leverage = 2;
    sZero.skills.short = 1;
    const az = asset(sZero, 'SLOP');
    az.price = 100;
    openPosition(sZero, 'SLOP', 'long', 500, 5);
    az.price = 80; // v = 0, close fee > 0 -> estProceeds = 0
    assert.equal(flipPosition(sZero, sZero.positions[0].id), 'Not enough proceeds to flip');
    assert.equal(sZero.positions.length, 1);
    assert.equal(sZero.positions[0].side, 'long');
  });

  it('tracks winStreak and bestStreak across wins, break-even, losses, liquidations, rescues, rugsurf, blocked closes, and partials', () => {
    const s = makeRun({ archetype: 'influencer' });
    s.cash = 10_000;
    s.skills.leverage = 2;
    const a = asset(s, 'SLOP');
    const events = [];
    bus.on('tradeClosed', d => events.push(d));

    // Consecutive winning closes increment winStreak and update bestStreak
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 200, 1);
    a.price = 120;
    const w1 = closePosition(s, s.positions[0].id);
    assert.equal(w1.winStreak, 1);
    assert.equal(s.stats.winStreak, 1);
    assert.equal(s.stats.bestStreak, 1);

    a.price = 100;
    openPosition(s, 'SLOP', 'long', 200, 1);
    a.price = 125;
    closePosition(s, s.positions[0].id);
    assert.equal(s.stats.winStreak, 2);
    assert.equal(s.stats.bestStreak, 2);

    // Break-even close (pnl === 0) preserves winStreak without incrementing or resetting
    a.price = 99;
    openPosition(s, 'SLOP', 'long', 99, 1);
    a.price = 100; // value = 100, fee = 100 * 0.01 = 1 -> payout = 99, pnl = 0
    const be = closePosition(s, s.positions[0].id);
    assert.equal(be.finalPnl, 0);
    assert.equal(s.stats.winStreak, 2);
    assert.equal(s.stats.bestStreak, 2);

    // Partial close does not farm or reset winStreak and preserves streak in tradeClosed summary
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 400, 1);
    a.price = 130;
    events.length = 0;
    assert.equal(partialClosePosition(s, s.positions[0].id, 0.5), null);
    assert.equal(s.stats.winStreak, 2);
    assert.equal(s.stats.bestStreak, 2);
    assert.equal(events.at(-1).reason, 'partial');
    assert.equal(events.at(-1).winStreak, 2);
    assert.equal(events.at(-1).bestStreak, 2);
    // Clean up remaining slice with a win -> streak 3
    closePosition(s, s.positions[0].id);
    assert.equal(s.stats.winStreak, 3);
    assert.equal(s.stats.bestStreak, 3);

    // Blocked manual close (Diamond Hands while losing) does NOT reset winStreak or emit tradeClosed
    s.boons.diamondhands = 1;
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 200, 1);
    a.price = 90;
    events.length = 0;
    const blockedRes = closePosition(s, s.positions[0].id);
    assert.equal(blockedRes.blocked, true);
    assert.equal(s.stats.winStreak, 3);
    assert.equal(s.stats.bestStreak, 3);
    assert.equal(events.length, 0);
    s.boons.diamondhands = 0;

    // Losing close resets winStreak to 0 while preserving bestStreak
    const lossRes = closePosition(s, s.positions[0].id);
    assert.ok(lossRes.finalPnl < 0);
    assert.equal(s.stats.winStreak, 0);
    assert.equal(s.stats.bestStreak, 3);

    // Build streak to 2 then test liquidation reset
    for (let i = 0; i < 2; i++) {
      a.price = 100;
      openPosition(s, 'SLOP', 'long', 200, 1);
      a.price = 120;
      closePosition(s, s.positions[0].id);
    }
    assert.equal(s.stats.winStreak, 2);
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 200, 5);
    a.price = 75; // liquidated
    checkLiquidations(s);
    assert.equal(s.stats.winStreak, 0);
    assert.equal(s.stats.bestStreak, 3);

    // Second Wind rescue resets winStreak
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 200, 1);
    a.price = 120;
    closePosition(s, s.positions[0].id);
    assert.equal(s.stats.winStreak, 1);
    s.boons.secondwind = 1;
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 200, 5);
    a.price = 75;
    checkLiquidations(s);
    assert.equal(s.stats.winStreak, 0);
    assert.equal(s.stats.bestStreak, 3);

    // Rug Surfer bailout resets winStreak
    a.price = 100;
    openPosition(s, 'SLOP', 'long', 200, 1);
    a.price = 120;
    closePosition(s, s.positions[0].id);
    assert.equal(s.stats.winStreak, 1);
    s.boons.rugsurfer = 1;
    const mp = asset(s, 'MOONPUP');
    mp.price = 100;
    openPosition(s, 'MOONPUP', 'long', 200, 1);
    s.positions[0].rugged = true;
    mp.price = 5;
    checkLiquidations(s);
    assert.equal(s.stats.winStreak, 0);
    assert.equal(s.stats.bestStreak, 3);
  });
});
