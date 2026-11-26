import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage } from './helpers.js';
import { ACTS, BOONS, PAWNABLES, SKILLS, TICKS_PER_DAY, WEEK_DAYS } from '../public/js/data.js';
import { addAssetsForAct, daysUntilDeadline, scale } from '../public/js/state.js';
import {
  dailyInterestSaved,
  extendDeadline,
  interestRate,
  onNewDay,
  pawn,
  payDebt,
  paydayAmount,
  paydayLoan,
} from '../public/js/economy.js';
import { endBoss, maybeStartBoss } from '../public/js/boss.js';
import { legacyForRun, skillStatus } from '../public/js/progression.js';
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
    // 1. Paid early (15 early-pay XP + 20 firstPayment milestone + 35 deadline XP = 70 = level 2, 0 xp)
    const sEarly = makeRun();
    sEarly.cash = 5000;
    payDebt(sEarly, sEarly.weeklyDue);
    const deadlineBefore = sEarly.deadlineDay;
    sEarly.t = (deadlineBefore - 1) * TICKS_PER_DAY;
    onNewDay(sEarly);
    assert.equal(sEarly.strikes, 0);
    assert.equal(sEarly.level, 2);
    assert.equal(sEarly.xp, 0);
    assert.equal(sEarly.earlyPayClaimed, false);
    assert.equal(sEarly.boonQueue.length, 1);
    assert.equal(sEarly.deadlineDay, deadlineBefore + 7);

    // 2. Auto-collected (20 deadline XP + 20 firstPayment milestone = 40 XP)
    const sAuto = makeRun();
    sAuto.cash = 2000;
    const expectedOwed = sAuto.weeklyDue;
    const expectedDebtAuto = ACTS[0].debt * (1 + ACTS[0].rate) - expectedOwed;
    sAuto.t = (sAuto.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(sAuto);
    assert.equal(sAuto.strikes, 0);
    assert.equal(sAuto.xp, 40);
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

  it('handles clearAct transitions (Final Stand boss gate, Act 1 -> Act 2, Act 5 victory, and clearing during Boss Week)', () => {
    // Act 1 -> Act 2 (1st full-payoff attempt triggers Final Stand Boss Week; 2nd payoff defeats boss & clears act)
    const s = makeRun();
    s.cash = 50_000;
    pawn(s, 'ring');
    assert.equal(s.pawned.ring, true);

    const cashBeforePay = s.cash;
    payDebt(s, s.debt);
    assert.equal(s.actIdx, 0);
    assert.ok(s.boss !== null && s.boss.act === 0);
    assert.ok(s.debt > 0);

    payDebt(s, s.debt);
    assert.equal(s.actIdx, 1);
    assert.equal(s.debt, ACTS[1].debt);
    assert.equal(s.cash, cashBeforePay - ACTS[0].debt + ACTS[1].loan);
    assert.equal(s.pawned.ring, true);
    assert.equal(s.weekInAct, 1);
    assert.equal(s.stats.actsCleared, 1);
    assert.equal(s.stats.bossesBeaten, 1);
    assert.deepEqual(s.stats.bossesDefeated, [0]);
    assert.ok(s.assets.some(a => a.sym === 'NVDUH'));
    assert.ok(s.assets.some(a => a.sym === 'RUGG'));
    assert.ok(s.boonQueue.some(b => b.src === 'boss'));
    assert.ok(s.boonQueue.some(b => b.src === 'act'));

    // Act 5 victory (gated by Act 5 Boss Week when not yet beaten)
    const s5 = makeRun();
    s5.actIdx = 4;
    addAssetsForAct(s5);
    s5.debt = ACTS[4].debt;
    s5.cash = ACTS[4].debt + 1000;
    payDebt(s5, s5.debt);
    assert.equal(s5.won, false);
    assert.ok(s5.boss !== null && s5.boss.act === 4);

    payDebt(s5, s5.debt);
    assert.equal(s5.won, true);
    assert.equal(s5.debt, 0);
    assert.equal(s5.stats.bossesBeaten, 1);
    assert.deepEqual(s5.stats.bossesDefeated, [4]);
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
    assert.deepEqual(sBoss.stats.bossesDefeated, [0]);
    assert.equal(sBoss.actIdx, 1);
    assert.ok(sBoss.boonQueue.some(b => b.src === 'boss'));
    assert.ok(sBoss.boonQueue.some(b => b.src === 'act'));
  });

  it('triggers and ends Boss Weeks under 7-day weeks accurately', () => {
    const s = makeRun();
    // Week 1 & 2: does not trigger via maybeStartBoss while debt > 30%
    s.weekInAct = 1;
    s.debt = ACTS[0].debt * 0.4;
    assert.equal(maybeStartBoss(s), false);
    assert.equal(s.boss, null);

    s.weekInAct = 2;
    assert.equal(maybeStartBoss(s), false);
    assert.equal(s.boss, null);

    // Week 3 triggers even when debt > 50%
    s.weekInAct = 3;
    s.debt = ACTS[0].debt * 0.9;
    assert.equal(maybeStartBoss(s), true);
    assert.ok(s.boss !== null);
    assert.equal(s.boss.act, 0);
    assert.ok(Array.isArray(s.boss.steps) && s.boss.steps.length > 0);
    assert.ok(s.events.some(e => e.src === 'boss'));

    // endBoss(s, true) clears boss, removes boss events, increments bossesBeaten, tracks bossesDefeated, grants XP
    const xpBefore = s.xp;
    endBoss(s, true);
    assert.equal(s.boss, null);
    assert.equal(s.events.some(e => e.src === 'boss'), false);
    assert.equal(s.stats.bossesBeaten, 1);
    assert.deepEqual(s.stats.bossesDefeated, [0]);
    assert.ok(s.xp >= xpBefore || s.level > 1);

    // Does not re-trigger in the same act
    s.weekInAct = 4;
    assert.equal(maybeStartBoss(s), false);
    assert.equal(s.boss, null);

    // Week 3 triggers on high debt; missing deadline clears boss without victory rewards
    const s2 = makeRun();
    s2.weekInAct = 3;
    s2.debt = ACTS[0].debt * 0.95;
    assert.equal(maybeStartBoss(s2), true);
    assert.ok(s2.boss !== null);
    endBoss(s2, false);
    assert.equal(s2.boss, null);
    assert.equal(s2.events.some(e => e.src === 'boss'), false);
    assert.equal(s2.stats.bossesBeaten, 0);
    assert.deepEqual(s2.stats.bossesDefeated, []);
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
      else assert.equal(s.xp, beforeXP + 60);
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

  it('ensures weeklyDue exceeds 7-day compounded base interest in all 5 acts', () => {
    assert.equal(ACTS.length, 5);
    for (const a of ACTS) {
      const weeklyDue = Math.round(a.debt * a.due);
      const interest7d = a.debt * (Math.pow(1 + a.rate, WEEK_DAYS) - 1);
      assert.ok(weeklyDue > interest7d, `${a.creditor}: weeklyDue (${weeklyDue}) <= 7d interest (${interest7d})`);
    }
  });

  it('grants early-pay +15 XP once per week when >= 2 days early, resets weekly, and computes dailyInterestSaved', () => {
    const s = makeRun();
    s.cash = 5000;
    assert.ok(Math.abs(dailyInterestSaved(s, 1000) - 1000 * interestRate(s)) < 1e-9);
    assert.equal(dailyInterestSaved(s, 0), 0);
    assert.ok(Math.abs(dailyInterestSaved(s, 999_999) - s.debt * interestRate(s)) < 1e-9);

    // Partial payment does not trigger earlyPayClaimed or XP
    const half = Math.floor(s.weeklyDue / 2);
    payDebt(s, half);
    assert.equal(s.earlyPayClaimed, false);
    assert.equal(s.xp, 0);

    // Completing remaining weekly due >= 2 days early grants +15 early-pay + 20 firstPayment = 35 XP
    assert.ok(daysUntilDeadline(s) >= 2);
    payDebt(s, s.weeklyDue - half);
    assert.equal(s.earlyPayClaimed, true);
    assert.equal(s.milestones.firstPayment, true);
    assert.equal(s.xp, 35);

    // Extra principal payments in the same week cannot farm XP
    payDebt(s, 100);
    payDebt(s, 100);
    assert.equal(s.xp, 35);

    // Advance past deadline to start Week 2 -> earlyPayClaimed resets
    s.t = (s.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(s);
    assert.equal(s.earlyPayClaimed, false);

    // Paying < 2 days before deadline does NOT grant early-pay XP
    s.t = (s.deadlineDay - 2) * TICKS_PER_DAY; // day = deadlineDay - 1 => 1 day left (< 2)
    assert.ok(daysUntilDeadline(s) < 2);
    const xpBeforeLate = s.xp;
    const lvlBeforeLate = s.level;
    payDebt(s, s.weeklyDue);
    assert.equal(s.earlyPayClaimed, false);
    assert.equal(s.xp, xpBeforeLate);
    assert.equal(s.level, lvlBeforeLate);
  });

  it('unlocks key skills and >= 16 boons in Act 1', () => {
    const s = makeRun();
    s.skillPoints = 10;
    s.skills.leverage = 1;
    s.skills.sidehustle = 1;

    for (const id of ['short', 'seatbelt', 'shill']) {
      const def = SKILLS.find(x => x.id === id);
      const st = skillStatus(s, def);
      assert.equal(st.state, 'buyable', `${id} should be buyable in Act 1`);
    }
    const lev = SKILLS.find(x => x.id === 'leverage');
    assert.equal(skillStatus(s, lev).state, 'buyable'); // rank 2 (5x) in Act 1
    s.skills.leverage = 2;
    assert.equal(skillStatus(s, lev).why, 'Unlocks in Act 2'); // rank 3 (10x) in Act 2
    s.actIdx = 1;
    assert.equal(skillStatus(s, lev).state, 'buyable');
    s.skills.leverage = 3;
    assert.equal(skillStatus(s, lev).why, 'Unlocks in Act 3'); // rank 4 (25x) in Act 3

    const act1Boons = BOONS.filter(b => !b.minAct || b.minAct <= 1);
    assert.ok(act1Boons.length >= 16, `Expected >= 16 Act 1 boons, got ${act1Boons.length}`);
    for (const id of ['trailing', 'carry', 'vulture', 'highroller', 'shilllord', 'marginmate', 'bearpass', 'rugsurfer', 'bloodmoney']) {
      assert.ok(act1Boons.some(b => b.id === id), `${id} should be Act 1 eligible`);
    }
  });
});
