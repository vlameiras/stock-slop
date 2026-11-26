import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resetStorage, makeRun, stepTicks, withFixedRandom } from './helpers.js';
import { ACTS, ARCHETYPES, MODIFIERS, TICKS_PER_DAY } from '../public/js/data.js';
import { addAssetsForAct, archetypeForSeed, defaultMeta, loadRun, modifierForSeed, newRun, saveRun } from '../public/js/state.js';
import { maybeStartBoss } from '../public/js/boss.js';
import { currentOffer, queueBoon, takeBoon } from '../public/js/boons.js';
import { coinFlip, shill, spinSlots } from '../public/js/economy.js';
import { dailyDate, dailySeed } from '../public/js/daily.js';

describe('PRNG determinism & stream isolation', () => {
  beforeEach(() => {
    resetStorage();
  });

  it('same seed produces identical trajectories, moods, events, modifier, boss targets, and boon offers across 360 ticks', () => {
    const meta = defaultMeta();
    const s1 = newRun(meta, { seed: 424242 });
    const s2 = newRun(meta, { seed: 424242 });

    assert.equal(s1.modifier, s2.modifier);
    assert.ok(MODIFIERS.some(m => m.id === s1.modifier));
    assert.equal(s1.rng, s2.rng);
    assert.deepEqual(
      s1.assets.map(a => ({ sym: a.sym, price: a.price, history: a.history })),
      s2.assets.map(a => ({ sym: a.sym, price: a.price, history: a.history })),
    );

    stepTicks(s1, 360, { daily: true });
    stepTicks(s2, 360, { daily: true });

    assert.equal(s1.rng, s2.rng);
    assert.deepEqual(s1.mood, s2.mood);
    assert.deepEqual(s1.events, s2.events);
    assert.deepEqual(s1.news, s2.news);
    for (let i = 0; i < s1.assets.length; i++) {
      assert.equal(s1.assets[i].sym, s2.assets[i].sym);
      assert.equal(s1.assets[i].price, s2.assets[i].price);
      assert.deepEqual(s1.assets[i].history, s2.assets[i].history);
    }

    // Different seed diverges in asset prices
    const s3 = newRun(meta, { seed: 999999 });
    stepTicks(s3, 60, { daily: false });
    const samePrices = s1.assets.every((a, i) => a.price === s3.assets[i].price);
    assert.equal(samePrices, false);
  });

  it('same seed produces identical boss targets and boon offers', () => {
    const meta = { ...defaultMeta(), modifiersOff: true };
    const s1 = newRun(meta, { seed: 777111 });
    const s2 = newRun(meta, { seed: 777111 });

    // Trigger Boss Week in Act 1, Act 2, and Act 4
    for (const actIdx of [0, 1, 3]) {
      for (const s of [s1, s2]) {
        s.actIdx = actIdx;
        addAssetsForAct(s);
        s.boss = null;
        s.weekInAct = 3;
        s.debt = ACTS[actIdx].debt * 0.4;
        maybeStartBoss(s);
      }
      assert.deepEqual(s1.boss, s2.boss);
      assert.deepEqual(s1.events, s2.events);
    }

    // Boon offers (week + big)
    for (const s of [s1, s2]) {
      queueBoon(s, 'week');
    }
    const o1a = currentOffer(s1);
    const o2a = currentOffer(s2);
    assert.deepEqual(o1a, o2a);
    takeBoon(s1, o1a.ids[0]);
    takeBoon(s2, o2a.ids[0]);

    for (const s of [s1, s2]) {
      queueBoon(s, 'big');
    }
    assert.deepEqual(currentOffer(s1), currentOffer(s2));
  });

  it('dailySeed is deterministic and Daily Run ignores perks and modifiersOff', () => {
    const d1 = dailySeed('2026-11-24');
    const d2 = dailySeed('2026-11-24');
    const d3 = dailySeed('2026-11-25');
    assert.equal(d1, d2);
    assert.notEqual(d1, d3);
    assert.equal(dailyDate(Date.UTC(2026, 10, 24, 15, 0, 0)), '2026-11-24');

    const meta = {
      ...defaultMeta(),
      modifiersOff: true,
      perks: { trustfund: 4, connections: 2, headstart: 1, thickskull: 1, mentor: 3 },
    };
    const dailyRun = newRun(meta, { seed: d1, dailyDate: '2026-11-24' });
    const modId = modifierForSeed(d1);
    const mod = MODIFIERS.find(m => m.id === modId);
    const archId = archetypeForSeed(d1);
    const arch = ARCHETYPES.find(a => a.id === archId);

    assert.equal(dailyRun.dailyRun, '2026-11-24');
    assert.equal(dailyRun.modifier, modId);
    assert.equal(dailyRun.archetype, archId);
    assert.equal(dailyRun.cash, Math.round(ACTS[0].loan * (mod.cashMul ?? 1) * (arch.cashMul ?? 1)));
    assert.equal(dailyRun.skillPoints, mod.startSP || 0);
    assert.equal(
      dailyRun.skills.leverage || 0,
      Math.max(mod.startSkills?.leverage || 0, arch.startSkills?.leverage || 0),
    );
    assert.equal(dailyRun.maxStrikes, Math.max(2, 3 + (mod.strikeAdj || 0) + (arch.strikeAdj || 0)));
    assert.equal(dailyRun.xpMult, (mod.xpMul ?? 1) * (arch.xpMul ?? 1));
  });

  it('mid-run save/reload produces identical future prices, events, mood, and rng as an uninterrupted run', () => {
    const meta = defaultMeta();
    const s1 = newRun(meta, { seed: 314159 });
    stepTicks(s1, 150, { daily: true });

    saveRun(s1);
    const s2 = loadRun();
    assert.ok(s2 !== null, 'loadRun should return saved run');

    stepTicks(s1, 210, { daily: true });
    stepTicks(s2, 210, { daily: true });

    assert.equal(s1.rng, s2.rng);
    assert.deepEqual(s1.mood, s2.mood);
    assert.deepEqual(s1.events, s2.events);
    assert.deepEqual(s1.news, s2.news);
    for (let i = 0; i < s1.assets.length; i++) {
      assert.equal(s1.assets[i].price, s2.assets[i].price);
      assert.deepEqual(s1.assets[i].history, s2.assets[i].history);
    }
  });

  it('migrate backfills missing fields on older v2 snapshots via loadRun', () => {
    const legacyV2 = {
      v: 2,
      t: 30,
      actIdx: 0,
      cash: 1000,
      debt: 9000,
      weeklyDue: 800,
      paidThisWeek: 0,
      deadlineDay: 8,
      extensionUsed: false,
      strikes: 0,
      maxStrikes: 3,
      xp: 0,
      level: 1,
      skillPoints: 0,
      skills: {},
      xpMult: 1,
      positions: [],
      nextPosId: 1,
      assets: [],
      events: [],
      news: [],
      pawned: {},
      daily: { payday: 0, shill: 0, houseSpin: 0 },
      stats: { trades: 0, wins: 0, losses: 0, liquidations: 0, realized: 0, peakNetWorth: -8000, actsCleared: 0, casinoNet: 0, biggestWin: 0 },
      selected: 'SLOP',
      over: false,
      won: false,
    };
    localStorage.setItem('stockslop.run.v1', JSON.stringify(legacyV2));

    const loaded = loadRun();
    assert.ok(loaded !== null);
    assert.equal(typeof loaded.seed, 'number');
    assert.equal(typeof loaded.rng, 'number');
    assert.equal(loaded.modifier, null);
    assert.equal(loaded.archetype, 'degen');
    assert.equal(loaded.dailyRun, null);
    assert.deepEqual(loaded.boons, {});
    assert.deepEqual(loaded.boonQueue, []);
    assert.equal(loaded.boonOffer, null);
    assert.equal(loaded.boonRolls, 0);
    assert.deepEqual(loaded.encounterQueue, []);
    assert.equal(loaded.activeEncounter, null);
    assert.equal(loaded.encRolls, 0);
    assert.deepEqual(loaded.encSeen, []);
    assert.deepEqual(loaded.tempFx, []);
    assert.equal(loaded.encounteredThisWeek, false);
    assert.equal(loaded.weekStartDay, 1);
    assert.deepEqual(loaded.pawned, {});
    assert.deepEqual(loaded.pawnMeta, {});
    assert.deepEqual(loaded.sources, {});
    assert.deepEqual(loaded.rumorReads, {});
    assert.equal(loaded.boss, null);
    assert.deepEqual(loaded.bossDone, {});
    assert.equal(loaded.weekInAct, 1);
    assert.equal(loaded.earlyPayClaimed, false);
    assert.deepEqual(loaded.milestones, {});
    assert.equal(loaded.casinoBoost, 0);
    assert.equal(loaded.stats.bossesBeaten, 0);
    assert.deepEqual(loaded.stats.boonEarned, {});
    assert.equal(loaded.stats.winStreak, 0);
    assert.equal(loaded.stats.bestStreak, 0);

    // Migrating a snapshot with an older boonOffer lacking `rerolls`, an asset lacking `markers`, and existing streak stats
    localStorage.setItem('stockslop.run.v1', JSON.stringify({
      ...legacyV2,
      boonOffer: { src: 'week', ids: ['windfall', 'freeday', 'xpboost'] },
      assets: [{ sym: 'SLOP', name: 'SlopCorp Industries', kind: 'stock', sector: 'industrial', price: 42, anchor: 42, vol: 0.006, drift: 0.00015, history: [42], dayOpen: 42, regime: null }],
      stats: { ...legacyV2.stats, winStreak: 4, bestStreak: 7 },
    }));
    const withOffer = loadRun();
    assert.equal(withOffer.boonOffer.rerolls, 0);
    assert.deepEqual(withOffer.assets[0].markers, []);
    assert.equal(withOffer.stats.winStreak, 4);
    assert.equal(withOffer.stats.bestStreak, 7);

    // Migrating a snapshot where winStreak exceeds missing/lower bestStreak clamps bestStreak >= winStreak
    localStorage.setItem('stockslop.run.v1', JSON.stringify({
      ...legacyV2,
      stats: { ...legacyV2.stats, winStreak: 5 },
    }));
    const withStreak = loadRun();
    assert.equal(withStreak.stats.winStreak, 5);
    assert.equal(withStreak.stats.bestStreak, 5);
  });

  it('coinFlip and spinSlots never perturb world rng, mood, events, or any asset prices', () => {
    const s1 = makeRun({ seed: 555666 });
    const s2 = makeRun({ seed: 555666 });
    s2.cash = 100_000;

    for (let i = 0; i < 20; i++) {
      const cf = coinFlip(s2, 200, 'heads');
      const sp = spinSlots(s2, 200);
      assert.ok(cf !== null);
      assert.ok(sp !== null);
    }

    stepTicks(s1, 320, { daily: false });
    stepTicks(s2, 320, { daily: false });

    assert.equal(s1.rng, s2.rng);
    assert.deepEqual(s1.mood, s2.mood);
    assert.deepEqual(s1.events, s2.events);
    for (let i = 0; i < s1.assets.length; i++) {
      assert.equal(s1.assets[i].price, s2.assets[i].price);
      assert.deepEqual(s1.assets[i].history, s2.assets[i].history);
    }
  });

  it('shill (pump and backfire) never perturbs world rng, mood, events, or non-target assets', () => {
    for (const randVal of [0.99, 0.0]) {
      const s1 = makeRun({ seed: 888999 });
      const s2 = makeRun({ seed: 888999 });
      s2.skills.shill = 2;

      withFixedRandom(randVal, () => {
        shill(s2, 'SLOP');
      });

      stepTicks(s1, 320, { daily: false });
      stepTicks(s2, 320, { daily: false });

      assert.equal(s1.rng, s2.rng);
      assert.deepEqual(s1.mood, s2.mood);
      assert.deepEqual(s1.events, s2.events);
      for (let i = 0; i < s1.assets.length; i++) {
        if (s1.assets[i].sym === 'SLOP') continue;
        assert.equal(s1.assets[i].price, s2.assets[i].price);
        assert.deepEqual(s1.assets[i].history, s2.assets[i].history);
      }
    }
  });
});
