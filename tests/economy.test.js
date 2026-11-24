import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage } from './helpers.js';
import { ACTS, PAWNABLES, TICKS_PER_DAY } from '../public/js/data.js';
import { addAssetsForAct, scale } from '../public/js/state.js';
import {
  extendDeadline,
  interestRate,
  onNewDay,
  pawn,
  payDebt,
  paydayAmount,
  paydayLoan,
} from '../public/js/economy.js';
import { endBoss, maybeStartBoss } from '../public/js/boss.js';
import { legacyForRun } from '../public/js/progression.js';
import { bus } from '../public/js/util.js';

const events = { gameOver: [], victory: [] };
bus.on('gameOver', reason => events.gameOver.push(reason));
bus.on('victory', () => events.victory.push(true));

describe('Economy, deadlines, strikes, acts, bosses, and legacy', () => {
  beforeEach(() => {
    resetStorage();
    events.gameOver.length = 0;
    events.victory.length = 0;
  });

  it('compounds daily interest with charm, accountant, and Boss 1 interestMul', () => {
    const s = makeRun();
    const startDebt = s.debt;
    const r0 = interestRate(s);
    assert.equal(r0, ACTS[0].rate);

    for (let d = 0; d < 3; d++) {
      s.t += TICKS_PER_DAY;
      onNewDay(s);
    }
    assert.ok(Math.abs(s.debt - startDebt * Math.pow(1 + r0, 3)) < 1e-6);

    s.skills.charm = 2; // -24%
    s.boons.accountant = 1; // -15%
    s.boss = { act: 0 }; // 2x interestMul
    const expectedRate = ACTS[0].rate * (1 - 0.24) * 2 * (1 - 0.15);
    assert.ok(Math.abs(interestRate(s) - expectedRate) < 1e-12);
  });

  it('applies Act 3 MegaBank idle cash fee only when active and not won', () => {
    // Act 1: 0% idle fee
    const s1 = makeRun();
    s1.cash = 10_000;
    s1.t += TICKS_PER_DAY;
    onNewDay(s1);
    assert.equal(s1.cash, 10_000);

    // Act 3: 1% idle cash fee
    const s3 = makeRun();
    s3.actIdx = 2;
    s3.cash = 100_000;
    s3.t += TICKS_PER_DAY;
    onNewDay(s3);
    assert.ok(Math.abs(s3.cash - 99_000) < 1e-6);

    // Won run: 0% idle fee
    const sWon = makeRun();
    sWon.actIdx = 2;
    sWon.won = true;
    sWon.cash = 100_000;
    sWon.t += TICKS_PER_DAY;
    onNewDay(sWon);
    assert.equal(sWon.cash, 100_000);
  });

  it('pays side hustle and Gig Economy scaled by act scale', () => {
    const expectedBase = [0, 20, 50, 100];
    for (let rank = 0; rank <= 3; rank++) {
      const s = makeRun();
      s.actIdx = 1; // scale = 8
      s.cash = 0;
      s.skills.sidehustle = rank;
      s.boons.gig = 1;
      s.t += TICKS_PER_DAY;
      onNewDay(s);
      const expected = (expectedBase[rank] + 15) * scale(s);
      assert.ok(Math.abs(s.cash - expected) < 1e-9);
    }
  });

  it('resets daily counters on onNewDay', () => {
    const s = makeRun();
    s.daily.payday = 1;
    s.daily.shill = 2;
    s.daily.houseSpin = 1;
    s.daily.freeUsed = true;

    s.t += TICKS_PER_DAY;
    onNewDay(s);

    assert.equal(s.daily.payday, 0);
    assert.equal(s.daily.shill, 0);
    assert.equal(s.daily.houseSpin, 0);
    assert.equal(Boolean(s.daily.freeUsed), false);
  });

  it('resolves weekly deadlines: paid early, auto-collected, missed strike/penalty, and fatal strike', () => {
    // 1. Paid early
    const sEarly = makeRun();
    sEarly.cash = 5000;
    payDebt(sEarly, sEarly.weeklyDue);
    const deadlineBefore = sEarly.deadlineDay;
    sEarly.t = (deadlineBefore - 1) * TICKS_PER_DAY;
    onNewDay(sEarly);
    assert.equal(sEarly.strikes, 0);
    assert.equal(sEarly.xp, 35);
    assert.equal(sEarly.boonQueue.length, 1);
    assert.equal(sEarly.deadlineDay, deadlineBefore + 7);

    // 2. Auto-collected
    const sAuto = makeRun();
    sAuto.cash = 2000;
    const expectedOwed = sAuto.weeklyDue;
    const expectedDebtAuto = ACTS[0].debt * (1 + ACTS[0].rate) - expectedOwed;
    sAuto.t = (sAuto.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(sAuto);
    assert.equal(sAuto.strikes, 0);
    assert.equal(sAuto.xp, 20);
    assert.equal(sAuto.cash, 2000 - expectedOwed);
    assert.ok(Math.abs(sAuto.debt - expectedDebtAuto) < 1e-6);
    assert.equal(sAuto.boonQueue.length, 1);

    // 3. Missed -> cash drained, 25% penalty, strike++, no boon
    const sMiss = makeRun();
    sMiss.cash = 200;
    const owed = sMiss.weeklyDue; // 800
    sMiss.t = (sMiss.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(sMiss);
    // Interest applied for 1 day before deadline resolution
    const debtAfterInterest = ACTS[0].debt * (1 + ACTS[0].rate);
    const expectedDebt = debtAfterInterest - 200 + (owed - 200) * 0.25;
    assert.equal(sMiss.cash, 0);
    assert.equal(sMiss.strikes, 1);
    assert.equal(sMiss.boonQueue.length, 0);
    assert.ok(Math.abs(sMiss.debt - expectedDebt) < 1e-6);
    assert.equal(sMiss.over, false);

    // 4. Fatal strike at maxStrikes
    const sFatal = makeRun();
    sFatal.strikes = sFatal.maxStrikes - 1;
    sFatal.cash = 0;
    sFatal.t = (sFatal.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(sFatal);
    assert.equal(sFatal.over, true);
    assert.equal(events.gameOver.length, 1);

    // Thick Skull perk -> maxStrikes 4; Legacy Gambler modifier -> maxStrikes 2
    const sThick = makeRun({}, { perks: { thickskull: 1 } });
    assert.equal(sThick.maxStrikes, 4);
    let foundGambler = false;
    for (let i = 0; i < 200; i++) {
      const candidate = makeRun({ seed: i }, { modifiersOff: false });
      if (candidate.modifier === 'gambler') {
        assert.equal(candidate.maxStrikes, 2);
        foundGambler = true;
        break;
      }
    }
    assert.equal(foundGambler, true);
  });

  it('handles clearAct transitions (Act 1 -> Act 2, Act 5 victory, and clearing during Boss Week)', () => {
    // Act 1 -> Act 2
    const s = makeRun();
    s.cash = 50_000;
    pawn(s, 'ring');
    assert.equal(s.pawned.ring, true);

    const cashBeforePay = s.cash;
    payDebt(s, s.debt);
    assert.equal(s.actIdx, 1);
    assert.equal(s.debt, ACTS[1].debt);
    assert.equal(s.cash, cashBeforePay - ACTS[0].debt + ACTS[1].loan);
    assert.deepEqual(s.pawned, {});
    assert.equal(s.weekInAct, 1);
    assert.equal(s.stats.actsCleared, 1);
    assert.ok(s.assets.some(a => a.sym === 'NVDUH'));
    assert.ok(s.assets.some(a => a.sym === 'RUGG'));
    assert.ok(s.boonQueue.some(b => b.src === 'act'));

    // Act 5 victory
    const s5 = makeRun();
    s5.actIdx = 4;
    addAssetsForAct(s5);
    s5.debt = ACTS[4].debt;
    s5.cash = ACTS[4].debt + 1000;
    payDebt(s5, s5.debt);
    assert.equal(s5.won, true);
    assert.equal(s5.debt, 0);
    assert.equal(events.victory.length, 1);

    // Clearing during Boss Week
    const sBoss = makeRun();
    sBoss.weekInAct = 3;
    sBoss.debt = ACTS[0].debt * 0.4;
    maybeStartBoss(sBoss);
    assert.ok(sBoss.boss !== null);
    sBoss.cash = sBoss.debt + 1000;
    payDebt(sBoss, sBoss.debt);
    assert.equal(sBoss.boss, null);
    assert.equal(sBoss.stats.bossesBeaten, 1);
    assert.equal(sBoss.actIdx, 1);
    assert.ok(sBoss.boonQueue.some(b => b.src === 'act'));
  });

  it('triggers and ends Boss Weeks under 7-day weeks accurately', () => {
    const s = makeRun();
    // Week 1 & 2: never triggers even with <50% debt
    s.weekInAct = 1;
    s.debt = ACTS[0].debt * 0.2;
    maybeStartBoss(s);
    assert.equal(s.boss, null);

    s.weekInAct = 2;
    maybeStartBoss(s);
    assert.equal(s.boss, null);

    // Week 3 with <= 50% debt: triggers
    s.weekInAct = 3;
    maybeStartBoss(s);
    assert.ok(s.boss !== null);
    assert.equal(s.boss.act, 0);
    assert.ok(s.events.some(e => e.src === 'boss'));

    // endBoss(s, true) clears boss, removes boss events, increments bossesBeaten, grants 150 * (actIdx + 1) XP
    const xpBefore = s.xp;
    endBoss(s, true);
    assert.equal(s.boss, null);
    assert.equal(s.events.some(e => e.src === 'boss'), false);
    assert.equal(s.stats.bossesBeaten, 1);
    assert.ok(s.xp >= xpBefore || s.level > 1);

    // Does not re-trigger in the same act
    s.weekInAct = 4;
    maybeStartBoss(s);
    assert.equal(s.boss, null);

    // Week 4 triggers even if debt > 50%
    const s2 = makeRun();
    s2.weekInAct = 4;
    s2.debt = ACTS[0].debt * 0.9;
    maybeStartBoss(s2);
    assert.ok(s2.boss !== null);
    endBoss(s2, false);
    assert.equal(s2.boss, null);
    assert.equal(s2.events.some(e => e.src === 'boss'), false);
    assert.equal(s2.stats.bossesBeaten, 0);
  });

  it('enforces paydayLoan, pawn, and extendDeadline limits', () => {
    const s = makeRun();
    const cash0 = s.cash;
    const debt0 = s.debt;
    const pAmt = paydayAmount(s);
    paydayLoan(s);
    assert.equal(s.daily.payday, 1);
    assert.equal(s.cash, cash0 + pAmt);
    assert.equal(s.debt, debt0 + pAmt * 1.6);

    // Second paydayLoan same day is a no-op
    paydayLoan(s);
    assert.equal(s.cash, cash0 + pAmt);

    // Resets on new day
    s.t += TICKS_PER_DAY;
    onNewDay(s);
    assert.equal(s.daily.payday, 0);
    paydayLoan(s);
    assert.equal(s.daily.payday, 1);

    // Pawn items once per act
    for (const item of PAWNABLES) {
      const beforeCash = s.cash;
      const beforeXP = s.xp;
      pawn(s, item.id);
      if (item.value > 0) assert.equal(s.cash, beforeCash + item.value * 1000 * scale(s));
      else assert.equal(s.xp, beforeXP + 35);
      // Second attempt is no-op
      const afterCash = s.cash;
      const afterXP = s.xp;
      pawn(s, item.id);
      assert.equal(s.cash, afterCash);
      assert.equal(s.xp, afterXP);
    }

    // extendDeadline requires skill, +2 days, once per week
    const dl0 = s.deadlineDay;
    extendDeadline(s);
    assert.equal(s.deadlineDay, dl0);
    s.skills.extension = 1;
    extendDeadline(s);
    assert.equal(s.deadlineDay, dl0 + 2);
    assert.equal(s.extensionUsed, true);
    extendDeadline(s);
    assert.equal(s.deadlineDay, dl0 + 2);
  });

  it('calculates legacyForRun accurately with negative peakNetWorth, victory, and Legacy Gambler', () => {
    const s = makeRun();
    s.level = 4;
    s.stats.actsCleared = 2;
    s.stats.peakNetWorth = -5000; // clamped to 1 -> log10(1) = 0
    s.won = false;
    // base = 4 * 1.5 + 2 * 10 + 0 + 0 = 26
    assert.equal(legacyForRun(s), 26);

    s.stats.peakNetWorth = 100_000; // log10 = 5 -> +10
    s.won = true; // +50
    // base = 6 + 20 + 10 + 50 = 86
    assert.equal(legacyForRun(s), 86);

    s.modifier = 'gambler'; // 1.5x -> 129
    assert.equal(legacyForRun(s), 129);
  });
});
