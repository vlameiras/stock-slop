import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage, stepTicks, withFixedRandom } from './helpers.js';
import { ACTS, ARCHETYPES, FEE_STEPS, SOURCES, TICKS_PER_DAY } from '../public/js/data.js';
import {
  archetypeForSeed,
  asset,
  defaultMeta,
  loadMeta,
  loadRun,
  newRun,
} from '../public/js/state.js';
import {
  archetype,
  hasSourceIntel,
  levXpMul,
  longProfitTax,
  rumorLeadBonus,
  shillMomMul,
  shillXpBonus,
  shortFeeMul,
} from '../public/js/fx.js';
import {
  closePosition,
  effectiveOpenFeeRate,
  feeRate,
  maxMargin,
  openFee,
  openPosition,
} from '../public/js/trading.js';
import {
  coinFlip,
  houseSpinStake,
  onNewDay,
  shill,
  spinSlots,
} from '../public/js/economy.js';
import { sourceAccuracy, visibleWhispers } from '../public/js/market.js';

describe('Trader Archetypes (#4)', () => {
  beforeEach(() => {
    resetStorage();
  });

  it('defines all 5 playable archetypes with required metadata', () => {
    assert.equal(ARCHETYPES.length, 5);
    assert.deepEqual(
      ARCHETYPES.map(a => a.id),
      ['degen', 'bear', 'whistleblower', 'influencer', 'pitboss'],
    );
    for (const a of ARCHETYPES) {
      assert.ok(a.icon && a.name && a.tagline && a.startDesc && a.perkDesc && a.flawDesc);
    }
  });

  it('archetypeForSeed is deterministic, covers all 5 archetypes, and governs Daily Runs', () => {
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const id = archetypeForSeed(i * 7919 + 1);
      assert.equal(id, archetypeForSeed(i * 7919 + 1));
      seen.add(id);
    }
    assert.equal(seen.size, 5);

    const meta = { ...defaultMeta(), lastArchetype: 'pitboss' };
    const dailySeed = 20261124;
    const expected = archetypeForSeed(dailySeed);
    const dRun = newRun(meta, { seed: dailySeed, dailyDate: '2026-11-24', archetype: 'bear' });
    assert.equal(dRun.archetype, expected);

    const reg = newRun(meta, { seed: 42 });
    assert.equal(reg.archetype, 'pitboss');

    const explicit = newRun(meta, { seed: 42, archetype: 'whistleblower' });
    assert.equal(explicit.archetype, 'whistleblower');

    const fallback = newRun(meta, { seed: 42, archetype: 'nonexistent' });
    assert.equal(fallback.archetype, 'degen');
  });

  it('initializes starting skills, boons, cash, strikes, and weeklyDue for all 5 archetypes', () => {
    const degen = makeRun({ archetype: 'degen' });
    assert.equal(degen.skills.leverage, 1);
    assert.equal(degen.boons.secondwind, 1);
    assert.equal(degen.cash, ACTS[0].loan);
    assert.equal(degen.maxStrikes, 3);
    assert.equal(degen.weeklyDue, Math.round(ACTS[0].debt * ACTS[0].due));

    const bear = makeRun({ archetype: 'bear' });
    assert.equal(bear.skills.short, 1);
    assert.equal(bear.boons.vulture, 1);
    assert.equal(bear.cash, ACTS[0].loan);
    assert.equal(bear.maxStrikes, 3);
    assert.equal(bear.weeklyDue, Math.round(ACTS[0].debt * ACTS[0].due));

    const wb = makeRun({ archetype: 'whistleblower' });
    assert.equal(wb.skills.chartist, 1);
    assert.equal(wb.skills.insider, 1);
    assert.equal(wb.cash, Math.round(ACTS[0].loan * 0.75));
    assert.equal(wb.maxStrikes, 3);

    const inf = makeRun({ archetype: 'influencer' });
    assert.equal(inf.skills.sidehustle, 1);
    assert.equal(inf.skills.shill, 1);
    assert.equal(inf.maxStrikes, 2);

    // Influencer + Thick Skull (+1) without gambler = 3; with Legacy Gambler (-1) = 2
    const infSkull = makeRun({ archetype: 'influencer' }, { perks: { thickskull: 1 } });
    assert.equal(infSkull.maxStrikes, 3);
    let gamblerSeed = 1;
    while (true) {
      const probe = newRun({ ...defaultMeta(), modifiersOff: false }, { seed: gamblerSeed, archetype: 'influencer' });
      if (probe.modifier === 'gambler') {
        assert.equal(probe.maxStrikes, 2);
        const withSkull = newRun(
          { ...defaultMeta(), modifiersOff: false, perks: { thickskull: 1 } },
          { seed: gamblerSeed, archetype: 'influencer' },
        );
        assert.equal(withSkull.maxStrikes, 2);
        break;
      }
      gamblerSeed++;
    }

    const pb = makeRun({ archetype: 'pitboss' });
    assert.equal(pb.skills.luck, 1);
    assert.equal(pb.boons.highroller, 1);
    assert.equal(pb.cash, ACTS[0].loan);
    assert.equal(pb.weeklyDue, Math.round(ACTS[0].debt * ACTS[0].due * 1.1));
  });

  it('applies Retail Degen +15% fees and +15% XP only on >=2x leveraged trades', () => {
    const s = makeRun({ archetype: 'degen' });
    assert.equal(levXpMul(s), 1.15);
    assert.ok(Math.abs(feeRate(s) - FEE_STEPS[0] * 1.15) < 1e-12);

    s.cash = 5000;
    asset(s, 'SLOP').price = 100;

    // 1x trade -> normal 3 XP on open, 1 XP on manual loss
    openPosition(s, 'SLOP', 'long', 500, 1);
    assert.equal(s.xp, 3);
    asset(s, 'SLOP').price = 90;
    closePosition(s, s.positions[0].id, 'manual');
    assert.equal(s.xp, 4);

    // 2x trade -> +15% XP on open, profit close, liquidation, and rescue
    s.xp = 0;
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 500, 2);
    assert.ok(Math.abs(s.xp - 3 * 1.15) < 1e-9);
    s.xp = 0;
    asset(s, 'SLOP').price = 120;
    closePosition(s, s.positions[0].id, 'manual');
    assert.ok(s.xp > 0);

    // Compare 2x profit XP against non-degen baseline
    const bear = makeRun({ archetype: 'bear' });
    bear.cash = 5000;
    bear.skills.leverage = 1;
    bear.skills.fees = 0;
    s.cash = 5000;
    s.xp = 0;
    asset(s, 'SLOP').price = 100;
    asset(bear, 'SLOP').price = 100;
    // Use short on bear vs short on degen? No, degen has +15% fees so exact pnl differs; check loss XP = 1*1.15 vs 1
    openPosition(s, 'SLOP', 'long', 500, 2);
    openPosition(bear, 'SLOP', 'long', 500, 2);
    s.xp = 0;
    bear.xp = 0;
    asset(s, 'SLOP').price = 90;
    asset(bear, 'SLOP').price = 90;
    closePosition(s, s.positions[0].id, 'manual');
    closePosition(bear, bear.positions[0].id, 'manual');
    assert.ok(Math.abs(s.xp - 1.15) < 1e-9);
    assert.equal(bear.xp, 1);
  });

  it('applies Permabear -25% short fees (incl. freeday/maxMargin) and 15% long profit tax only on winning longs', () => {
    const s = makeRun({ archetype: 'bear' });
    assert.equal(shortFeeMul(s), 0.75);
    assert.equal(longProfitTax(s), 0.15);
    assert.ok(Math.abs(feeRate(s, 'long') - FEE_STEPS[0]) < 1e-12);
    assert.ok(Math.abs(feeRate(s, 'short') - FEE_STEPS[0] * 0.75) < 1e-12);
    assert.ok(Math.abs(openFee(s, 1000, 1, 'short') - 7.5) < 1e-9);
    assert.ok(Math.abs(maxMargin(s, 1, 'short') - s.cash / 1.0075) < 1e-9);

    // Comp Account (freeday) makes short open fee 0 and consumes daily.freeUsed
    s.boons.freeday = 1;
    assert.equal(effectiveOpenFeeRate(s, 'short'), 0);
    assert.equal(openPosition(s, 'SLOP', 'short', 500, 1), null);
    assert.equal(s.daily.freeUsed, true);
    closePosition(s, s.positions[0].id, 'manual');
    s.boons.freeday = 0;

    // Long profit taxed 15%, short profit NOT taxed (vulture +20% still applies)
    s.cash = 5000;
    s.boons.vulture = 0;
    const realizedBeforeLong = s.stats.realized;
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 1000, 1); // qty 10, open fee 10
    asset(s, 'SLOP').price = 120; // value 1200, close fee 12 -> pre-tax payout 1188, pre-tax pnl 188
    closePosition(s, s.positions[0].id, 'manual');
    assert.ok(Math.abs((s.stats.realized - realizedBeforeLong) - 188 * 0.85) < 1e-9);

    // Long loss NOT taxed
    const realizedBeforeLoss = s.stats.realized;
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'long', 1000, 1);
    asset(s, 'SLOP').price = 90; // value 900, close fee 9 -> pnl -109
    closePosition(s, s.positions[0].id, 'manual');
    assert.ok(Math.abs((s.stats.realized - realizedBeforeLoss) - -109) < 1e-9);

    // Short profit untaxed (+ vulture bonus)
    s.boons.vulture = 1;
    const realizedBeforeShort = s.stats.realized;
    asset(s, 'SLOP').price = 100;
    openPosition(s, 'SLOP', 'short', 1000, 1); // qty 10, open fee 7.5
    asset(s, 'SLOP').price = 80; // value 1200, close fee 6 -> base pnl 194, +20% vulture = 232.8
    closePosition(s, s.positions[0].id, 'manual');
    assert.ok(Math.abs((s.stats.realized - realizedBeforeShort) - 194 * 1.2) < 1e-9);
  });

  it('applies Whistleblower +5 tick rumor lead and unlocks source accuracy', () => {
    const wb = makeRun({ archetype: 'whistleblower' });
    const bear = makeRun({ archetype: 'bear' });
    assert.equal(rumorLeadBonus(wb), 5);
    assert.equal(hasSourceIntel(wb), true);
    assert.equal(hasSourceIntel(bear), false);
    assert.equal(sourceAccuracy(bear, 'penelope'), null);
    assert.equal(sourceAccuracy(wb, 'boss'), null);
    assert.ok(Math.abs(sourceAccuracy(wb, 'penelope') - (1 - SOURCES.penelope.fake)) < 1e-9);

    // Event at fireAt = 21: visible to wb at t=0 (16 + 5 = 21), NOT visible to regular insider=1 (16)
    const ev = { id: 1, fireAt: 21, type: 'pump', sym: 'SLOP', text: 'test', fake: false, conf: 0.8, src: 'penelope' };
    wb.events = [{ ...ev }];
    bear.skills.insider = 1;
    bear.events = [{ ...ev }];
    assert.equal(visibleWhispers(wb).length, 1);
    assert.equal(visibleWhispers(bear).length, 0);

    // If insider === 0 and tipster === 0, rumorLeadBonus does not grant whispers
    wb.skills.insider = 0;
    assert.equal(visibleWhispers(wb).length, 0);
  });

  it('applies Finfluencer +10 shill XP, 1.25x shill momentum, and 2-strike game over', () => {
    const inf = makeRun({ archetype: 'influencer' });
    const bear = makeRun({ archetype: 'bear' });
    bear.skills.shill = 1;
    assert.equal(shillXpBonus(inf), 10);
    assert.equal(shillMomMul(inf), 1.25);

    withFixedRandom(0.99, () => {
      shill(inf, 'SLOP');
      shill(bear, 'SLOP');
    });
    assert.equal(inf.xp, 10);
    assert.equal(bear.xp, 0);
    const infRegime = asset(inf, 'SLOP').regime;
    const bearRegime = asset(bear, 'SLOP').regime;
    assert.ok(Math.abs(infRegime.drift - bearRegime.drift * 1.25) < 1e-12);

    // 2 strikes triggers gameOver for Finfluencer
    inf.cash = 0;
    stepTicks(inf, TICKS_PER_DAY * 7, { daily: true });
    assert.equal(inf.strikes, 1);
    assert.equal(inf.over, false);
    inf.cash = 0;
    stepTicks(inf, TICKS_PER_DAY * 7, { daily: true });
    assert.equal(inf.strikes, 2);
    assert.equal(inf.over, true);
  });

  it('applies Pit Boss 1.5x House Spin, 2x High Roller win charge, and +10% weeklyDue across weeks', () => {
    const pb = makeRun({ archetype: 'pitboss' });
    const bear = makeRun({ archetype: 'bear' });
    bear.skills.luck = 1;
    bear.boons.highroller = 1;

    assert.equal(houseSpinStake(bear), 50);
    assert.equal(houseSpinStake(pb), 75);

    // Coin flip win charges High Roller 2x faster on Pit Boss than Bear
    pb.cash = 5000;
    bear.cash = 5000;
    withFixedRandom(0.0, () => {
      coinFlip(pb, 1000, 'heads');
      coinFlip(bear, 1000, 'heads');
    });
    assert.ok(Math.abs(pb.casinoBoost - 0.1) < 1e-9);
    assert.ok(Math.abs(bear.casinoBoost - 0.05) < 1e-9);

    // Coin flip loss uses 1x charge (not 2x)
    pb.casinoBoost = 0;
    withFixedRandom(0.99, () => {
      coinFlip(pb, 1000, 'heads');
    });
    assert.ok(Math.abs(pb.casinoBoost - 0.05) < 1e-9);

    // Free House Spin honors 1.5x stake
    const freeRes = spinSlots(pb, 0, { free: true });
    assert.equal(freeRes.stake, 75);

    // Week 2 due preserves 1.1x dueMul
    pb.cash = pb.weeklyDue + 500;
    stepTicks(pb, TICKS_PER_DAY * 7, { daily: true });
    assert.equal(pb.weekInAct, 2);
    assert.equal(pb.weeklyDue, Math.round(pb.debt * ACTS[0].due * 1.1));
  });

  it('migrates legacy saves and meta cleanly without breaking world PRNG across archetypes', () => {
    assert.equal(loadMeta().lastArchetype, 'degen');
    localStorage.setItem('stockslop.run.v1', JSON.stringify({ v: 2, t: 10, over: false }));
    const migrated = loadRun();
    assert.equal(migrated.archetype, 'degen');
    assert.equal(archetype(migrated).id, 'degen');

    const runs = ARCHETYPES.map(a => newRun({ ...defaultMeta(), modifiersOff: true }, { seed: 98765, archetype: a.id }));
    for (const r of runs) stepTicks(r, 180, { daily: false });
    const base = runs[0];
    const stripSeen = evs => evs.map(({ seen, ...rest }) => rest);
    for (const r of runs.slice(1)) {
      assert.equal(r.rng, base.rng);
      assert.deepEqual(r.mood, base.mood);
      assert.deepEqual(stripSeen(r.events), stripSeen(base.events));
      for (let i = 0; i < base.assets.length; i++) {
        assert.equal(r.assets[i].price, base.assets[i].price);
      }
    }
  });
});
