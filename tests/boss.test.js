import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage, stepTicks, withFixedRandom } from './helpers.js';
import { ACTS, BOONS, BOSSES, TICKS_PER_DAY } from '../public/js/data.js';
import { addAssetsForAct, day, migrate } from '../public/js/state.js';
import {
  BOSS_CLIMAX_DEBT_FRAC,
  BOSS_FINAL_STAND_FRAC,
  bossClimaxThreshold,
  bossRuleLabels,
  bossStepDays,
  endBoss,
  isBossStepSymVisible,
  maybeStartBoss,
} from '../public/js/boss.js';
import { finalStandFloor, onNewDay, payDebt } from '../public/js/economy.js';
import { closePosition, openPosition } from '../public/js/trading.js';
import { currentOffer, queueBoon } from '../public/js/boons.js';
import { hasSourceIntel } from '../public/js/fx.js';
import { bus } from '../public/js/util.js';

const captured = { bossStart: [], bossBeaten: [], actCleared: [], victory: [], toasts: [] };
bus.on('bossStart', p => captured.bossStart.push(p));
bus.on('bossBeaten', p => captured.bossBeaten.push(p));
bus.on('actCleared', p => captured.actCleared.push(p));
bus.on('victory', () => captured.victory.push(true));
bus.on('toast', t => captured.toasts.push(t));

describe('Mandatory Act Climax Boss Weeks & Live Script Timeline', () => {
  beforeEach(() => {
    resetStorage();
    captured.bossStart.length = 0;
    captured.bossBeaten.length = 0;
    captured.actCleared.length = 0;
    captured.victory.length = 0;
    captured.toasts.length = 0;
  });

  it('triggers Boss Week automatically at Week 3 across all 5 acts even at full debt', () => {
    assert.equal(BOSSES.length, 5);
    for (let actIdx = 0; actIdx < ACTS.length; actIdx++) {
      const s = makeRun();
      s.actIdx = actIdx;
      addAssetsForAct(s);
      s.debt = ACTS[actIdx].debt;
      s.cash = ACTS[actIdx].debt; // plenty to cover deadlines
      s.weekInAct = 1;

      // Advance through Week 1 and Week 2 deadlines cleanly
      for (let d = 0; d < 14; d++) {
        s.t += TICKS_PER_DAY;
        onNewDay(s);
      }
      assert.equal(s.weekInAct, 3, `Act ${actIdx + 1} should reach Week 3`);
      assert.ok(s.boss !== null, `Act ${actIdx + 1} should trigger Boss Week at Week 3`);
      assert.equal(s.boss.act, actIdx);
      assert.equal(s.bossDone[actIdx], true);
      assert.equal(s.boss.steps.length, BOSSES[actIdx].script.length);
    }
  });

  it('triggers Boss Week when paying down to <= 30% climax threshold and enforces Final Stand floor on $0 attempts', () => {
    // 1. Paying down to <= 30% in Week 1 triggers Boss Week immediately
    const s30 = makeRun();
    assert.equal(bossClimaxThreshold(s30), Math.round(ACTS[0].debt * BOSS_CLIMAX_DEBT_FRAC));
    s30.cash = 10_000;
    s30.t = 2 * TICKS_PER_DAY; // Day 3
    payDebt(s30, 7000); // remaining debt = 3000 (<= 30%)
    assert.equal(s30.actIdx, 0);
    assert.ok(s30.boss !== null);
    assert.equal(s30.boss.act, 0);
    assert.ok(s30.deadlineDay >= day(s30) + 7, 'mid-week Boss trigger extends deadline to full week');
    assert.equal(captured.bossStart.at(-1)?.fromPay, true);

    // 2. Attempting $0 payoff in Week 1 hits Final Stand floor and starts Boss Week
    const sZero = makeRun();
    const expectedFloor = Math.round(ACTS[0].debt * BOSS_FINAL_STAND_FRAC);
    assert.equal(finalStandFloor(sZero), expectedFloor);
    sZero.cash = 25_000;
    payDebt(sZero, sZero.debt);
    assert.equal(sZero.actIdx, 0);
    assert.equal(sZero.debt, expectedFloor);
    assert.ok(sZero.boss !== null && sZero.boss.act === 0);
    assert.equal(sZero.paidThisWeek, ACTS[0].debt - expectedFloor);
    assert.equal(sZero.earlyPayClaimed, true);
    assert.equal(finalStandFloor(sZero), 0);

    // 3. Edge case: debt already below Final Stand floor still triggers Boss Week on payoff attempt
    const sLow = makeRun();
    sLow.debt = 400; // already below $1,000 floor
    sLow.cash = 1000;
    assert.equal(finalStandFloor(sLow), 400);
    payDebt(sLow, sLow.debt);
    assert.equal(sLow.actIdx, 0);
    assert.equal(sLow.debt, 400);
    assert.ok(sLow.boss !== null && sLow.boss.act === 0);
    // Second payoff clears the act and beats the boss
    payDebt(sLow, sLow.debt);
    assert.equal(sLow.actIdx, 1);
    assert.equal(sLow.stats.bossesBeaten, 1);
    assert.deepEqual(sLow.stats.bossesDefeated, [0]);

    // 4. Non-payDebt debt drop (e.g. haircut/taxwriteoff) triggers Boss via onNewDay safety net
    const sDrop = makeRun();
    sDrop.debt = ACTS[0].debt * 0.25;
    sDrop.t += TICKS_PER_DAY;
    onNewDay(sDrop);
    assert.ok(sDrop.boss !== null && sDrop.boss.act === 0);
  });

  it('awards mid-boss payoff victory rewards, trophies, and Act 5 victory', () => {
    const s = makeRun();
    s.cash = 50_000;
    payDebt(s, s.debt); // clamps to Final Stand & starts Boss 1
    assert.ok(s.boss !== null);

    payDebt(s, s.debt); // defeats Boss 1 & clears Act 1
    assert.equal(s.boss, null);
    assert.equal(s.actIdx, 1);
    assert.equal(s.stats.bossesBeaten, 1);
    assert.deepEqual(s.stats.bossesDefeated, [0]);
    assert.ok(s.boonQueue.some(b => b.src === 'boss'));
    assert.ok(s.boonQueue.some(b => b.src === 'act'));
    assert.equal(captured.bossBeaten.length, 1);
    assert.equal(captured.bossBeaten[0].actIdx, 0);
    assert.equal(captured.bossBeaten[0].xp, 150);
    assert.equal(captured.actCleared[0].bossActIdx, 0);
    assert.equal(captured.actCleared[0].bossDefeated.name, BOSSES[0].name);
    assert.ok(captured.toasts.some(t => t.tone === 'level' && /BOSS DEFEATED/.test(t.msg)));

    // Act 5 mid-boss payoff triggers victory + adds actIdx 4 to bossesDefeated
    const s5 = makeRun();
    s5.actIdx = 4;
    addAssetsForAct(s5);
    s5.debt = ACTS[4].debt;
    s5.cash = ACTS[4].debt * 2;
    payDebt(s5, s5.debt);
    assert.equal(s5.won, false);
    assert.ok(s5.boss !== null && s5.boss.act === 4);

    payDebt(s5, s5.debt);
    assert.equal(s5.won, true);
    assert.equal(s5.boss, null);
    assert.equal(s5.stats.bossesBeaten, 1);
    assert.deepEqual(s5.stats.bossesDefeated, [4]);
    assert.equal(captured.bossBeaten.at(-1)?.xp, 750);
    assert.equal(captured.victory.length, 1);
  });

  it('grants Boss Boon draft with guaranteed rare slot and Dark Pool cursed chance', () => {
    const s = makeRun();
    s.actIdx = 1;
    queueBoon(s, 'boss');
    // Force cursedChance (< 0.35) in slot 3 using fixed random
    const offer = withFixedRandom(0.05, () => currentOffer(s));
    assert.equal(offer.src, 'boss');
    assert.equal(offer.ids.length, 3);
    const defs = offer.ids.map(id => BOONS.find(b => b.id === id));
    assert.equal(defs[0].rarity, 'rare');
    assert.equal(defs[2].rarity, 'cursed');
  });

  it('tracks s.boss.steps fired state in market.js and scales steps for Sprint Weeks and Grace Period', () => {
    // 1. Standard 7-day week: step.fired syncs as ticks advance
    const s = makeRun({ seed: 2026 });
    s.weekInAct = 3;
    maybeStartBoss(s);
    assert.equal(s.boss.steps.length, BOSSES[0].script.length);
    assert.ok(s.boss.steps.every(st => st.fired === false));
    assert.ok(s.boss.steps[0].sym !== null);

    // Step right up to first event fireAt
    const firstFire = s.boss.steps[0].fireAt;
    stepTicks(s, firstFire - s.t, { daily: true });
    assert.equal(s.boss.steps[0].fired, true);
    assert.equal(s.boss.steps[1].fired, false);

    // Step to second event fireAt
    const secondFire = s.boss.steps[1].fireAt;
    stepTicks(s, secondFire - s.t, { daily: true });
    assert.equal(s.boss.steps[1].fired, true);

    // 2. Sprint Weeks (5-day weeks): step days scale strictly increasing into [1, 4] and fire before deadline
    const sSprint = makeRun({ seed: 99 });
    sSprint.modifier = 'sprint';
    sSprint.actIdx = 1; // 3-step boss
    addAssetsForAct(sSprint);
    sSprint.weekInAct = 3;
    sSprint.deadlineDay = day(sSprint) + 5;
    maybeStartBoss(sSprint);
    const sprintDays = bossStepDays(sSprint, BOSSES[1]);
    assert.deepEqual(sprintDays, [1, 3, 4]);
    assert.ok(sprintDays.every((d, i) => d >= 1 && d <= 4 && (i === 0 || d > sprintDays[i - 1])));
    assert.ok(sSprint.boss.steps.every(st => st.fireAt < (sSprint.deadlineDay - 1) * TICKS_PER_DAY));

    // 3. Grace Period (+1 day): all steps fire well before 8-day deadline
    const sGrace = makeRun({ seed: 99 });
    sGrace.boons.grace = 1;
    sGrace.actIdx = 1;
    addAssetsForAct(sGrace);
    sGrace.weekInAct = 3;
    sGrace.deadlineDay = day(sGrace) + 8;
    maybeStartBoss(sGrace);
    const graceDays = bossStepDays(sGrace, BOSSES[1]);
    assert.deepEqual(graceDays, BOSSES[1].script.map(x => x.day));
  });

  it('gates Boss step sym strictly behind Insider II+ or fired (never leaking to Whistleblower at Insider I)', () => {
    const wb = makeRun({ archetype: 'whistleblower' });
    assert.equal(wb.skills.insider, 1);
    assert.equal(hasSourceIntel(wb), true);

    const stepUnfired = { day: 2, fireAt: 120, hint: 'a stock pumps', sym: 'SLOP', sector: null, fired: false };
    const stepFired = { ...stepUnfired, fired: true };
    const stepMarket = { day: 2, fireAt: 120, hint: 'market rallies', sym: null, sector: null, fired: false };

    // Whistleblower at Insider I must NOT see unfired sym
    assert.equal(isBossStepSymVisible(wb, stepUnfired), false);
    assert.equal(isBossStepSymVisible(wb, stepFired), true);

    // Insider II+ sees unfired sym (only when sym is non-null)
    wb.skills.insider = 2;
    assert.equal(isBossStepSymVisible(wb, stepUnfired), true);
    assert.equal(isBossStepSymVisible(wb, stepMarket), false);

    wb.skills.insider = 3;
    assert.equal(isBossStepSymVisible(wb, stepUnfired), true);
  });

  it('backfills s.boss.steps and s.stats.bossesDefeated in migrate(s) without perturbing s.rng', () => {
    const ref = makeRun({ seed: 777111 });
    ref.weekInAct = 3;
    maybeStartBoss(ref);
    const rngBefore = ref.rng;

    // Simulate legacy mid-boss save where step 0 already fired and step 1 is still pending
    const legacyMidBoss = structuredClone(ref);
    legacyMidBoss.t = legacyMidBoss.boss.steps[0].fireAt + 10;
    legacyMidBoss.events = legacyMidBoss.events.filter(e => e.fireAt > legacyMidBoss.t);
    delete legacyMidBoss.boss.steps;
    delete legacyMidBoss.stats.bossesDefeated;
    legacyMidBoss.stats.bossesBeaten = 0;
    legacyMidBoss.bossDone = { 0: true };

    const migrated = migrate(legacyMidBoss);
    assert.equal(migrated.rng, rngBefore, 'migrate must not perturb world PRNG');
    assert.equal(Array.isArray(migrated.boss.steps), true);
    assert.equal(migrated.boss.steps.length, ref.boss.steps.length);
    assert.equal(migrated.boss.steps[0].sym, ref.boss.steps[0].sym);
    assert.equal(migrated.boss.steps[0].fired, true);
    assert.equal(migrated.boss.steps[1].fired, false);
    assert.deepEqual(migrated.stats.bossesDefeated, []);

    // Older completed-act save with bossesBeaten = 2 and bossDone = { 0: true, 1: true }
    const legacyDone = makeRun({ seed: 777111 });
    legacyDone.actIdx = 2;
    legacyDone.bossDone = { 0: true, 1: true };
    legacyDone.stats.bossesBeaten = 2;
    delete legacyDone.stats.bossesDefeated;
    migrate(legacyDone);
    assert.deepEqual(legacyDone.stats.bossesDefeated, [0, 1]);
  });

  it('handles missed Boss Week cleanly and formats bossRuleLabels for all 5 bosses', () => {
    const s = makeRun();
    s.weekInAct = 3;
    maybeStartBoss(s);
    assert.ok(s.boss !== null);

    endBoss(s, false);
    assert.equal(s.boss, null);
    assert.equal(s.bossDone[0], true);
    assert.equal(s.events.some(e => e.src === 'boss'), false);
    assert.equal(s.stats.bossesBeaten, 0);
    assert.deepEqual(s.stats.bossesDefeated, []);
    assert.equal(s.boonQueue.length, 0);
    assert.equal(maybeStartBoss(s), false, 'does not re-trigger in same act after miss');

    assert.deepEqual(bossRuleLabels(BOSSES[0]), ['Interest ×2']);
    assert.deepEqual(bossRuleLabels(BOSSES[1]), ['Volatility ×1.3']);
    assert.deepEqual(bossRuleLabels(BOSSES[2]), ['Fees ×3']);
    assert.deepEqual(bossRuleLabels(BOSSES[3]), ['Volatility ×1.2', 'Shorting banned']);
    assert.deepEqual(bossRuleLabels(BOSSES[4]), ['Interest ×2.5', 'Max leverage 5x']);
  });

  it('prevents resolveDeadline from skipping Boss Week when taxwriteoff or debt cuts reduce debt <= dueRemaining', () => {
    // 1. Challenger T1.6: taxwriteoff shaves debt <= dueRemaining on d === deadlineDay - 1
    const s = makeRun();
    s.debt = 3200;
    s.weeklyDue = 860;
    s.boons.taxwriteoff = 2;
    s.cash = 40_000;
    s.t = (s.deadlineDay - 2) * TICKS_PER_DAY + 30; // day === deadlineDay - 1

    const err = openPosition(s, 'SLOP', 'long', 30_000, 1);
    assert.equal(err, null);
    const pos = s.positions[0];
    const slop = s.assets.find(a => a.sym === 'SLOP');
    slop.price *= 0.1;
    closePosition(s, pos.id);
    assert.ok(s.debt < s.weeklyDue, `expected debt (${s.debt}) < weeklyDue (${s.weeklyDue})`);
    assert.equal(s.boss, null);
    assert.equal(Boolean(s.bossDone[0]), false);

    s.t = (s.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(s);
    assert.equal(s.actIdx, 0);
    assert.ok(s.boss !== null && s.boss.act === 0);
    assert.equal(s.bossDone[0], true);
    assert.ok(s.debt > 0);
    assert.equal(captured.bossStart.at(-1)?.fromPay, true);
    assert.ok(captured.toasts.some(t => /Final Stand/.test(t.msg)));

    payDebt(s, s.debt);
    assert.equal(s.actIdx, 1);
    assert.equal(s.stats.bossesBeaten, 1);
    assert.deepEqual(s.stats.bossesDefeated, [0]);

    // 2. Edge case: debt already <= 10% (climaxKeep) on deadline day -> collect === 0, cash untouched, Boss Week launches
    const sLow = makeRun();
    sLow.debt = 500; // < 10% of $10,000 ($1,000) and < weeklyDue ($860)
    sLow.cash = 5000;
    sLow.t = (sLow.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(sLow);
    assert.equal(sLow.actIdx, 0);
    assert.equal(sLow.cash, 5000);
    assert.ok(sLow.debt > 500 && sLow.debt < 510);
    assert.ok(sLow.boss !== null && sLow.boss.act === 0);
    assert.equal(sLow.bossDone[0], true);
    payDebt(sLow, sLow.debt);
    assert.equal(sLow.actIdx, 1);
    assert.equal(sLow.stats.bossesBeaten, 1);

    // 3. Partial clamp in Act 2: climaxKeep (12k) < debt (15k) < weeklyDue (19.2k) collects excess and holds 12k
    const sPartial = makeRun();
    sPartial.actIdx = 1;
    addAssetsForAct(sPartial);
    sPartial.debt = 15_000;
    sPartial.weeklyDue = Math.round(ACTS[1].debt * ACTS[1].due); // 19,200
    sPartial.cash = 50_000;
    sPartial.t = (sPartial.deadlineDay - 1) * TICKS_PER_DAY;
    const expectedClimax = Math.round(ACTS[1].debt * BOSS_FINAL_STAND_FRAC);
    onNewDay(sPartial);
    assert.equal(sPartial.actIdx, 1);
    assert.equal(sPartial.debt, expectedClimax);
    assert.ok(sPartial.cash < 50_000);
    assert.ok(sPartial.boss !== null && sPartial.boss.act === 1);
    assert.equal(sPartial.bossDone[1], true);

    // 4. Insufficient cash for clamped collect -> missed-payment strike, no act clear, Boss Week launches
    const sMiss = makeRun();
    sMiss.actIdx = 1;
    addAssetsForAct(sMiss);
    sMiss.debt = 15_000;
    sMiss.weeklyDue = Math.round(ACTS[1].debt * ACTS[1].due);
    sMiss.cash = 100;
    sMiss.t = (sMiss.deadlineDay - 1) * TICKS_PER_DAY;
    onNewDay(sMiss);
    assert.equal(sMiss.actIdx, 1);
    assert.equal(sMiss.strikes, 1);
    assert.equal(sMiss.cash, 0);
    assert.ok(sMiss.debt > expectedClimax);
    assert.ok(sMiss.boss !== null && sMiss.boss.act === 1);
  });
});
