import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage, stepTicks, withFixedRandom } from './helpers.js';
import { ACTS, PAWNABLES, SHAMELESS_LINES, SOURCES, TICKS_PER_DAY } from '../public/js/data.js';
import { day, defaultMeta, loadRun, newRun, saveRun, scale } from '../public/js/state.js';
import {
  ENCOUNTERS, currentEncounter, encounterChoices, pruneTempFx,
  queueEncounter, resolveEncounter, shouldTriggerEncounter,
} from '../public/js/encounters.js';
import {
  buyBackCost, buyBackPawn, coinFlip, houseSpinStake, idleLine,
  interestRate, onNewDay, pawn, payDebt, paydayAmount, paydayLoan, shillCap,
} from '../public/js/economy.js';
import { maybeStartBoss } from '../public/js/boss.js';
import { sourceAccuracy } from '../public/js/market.js';
import { closePosition, leverageOptions, openPosition } from '../public/js/trading.js';
import {
  activeWinBoost, coinFlipLuckMul, isShameless, paydayDebtMul, sideHustleMul,
} from '../public/js/fx.js';

describe('Mid-run Dilemma Encounters & Persistent Pawn Shop (Issue #9)', () => {
  beforeEach(() => {
    resetStorage();
  });

  it('defines 12 distinct encounters with 3 choices, good/risk labels, and >=1 unconditional fallback', () => {
    assert.equal(ENCOUNTERS.length, 12);
    const ids = new Set(ENCOUNTERS.map(e => e.id));
    assert.equal(ids.size, 12);

    for (const def of ENCOUNTERS) {
      assert.equal(def.choices.length, 3, `${def.id} should have 3 choices`);
      const s = makeRun({ seed: 101 });
      s.cash = 0;
      s.strikes = 0;
      s.positions = [];
      s.encounterQueue = [{ actIdx: 0, weekInAct: 1, queuedAtDay: 3 }];
      s.activeEncounter = {
        id: def.id,
        roll: 1,
        params: { targetSym: 'SLOP', memeSym: 'MOONPUP', targetSector: 'tech', targetSrc: 'chad', altSrc: 'penelope' },
      };
      const choices = encounterChoices(s, s.activeEncounter);
      assert.equal(choices.length, 3);
      for (const c of choices) {
        assert.ok(typeof c.good === 'string' && c.good.length > 0, `${def.id}.${c.id} missing good text`);
        assert.ok(typeof c.risk === 'string' && c.risk.length > 0, `${def.id}.${c.id} missing risk text`);
      }
      assert.ok(choices.some(c => c.enabled), `${def.id} must have >=1 fallback choice at $0 cash / 0 strikes / 0 positions`);
    }
  });

  it('enforces choice guards for cash, strikes, and open positions, and never produces NaN/negative cash/zero debt', () => {
    for (const def of ENCOUNTERS) {
      for (const ch of def.choices) {
        const s = makeRun({ seed: 202 });
        s.cash = 1000;
        s.strikes = 1;
        s.positions = [{ id: 1, sym: 'SLOP', side: 'long', lev: 1, margin: 100, entry: 42, qty: 2, openedAt: 0 }];
        s.encounterQueue = [{ actIdx: 0, weekInAct: 1, queuedAtDay: 3 }];
        s.activeEncounter = {
          id: def.id,
          roll: 7,
          params: { targetSym: 'SLOP', memeSym: 'MOONPUP', targetSector: 'tech', targetSrc: 'chad', altSrc: 'penelope' },
        };
        const res = resolveEncounter(s, ch.id);
        assert.equal(res.ok, true, `${def.id}.${ch.id} should resolve cleanly`);
        assert.ok(Number.isFinite(s.cash) && s.cash >= 0, `${def.id}.${ch.id} invalid cash: ${s.cash}`);
        assert.ok(Number.isFinite(s.debt) && s.debt >= 1, `${def.id}.${ch.id} invalid debt: ${s.debt}`);
        assert.equal(s.activeEncounter, null);
        assert.equal(s.encounterQueue.length, 0);
      }
    }

    // Verify specific locked guards
    const sZero = makeRun({ seed: 303 });
    sZero.cash = 0;
    sZero.strikes = 0;
    sZero.positions = [];
    sZero.encounterQueue = [{ actIdx: 0, weekInAct: 1, queuedAtDay: 3 }];

    sZero.activeEncounter = { id: 'underground_clinic', roll: 1, params: { targetSym: 'SLOP', memeSym: 'MOONPUP', targetSector: 'tech', targetSrc: 'chad', altSrc: 'penelope' } };
    const clinicChoices = encounterChoices(sZero);
    assert.equal(clinicChoices.find(c => c.id === 'tissue').enabled, false);
    assert.equal(resolveEncounter(sZero, 'tissue').ok, false);

    sZero.activeEncounter = { id: 'tv_guest', roll: 2, params: { targetSym: 'SLOP', memeSym: 'MOONPUP', targetSector: 'tech', targetSrc: 'chad', altSrc: 'penelope' } };
    const tvChoices = encounterChoices(sZero);
    assert.equal(tvChoices.find(c => c.id === 'pump').enabled, false);

    sZero.activeEncounter = { id: 'sec_audit', roll: 3, params: { targetSym: 'SLOP', memeSym: 'MOONPUP', targetSector: 'tech', targetSrc: 'chad', altSrc: 'penelope' } };
    const secChoices = encounterChoices(sZero);
    assert.equal(secChoices.find(c => c.id === 'bribe').enabled, false);
    assert.equal(secChoices.find(c => c.id === 'shred').enabled, true);
  });

  it('produces seeded deterministic encounters, prevents reload save-scumming, and isolates s.rng', () => {
    const meta = defaultMeta();
    const s1 = newRun(meta, { seed: 919191, dailyDate: '2026-11-26' });
    const s2 = newRun(meta, { seed: 919191, dailyDate: '2026-11-26' });
    const sClean = newRun(meta, { seed: 919191, dailyDate: '2026-11-26' });

    queueEncounter(s1);
    queueEncounter(s2);
    const e1 = currentEncounter(s1);
    const e2 = currentEncounter(s2);
    assert.deepEqual(e1, e2);

    // Reloading from localStorage returns the exact same snapshot (no reroll)
    saveRun(s1);
    const reloaded = loadRun();
    assert.deepEqual(currentEncounter(reloaded), e1);
    assert.equal(reloaded.encRolls, s1.encRolls);

    // World s.rng, events, and mood remain untouched by encounter rolling & resolution
    assert.equal(s1.rng, sClean.rng);
    const fallback = encounterChoices(s1, e1).find(c => c.enabled);
    resolveEncounter(s1, fallback.id);
    assert.equal(s1.rng, sClean.rng);
    assert.deepEqual(s1.events, sClean.events);
    assert.deepEqual(s1.mood, sClean.mood);

    // Stepping 180 ticks (into Day 4) keeps s.rng deterministic even with encounter triggers
    const sA = makeRun({ seed: 424242 });
    const sB = makeRun({ seed: 424242 });
    stepTicks(sA, 180, { daily: true });
    stepTicks(sB, 180, { daily: true });
    assert.equal(sA.rng, sB.rng);
    assert.deepEqual(sA.encounterQueue, sB.encounterQueue);
    assert.equal(sA.encounterQueue.length, 1);
  });

  it('triggers once per non-boss week (Day 3 or 4), skips Boss Weeks, and respects Sprint Weeks', () => {
    const s = makeRun({ seed: 555111 });
    // Advance Day 1 -> Day 2 -> Day 3 -> Day 4 -> Day 5
    let triggeredDays = [];
    for (let i = 0; i < 6; i++) {
      const before = s.encounterQueue.length;
      s.t += TICKS_PER_DAY;
      onNewDay(s);
      if (s.encounterQueue.length > before) triggeredDays.push(day(s));
    }
    assert.equal(triggeredDays.length, 1);
    assert.ok(triggeredDays[0] === 3 || triggeredDays[0] === 4, `Expected Day 3 or 4, got ${triggeredDays[0]}`);

    // Boss week suppresses encounters
    const sBoss = makeRun({ seed: 555111 });
    sBoss.weekInAct = 3;
    sBoss.debt = ACTS[0].debt * 0.4;
    maybeStartBoss(sBoss);
    assert.ok(sBoss.boss !== null);
    for (let i = 0; i < 6; i++) {
      sBoss.t += TICKS_PER_DAY;
      onNewDay(sBoss);
      assert.equal(sBoss.encounterQueue.length, 0);
    }

    // Sprint Weeks (5-day week, deadlineDay = 6) still triggers cleanly on Day 3 or 4 (before deadlineDay)
    const sSprint = makeRun({ seed: 777 });
    sSprint.modifier = 'sprint';
    sSprint.deadlineDay = 6;
    assert.equal(shouldTriggerEncounter(sSprint, 2), false);
    assert.equal(shouldTriggerEncounter(sSprint, 6), false);
    assert.ok(shouldTriggerEncounter(sSprint, 3) || shouldTriggerEncounter(sSprint, 4));
  });

  it('applies tempFx hooks (nextWinBoost, levTiers, liqDebtPct, shillBonus, sourceFakeAdj) and prunes cleanly', () => {
    const s = makeRun({ seed: 60606 });
    s.cash = 10_000;
    s.skills.insider = 2; // enable sourceAccuracy
    s.tempFx.push(
      { id: 't_win', icon: '⚡', label: 'Win boost', nextWinBoost: 0.5, uses: 1 },
      { id: 't_lev', icon: '🔮', label: 'Lev', levTiers: 1, liqDebtPct: 0.15, daysLeft: 2 },
      { id: 't_shill', icon: '📱', label: 'Shill', shillBonus: 1, daysLeft: 1 },
      { id: 't_src', icon: '📰', label: 'Src', sourceId: 'chad', fakeDelta: -0.2 },
      { id: 't_act', icon: '🤝', label: 'Act', interestMul: 1.25, untilActClear: true },
    );

    assert.equal(activeWinBoost(s), 0.5);
    assert.equal(leverageOptions(s).includes(2), true);
    assert.equal(shillCap(s), 1);
    assert.ok(Math.abs(sourceAccuracy(s, 'chad') - (1 - (0.5 - 0.2))) < 1e-9);

    // Winning trade consumes nextWinBoost with itemized pill
    openPosition(s, 'SLOP', 'long', 1000, 1);
    s.assets.find(a => a.sym === 'SLOP').price *= 1.5;
    const summary = closePosition(s, s.positions[0].id);
    assert.ok(summary.items.some(it => it.id === 'encWinBoost' && it.boonId === null && it.pct === 0.5));
    assert.equal(activeWinBoost(s), 0);

    // Liquidation applies tempLiqDebtPct
    const debtBeforeLiq = s.debt;
    openPosition(s, 'SLOP', 'long', 1000, 2);
    const liqSummary = closePosition(s, s.positions[0].id, 'liquidated');
    assert.equal(liqSummary.penaltyDebt, 150);
    assert.equal(s.debt, debtBeforeLiq + 150);

    // Day pruning removes daysLeft:1, keeps daysLeft:2 -> 1, keeps run-scoped and untilActClear
    pruneTempFx(s, { newDay: true });
    assert.equal(s.tempFx.some(x => x.id === 't_shill'), false);
    assert.equal(s.tempFx.find(x => x.id === 't_lev').daysLeft, 1);
    assert.equal(s.tempFx.some(x => x.id === 't_src'), true);
    assert.equal(s.tempFx.some(x => x.id === 't_act'), true);

    // Act clear removes untilActClear, keeps run-scoped
    pruneTempFx(s, { newAct: true });
    assert.equal(s.tempFx.some(x => x.id === 't_act'), false);
    assert.equal(s.tempFx.some(x => x.id === 't_src'), true);
  });

  it('persists pawned items across clearAct and enforces ring, car, kidney, Shameless, and 1.5x buyback', () => {
    const s = makeRun({ seed: 4242 });
    s.cash = 50_000;
    s.skills.sidehustle = 2; // 50/day base
    s.skills.luck = 2; // base coinFlip = 0.49
    s.boons.gig = 1; // +15/day base

    // Ring: +10% interest, -25% House Spin, -10% casino luck
    const baseInt = interestRate(s);
    const baseSpin = houseSpinStake(s);
    assert.equal(coinFlipLuckMul(s), 1);
    pawn(s, 'ring');
    assert.ok(Math.abs(interestRate(s) - baseInt * 1.1) < 1e-12);
    assert.equal(houseSpinStake(s), Math.round(baseSpin * 0.75));
    assert.equal(coinFlipLuckMul(s), 0.9);
    // coinFlip edge: 0.49 * 0.9 = 0.441 -> random = 0.46 loses with ring, wins without
    withFixedRandom(0.46, () => {
      assert.equal(coinFlip(s, 100, 'heads').win, false);
    });

    // Car: halves daily Side Hustle + Gig Economy
    assert.equal(sideHustleMul(s), 1);
    pawn(s, 'car');
    assert.equal(sideHustleMul(s), 0.5);
    const cashBeforeDay = s.cash;
    s.t += TICKS_PER_DAY;
    onNewDay(s);
    assert.ok(Math.abs((s.cash - cashBeforeDay) - (50 + 15) * 0.5 * scale(s)) < 1e-9);

    // Kidney: -1 maxStrikes (min 1) and tracks delta in pawnMeta.kidney
    assert.equal(s.maxStrikes, 3);
    pawn(s, 'kidney');
    assert.equal(s.maxStrikes, 2);
    assert.equal(s.pawnMeta.kidney, 1);

    // Dignity: +60 XP, Shameless (+1 shill, 1.5x payday vig, SHAMELESS_LINES, $0 buyback rejected)
    const xpBefore = s.xp;
    pawn(s, 'dignity');
    assert.equal(s.xp, xpBefore + 60);
    assert.equal(isShameless(s), true);
    assert.equal(shillCap(s), 1);
    assert.equal(paydayDebtMul(s), 1.5);
    const debtBeforePd = s.debt;
    const pdAmt = paydayAmount(s);
    paydayLoan(s);
    assert.equal(s.debt, debtBeforePd + pdAmt * 1.5);
    withFixedRandom(0.1, () => {
      assert.ok(SHAMELESS_LINES.includes(idleLine(s)));
    });
    assert.equal(buyBackCost(s, 'dignity'), 0);
    assert.equal(buyBackPawn(s, 'dignity'), false);

    // Persist across clearAct to Act 2 (scale = 12): 1st pay triggers Final Stand Boss Week, 2nd clears act
    payDebt(s, s.debt);
    assert.ok(s.boss !== null && s.boss.act === 0);
    payDebt(s, s.debt);
    assert.equal(s.actIdx, 1);
    assert.equal(s.pawned.ring, true);
    assert.equal(s.pawned.car, true);
    assert.equal(s.pawned.kidney, true);
    assert.equal(s.pawned.dignity, true);

    // Act 2 buyback cost = 1.5 * value * 1000 * 12
    const kidneyCost = buyBackCost(s, 'kidney');
    assert.equal(kidneyCost, Math.round(1.5 * 3.0 * 1000 * scale(s)));
    s.cash = kidneyCost - 1;
    assert.equal(buyBackPawn(s, 'kidney'), false); // insufficient cash

    s.cash = kidneyCost + 5000;
    assert.equal(buyBackPawn(s, 'kidney'), true);
    assert.equal(s.cash, 5000);
    assert.equal(s.pawned.kidney, undefined);
    assert.equal(s.maxStrikes, 3);
    assert.equal(s.pawnMeta.kidney, undefined);

    // Kidney floor clamp: if maxStrikes was already 1, pawn records delta 0 and buyback keeps maxStrikes 1
    const sClamp = makeRun({ seed: 888 });
    sClamp.maxStrikes = 1;
    pawn(sClamp, 'kidney');
    assert.equal(sClamp.maxStrikes, 1);
    assert.equal(sClamp.pawnMeta.kidney, 0);
    sClamp.cash = buyBackCost(sClamp, 'kidney');
    assert.equal(buyBackPawn(sClamp, 'kidney'), true);
    assert.equal(sClamp.maxStrikes, 1);
  });

  it('migrate(s) prevents free strike exploit when loading legacy save with kidney pawned', () => {
    const legacy = {
      v: 2, t: 30, actIdx: 0, cash: 5000, debt: 9000, weeklyDue: 800,
      paidThisWeek: 0, deadlineDay: 8, extensionUsed: false, strikes: 0, maxStrikes: 3,
      xp: 0, level: 1, skillPoints: 0, skills: {}, xpMult: 1, positions: [], nextPosId: 1,
      assets: [], events: [], news: [], pawned: { kidney: true },
      daily: { payday: 0, shill: 0, houseSpin: 0 },
      stats: { trades: 0, wins: 0, losses: 0, liquidations: 0, realized: 0, peakNetWorth: -4000, actsCleared: 0, casinoNet: 0, biggestWin: 0 },
      selected: 'SLOP', over: false, won: false,
    };
    localStorage.setItem('stockslop.run.v1', JSON.stringify(legacy));
    const loaded = loadRun();
    assert.equal(loaded.pawnMeta.kidney, 0);
    assert.equal(buyBackPawn(loaded, 'kidney'), true);
    assert.equal(loaded.maxStrikes, 3);
  });

  it('tabloid_exclusive never rolls a 0%-fake targetSrc (e.g. linda) and keeps altSrc distinct and non-boss', () => {
    const otherIds = ENCOUNTERS.filter(e => e.id !== 'tabloid_exclusive').map(e => e.id);
    for (let i = 0; i < 60; i++) {
      const s = makeRun({ seed: 10_000 + i });
      s.encSeen = [...otherIds];
      queueEncounter(s);
      const enc = currentEncounter(s);
      assert.equal(enc.id, 'tabloid_exclusive');
      assert.notEqual(enc.params.targetSrc, 'boss');
      assert.notEqual(enc.params.targetSrc, 'linda');
      assert.ok((SOURCES[enc.params.targetSrc]?.fake || 0) > 0, `targetSrc ${enc.params.targetSrc} should have fake > 0`);
      assert.notEqual(enc.params.altSrc, 'boss');
      assert.notEqual(enc.params.altSrc, enc.params.targetSrc);
      assert.ok(Boolean(SOURCES[enc.params.altSrc]));
    }
  });
});
