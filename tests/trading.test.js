import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage } from './helpers.js';
import { ACTS, FEE_STEPS } from '../public/js/data.js';
import { asset } from '../public/js/state.js';
import {
  canShort,
  checkLiquidations,
  closePosition,
  feeRate,
  leverageOptions,
  liquidationPrice,
  maxMargin,
  openFee,
  openPosition,
  shortBanned,
} from '../public/js/trading.js';

describe('Trading math, guard rails, liquidations, and trading boons', () => {
  beforeEach(() => {
    resetStorage();
  });

  it('computes feeRate across skill ranks, modifiers, and Boss 2 Fee Hike', () => {
    const s = makeRun(); // default archetype is degen (+15% fees)
    for (let rank = 0; rank < FEE_STEPS.length; rank++) {
      s.skills.fees = rank;
      assert.ok(Math.abs(feeRate(s) - FEE_STEPS[rank] * 1.15) < 1e-12);
    }
    s.skills.fees = 0;
    s.modifier = 'bull';
    assert.ok(Math.abs(feeRate(s) - FEE_STEPS[0] * 3 * 1.15) < 1e-12);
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
});
