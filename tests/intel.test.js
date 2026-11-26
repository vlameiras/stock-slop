import './helpers.js';
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeRun, resetStorage, stepTicks, withFixedRandom } from './helpers.js';
import { ASSETS, HISTORY_LEN, SOURCES, TICKS_PER_DAY } from '../public/js/data.js';
import { addAssetsForAct, asset, defaultMeta, loadRun, newRun } from '../public/js/state.js';
import {
  ASSET_TYPES,
  EVENT_LEAD,
  INSIDER_LEAD,
  PUBLIC_LEAD,
  PUBLIC_SOURCES,
  RUGDAR_LEAD,
  confLabel,
  isPublicChatterEvent,
  isWhisperVisible,
  makeAsset,
  pushMarker,
  resolveSourceRead,
  shill,
  sourceAccuracy,
  sourceRecord,
  stepMarket,
  visibleWhispers,
  whisperDirection,
  whisperLeads,
  whisperSpilloverTargets,
  whisperTier,
} from '../public/js/market.js';
import { openPosition } from '../public/js/trading.js';
import { drawChart, markerPlotPoints } from '../public/js/chart.js';
import { G } from '../public/js/ctx.js';
import { initUI, openModal, render, resetUI } from '../public/js/ui.js';
import { bus } from '../public/js/util.js';

const toasts = [];
bus.on('toast', t => toasts.push(t));

function makeMockCanvas(w = 600, h = 300) {
  const ctx = {
    font: '',
    textBaseline: '',
    textAlign: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: '',
    globalAlpha: 1,
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    stroke() {},
    fill() {},
    arc() {},
    fillRect() {},
    fillText() {},
    setLineDash() {},
    measureText(str) { return { width: String(str).length * 6 }; },
    createLinearGradient() { return { addColorStop() {} }; },
  };
  return {
    clientWidth: w,
    clientHeight: h,
    width: w,
    height: h,
    getContext() { return ctx; },
  };
}

describe('Market Intel & Chart Pins (#7)', () => {
  beforeEach(() => {
    resetStorage();
    toasts.length = 0;
  });

  it('exposes Public Chatter (~6t) only for named-source asset events and never sets seenAt', () => {
    assert.equal(PUBLIC_LEAD, 6);
    assert.equal(EVENT_LEAD, 40);
    assert.deepEqual(INSIDER_LEAD, [0, 16, 24, 32]);
    assert.equal(RUGDAR_LEAD, 25);

    const s = makeRun({ archetype: 'degen' }); // 0 Intel skills
    assert.deepEqual(whisperLeads(s), { pub: 6, insider: 0, rugdar: 0 });

    const namedSources = ['chad', 'penelope', 'dave', 'mike', 'dennis'];
    for (const src of namedSources) {
      assert.equal(PUBLIC_SOURCES.has(src), true);
      const evAt7 = { id: 1, fireAt: 7, type: 'pump', sym: 'SLOP', text: 'too early', fake: false, conf: 0.7, src };
      const evAt6 = { id: 2, fireAt: 6, type: 'dump', sym: 'SLOP', text: 'breaking', fake: false, conf: 0.7, src };
      assert.equal(isPublicChatterEvent(evAt7), true);
      assert.equal(isWhisperVisible(s, evAt7), false);
      assert.equal(isWhisperVisible(s, evAt6), true);
    }

    // Non-asset, linda, noise, and boss events are excluded from Public Chatter
    const nonPublic = [
      { id: 10, fireAt: 3, type: 'marketUp', sym: null, sector: null, text: 'linda', fake: false, conf: 0.9, src: 'linda' },
      { id: 11, fireAt: 3, type: 'sectorUp', sym: null, sector: 'tech', text: 'sector', fake: false, conf: 0.9, src: 'penelope' },
      { id: 12, fireAt: 3, type: 'noise', sym: null, sector: null, text: 'noise', fake: false, conf: 0.5, src: 'mike' },
      { id: 13, fireAt: 3, type: 'pump', sym: 'SLOP', sector: null, text: 'boss', fake: false, conf: 0.99, src: 'boss' },
    ];
    s.events = [
      ...nonPublic,
      { id: 14, fireAt: 6, type: 'moon', sym: 'MOONPUP', text: 'chad moon', fake: false, conf: 0.8, src: 'chad' },
      { id: 15, fireAt: 7, type: 'pump', sym: 'GRUG', text: 'not yet', fake: false, conf: 0.8, src: 'penelope' },
    ];

    const ws = visibleWhispers(s);
    assert.equal(ws.length, 1);
    assert.equal(ws[0].id, 14);
    assert.equal(ws[0].seen, true);
    assert.equal('seenAt' in ws[0], false);
    assert.equal(whisperTier(s, ws[0]), 'public');
  });

  it('implements tiered Insider I/II/III, Whistleblower, Tipster, Wiretap, Rug-dar, and helper metadata', () => {
    const s = makeRun({ archetype: 'bear' });
    const makeEv = (id, fireAt, type = 'pump', sym = 'GRUG', src = 'penelope') => ({
      id, fireAt, type, sym, text: 'ev', fake: false, conf: 0.82, src,
    });

    // Insider I (16t), II (24t), III (32t)
    s.skills.insider = 1;
    assert.equal(whisperLeads(s).insider, 16);
    assert.equal(isWhisperVisible(s, makeEv(1, 16)), true);
    assert.equal(isWhisperVisible(s, makeEv(2, 17)), false);

    s.skills.insider = 2;
    assert.equal(whisperLeads(s).insider, 24);
    assert.equal(isWhisperVisible(s, makeEv(3, 24)), true);
    assert.equal(isWhisperVisible(s, makeEv(4, 25)), false);

    s.skills.insider = 3;
    assert.equal(whisperLeads(s).insider, 32);
    assert.equal(isWhisperVisible(s, makeEv(5, 32)), true);
    assert.equal(isWhisperVisible(s, makeEv(6, 33)), false);

    // Tip Line (+8t/stack) + Whistleblower (+5t)
    s.boons.tipster = 1;
    assert.equal(whisperLeads(s).insider, 40);
    assert.equal(isWhisperVisible(s, makeEv(7, 40)), true);

    const wb = makeRun({ archetype: 'whistleblower' }); // insider 1 + rumorLead 5 = 21
    assert.equal(whisperLeads(wb).insider, 21);
    assert.equal(isWhisperVisible(wb, makeEv(8, 21)), true);
    assert.equal(isWhisperVisible(wb, makeEv(9, 22)), false);

    // Wiretap preserves 12t when insider === 0
    const wt = makeRun({ archetype: 'bear' });
    wt.boons.wiretap = 1;
    assert.equal(whisperLeads(wt).insider, 12);
    assert.equal(isWhisperVisible(wt, makeEv(10, 12)), true);
    assert.equal(isWhisperVisible(wt, makeEv(11, 13)), false);

    // Rug-dar (25t strictly on rug)
    const rd = makeRun({ archetype: 'bear' });
    rd.skills.rugdar = 1;
    const rug25 = makeEv(12, 25, 'rug', 'MOONPUP', 'dave');
    const rug26 = makeEv(13, 26, 'rug', 'MOONPUP', 'dave');
    const pump25 = makeEv(14, 25, 'pump', 'GRUG', 'penelope');
    assert.equal(isWhisperVisible(rd, rug25), true);
    assert.equal(isWhisperVisible(rd, rug26), false);
    assert.equal(isWhisperVisible(rd, pump25), false);
    assert.equal(whisperTier(rd, rug25), 'rugdar');

    // Tier precedence: rugdar <= 25 overrides insider; > 25 falls back to insider
    rd.skills.insider = 3;
    assert.equal(whisperTier(rd, rug25), 'rugdar');
    assert.equal(whisperTier(rd, makeEv(15, 30, 'rug', 'MOONPUP', 'dave')), 'insider');
    assert.equal(whisperTier(s, makeEv(16, 4, 'pump', 'SLOP', 'chad')), 'insider');

    // Direction & confidence helpers
    assert.equal(whisperDirection({ type: 'pump' }), 'bull');
    assert.equal(whisperDirection({ type: 'moon' }), 'bull');
    assert.equal(whisperDirection({ type: 'sectorUp' }), 'bull');
    assert.equal(whisperDirection({ type: 'marketUp' }), 'bull');
    assert.equal(whisperDirection({ type: 'squeeze' }), 'bull');
    assert.equal(whisperDirection({ type: 'dump' }), 'bear');
    assert.equal(whisperDirection({ type: 'sectorDown' }), 'bear');
    assert.equal(whisperDirection({ type: 'marketDown' }), 'bear');
    assert.equal(whisperDirection({ type: 'panic' }), 'bear');
    assert.equal(whisperDirection({ type: 'rug' }), 'rug');
    assert.equal(whisperDirection({ type: 'noise' }), 'info');
    assert.equal(confLabel(0.75), 'reliable');
    assert.equal(confLabel(0.55), 'iffy');
    assert.equal(confLabel(0.30), 'dubious');

    // Spillover targets: Act 2 has GRUG & NVDUH in 'tech' sector; rug has no spillover
    s.actIdx = 1;
    addAssetsForAct(s);
    assert.deepEqual(whisperSpilloverTargets(s, { type: 'pump', sym: 'GRUG' }), ['NVDUH']);
    assert.deepEqual(whisperSpilloverTargets(s, { type: 'dump', sym: 'NVDUH' }), ['GRUG']);
    assert.deepEqual(whisperSpilloverTargets(s, { type: 'rug', sym: 'MOONPUP' }), []);
    assert.deepEqual(whisperSpilloverTargets(s, { type: 'marketUp', sym: null }), []);
  });

  it('resolves fake rumors cleanly with fizzle news & source accuracy only when seen', () => {
    // Exposed fake rumor in Public Chatter (0 Intel) -> e.seen becomes true -> fizzle news + wrong++
    const s = makeRun({ archetype: 'degen' });
    s.events = [
      { id: 1, fireAt: 3, type: 'pump', sym: 'SLOP', text: 'fake pump', fake: true, conf: 0.3, src: 'chad' },
    ];
    stepTicks(s, 3);
    assert.equal(sourceRecord(s, 'chad').wrong, 1);
    assert.equal(sourceRecord(s, 'chad').right, 0);
    assert.equal(s.news.length, 1);
    assert.equal(s.news[0].tone, 'info');
    assert.equal(s.news[0].src, 'chad');
    assert.equal(asset(s, 'SLOP').markers.length, 0);

    // Unseen fake event (e.g., non-public event firing directly without entering whisper window) -> no wrong++, no fizzle news
    const sUnseen = makeRun({ archetype: 'degen' });
    sUnseen.events = [
      { id: 2, fireAt: 1, type: 'pump', sym: 'SLOP', text: 'boss fake', fake: true, conf: 0.2, src: 'linda' },
    ];
    stepTicks(sUnseen, 1);
    assert.equal(sourceRecord(sUnseen, 'linda').wrong, 0);
    assert.equal(sUnseen.news.length, 0);

    // Real asset event increments right++
    const sReal = makeRun({ archetype: 'degen' });
    sReal.events = [
      { id: 3, fireAt: 2, type: 'dump', sym: 'SLOP', text: 'real dump', fake: false, conf: 0.9, src: 'penelope' },
    ];
    stepTicks(sReal, 2);
    assert.equal(sourceRecord(sReal, 'penelope').right, 1);
    assert.equal(sourceRecord(sReal, 'penelope').wrong, 0);
  });

  it('records, prunes, migrates, and plots a.markers and renders canvas pins cleanly', () => {
    const freshAsset = makeAsset(ASSETS[0], 42);
    assert.deepEqual(freshAsset.markers, []);

    const s = makeRun({ archetype: 'influencer' });
    s.actIdx = 1;
    addAssetsForAct(s);
    s.events = [
      { id: 1, fireAt: 1, type: 'pump', sym: 'SLOP', text: 'Pump it', fake: false, conf: 0.9, src: 'penelope' },
      { id: 2, fireAt: 2, type: 'dump', sym: 'SLOP', text: 'Dump it', fake: false, conf: 0.9, src: 'dave' },
      { id: 3, fireAt: 3, type: 'moon', sym: 'SLOP', text: 'Moon it', fake: false, conf: 0.9, src: 'chad' },
      { id: 4, fireAt: 4, type: 'rug', sym: 'MOONPUP', text: 'Rugged', fake: false, conf: 0.9, src: 'dave' },
      { id: 5, fireAt: 5, type: 'sectorUp', sym: null, sector: 'tech', text: 'Tech rally', fake: false, conf: 0.9, src: 'penelope' },
      { id: 6, fireAt: 6, type: 'marketDown', sym: null, sector: null, text: 'Macro drop', fake: false, conf: 0.9, src: 'linda' },
      { id: 7, fireAt: 7, type: 'squeeze', sym: 'HODL', text: 'Boss squeeze', fake: false, conf: 0.99, src: 'boss' },
      { id: 8, fireAt: 8, type: 'pump', sym: 'BAGS', text: 'Boss tip', fake: false, conf: 0.99, src: 'boss' },
      { id: 9, fireAt: 9, type: 'pump', sym: 'SLOP', text: 'Fake pump', fake: true, conf: 0.2, src: 'chad' },
    ];
    stepTicks(s, 10);

    const slopMarkers = asset(s, 'SLOP').markers;
    assert.equal(slopMarkers.some(m => m.t === 1 && m.type === 'pump' && m.icon === '▲' && m.tone === 'good'), true);
    assert.equal(slopMarkers.some(m => m.t === 2 && m.type === 'dump' && m.icon === '▼' && m.tone === 'bad'), true);
    assert.equal(slopMarkers.some(m => m.t === 3 && m.type === 'moon' && m.icon === '🚀' && m.tone === 'good'), true);
    assert.equal(slopMarkers.some(m => m.t === 6 && m.type === 'marketDown' && m.icon === '▼'), true);
    assert.equal(slopMarkers.some(m => m.t === 9), false); // fake fizzle never adds marker

    assert.equal(asset(s, 'MOONPUP').markers.some(m => m.t === 4 && m.type === 'rug' && m.icon === '💀' && m.tone === 'bad'), true);
    assert.equal(asset(s, 'GRUG').markers.some(m => m.t === 5 && m.type === 'sectorUp' && m.icon === '▲'), true);
    assert.equal(asset(s, 'NVDUH').markers.some(m => m.t === 5 && m.type === 'sectorUp' && m.icon === '▲'), true);
    assert.equal(asset(s, 'HODL').markers.some(m => m.t === 7 && m.icon === '⚠️'), true);
    assert.equal(asset(s, 'BAGS').markers.some(m => m.t === 8 && m.type === 'boss' && m.icon === '⚠️'), true);

    // Shill pump & backfire markers
    withFixedRandom(0.99, () => shill(s, 'SLOP'));
    withFixedRandom(0.0, () => shill(s, 'SLOP'));
    const shillMarkers = asset(s, 'SLOP').markers.filter(m => m.type === 'shill');
    assert.equal(shillMarkers.length, 2);
    assert.equal(shillMarkers[0].icon, '📣');
    assert.equal(shillMarkers[0].tone, 'good');
    assert.equal(shillMarkers[1].tone, 'bad');

    // Pruning at HISTORY_LEN boundary: marker at t = 1 stays at s.t = 300 (idx 0) and is pruned at s.t = 301
    const sPrune = makeRun({ seed: 777 });
    const slop = asset(sPrune, 'SLOP');
    sPrune.t = 1;
    pushMarker(sPrune, slop, { type: 'pump', tone: 'good', icon: '▲', label: 't1' });
    stepTicks(sPrune, 299 - sPrune.t); // now sPrune.t = 299 -> step 1 more to 300
    assert.equal(slop.markers.some(m => m.t === 1), true);
    stepTicks(sPrune, 1); // sPrune.t === 300 === HISTORY_LEN -> minT = 1
    assert.equal(slop.markers.some(m => m.t === 1), true);
    stepTicks(sPrune, 1); // sPrune.t === 301 -> minT = 2 -> t=1 pruned
    assert.equal(slop.markers.some(m => m.t === 1), false);

    // markerPlotPoints coordinate mapping
    assert.deepEqual(
      markerPlotPoints(200, 10, [{ t: 10, icon: '▲' }, { t: 5, icon: '▼' }]).map(p => p.idx),
      [194, 199],
    );
    assert.deepEqual(
      markerPlotPoints(HISTORY_LEN, 350, [
        { t: 50, icon: 'old' },
        { t: 51, icon: 'edge' },
        { t: 350, icon: 'now' },
        { t: 351, icon: 'future' },
      ]).map(p => ({ idx: p.idx, icon: p.marker.icon })),
      [
        { idx: 0, icon: 'edge' },
        { idx: 299, icon: 'now' },
      ],
    );

    // drawChart with Canvas2D mock populates de-overlapped _pinHits
    const canvas = makeMockCanvas(600, 300);
    const chartAsset = {
      history: Array.from({ length: 200 }, (_, i) => 100 + Math.sin(i / 10) * 5),
      dayOpen: 100,
      markers: [
        { t: 198, type: 'pump', tone: 'good', icon: '▲', label: 'Pump 1' },
        { t: 199, type: 'shill', tone: 'good', icon: '📣', label: 'Shill' },
      ],
    };
    drawChart(canvas, chartAsset, { tick: 200 });
    assert.equal(canvas._pinHits.length, 2);
    const [h0, h1] = canvas._pinHits;
    assert.ok(Math.abs(h0.y - h1.y) >= 14 || Math.abs(h0.x - h1.x) >= 16);

    // Edge-clamped bx collision: t=194 and t=200 on 600x300 both clamp near right edge
    const edgeCanvas = makeMockCanvas(600, 300);
    drawChart(edgeCanvas, {
      history: Array.from({ length: 200 }, () => 100),
      dayOpen: 100,
      markers: [
        { t: 194, type: 'pump', tone: 'good', icon: '▲', label: 'P1' },
        { t: 200, type: 'shill', tone: 'good', icon: '📣', label: 'P2' },
      ],
    }, { tick: 200 });
    assert.equal(edgeCanvas._pinHits.length, 2);
    const [e0, e1] = edgeCanvas._pinHits;
    assert.ok(Math.hypot(e0.x - e1.x, e0.y - e1.y) >= 16, `expected edge pins >=16px apart, got ${Math.hypot(e0.x - e1.x, e0.y - e1.y)}`);

    // 4 same-tick markers at top peak (t=200, peak=200) must maintain >=14px pairwise separation
    const peakCanvas = makeMockCanvas(600, 300);
    drawChart(peakCanvas, {
      history: Array.from({ length: 200 }, (_, i) => (i === 199 ? 200 : 100)),
      dayOpen: 100,
      markers: ['📣', '▲', '⚠️', '🚀'].map((icon, i) => ({ t: 200, type: 'pump', tone: 'good', icon, label: `M${i}` })),
    }, { tick: 200 });
    assert.equal(peakCanvas._pinHits.length, 4);
    for (let i = 0; i < peakCanvas._pinHits.length; i++) {
      for (let j = i + 1; j < peakCanvas._pinHits.length; j++) {
        const a = peakCanvas._pinHits[i], b = peakCanvas._pinHits[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        assert.ok(dist >= 14, `expected top-peak pins ${i}&${j} >=14px apart, got ${dist}`);
      }
    }

    // 4 same-tick bad markers at bottom trough (t=200, trough=50) must maintain >=14px pairwise separation
    const troughCanvas = makeMockCanvas(600, 300);
    drawChart(troughCanvas, {
      history: Array.from({ length: 200 }, (_, i) => (i === 199 ? 50 : 100)),
      dayOpen: 100,
      markers: ['💀', '▼', '⚠️', '📣'].map((icon, i) => ({ t: 200, type: 'dump', tone: 'bad', icon, label: `B${i}` })),
    }, { tick: 200 });
    assert.equal(troughCanvas._pinHits.length, 4);
    for (let i = 0; i < troughCanvas._pinHits.length; i++) {
      for (let j = i + 1; j < troughCanvas._pinHits.length; j++) {
        const a = troughCanvas._pinHits[i], b = troughCanvas._pinHits[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        assert.ok(dist >= 14, `expected bottom-trough pins ${i}&${j} >=14px apart, got ${dist}`);
      }
    }

    // migrate(s) backfills a.markers and s.rumorReads
    localStorage.setItem('stockslop.run.v1', JSON.stringify({
      v: 2,
      t: 20,
      over: false,
      assets: [{ sym: 'SLOP', name: 'SlopCorp', kind: 'stock', sector: 'industrial', price: 42, anchor: 42, vol: 0.006, drift: 0.00015, history: [42], dayOpen: 42 }],
    }));
    const migrated = loadRun();
    assert.deepEqual(migrated.rumorReads, {});
    assert.deepEqual(migrated.assets[0].markers, []);
  });

  it('awards Source Read / Counter-Trader XP + toast once per eventId with zero s.rng calls', () => {
    const s = makeRun({ archetype: 'bear' }); // short unlocked, 0 insider
    s.cash = 10_000;
    asset(s, 'SLOP').price = 100;

    // 1. Fading a fake pump (short during Chad's public chatter) -> +10 XP
    const fakePump = { id: 101, fireAt: 4, type: 'pump', sym: 'SLOP', text: 'chad fake', fake: true, conf: 0.3, src: 'chad' };
    s.events = [fakePump];
    assert.equal(openPosition(s, 'SLOP', 'short', 500, 1), null);
    assert.deepEqual(s.positions[0].sourceRead, { eventId: 101, src: 'chad', type: 'pump' });

    // Open a duplicate position on the same eventId to test anti-farming guard
    assert.equal(openPosition(s, 'SLOP', 'short', 500, 1), null);

    const xpBeforeFade = s.xp;
    const rngBefore = s.rng;
    toasts.length = 0;
    stepTicks(s, 4);
    assert.equal(s.rumorReads[101], true);
    assert.equal(s.xp - xpBeforeFade, 10);
    assert.equal(toasts.filter(t => t.tone === 'good' && t.msg.includes('faded')).length, 1);

    // Calling resolveSourceRead again never double-awards
    assert.equal(resolveSourceRead(s, { ...fakePump, seen: true }), false);
    assert.equal(s.xp - xpBeforeFade, 10);
    // Note: s.rng changed only from stepTicks' 4 ticks, not from resolveSourceRead; verify resolveSourceRead leaves s.rng untouched
    const sClean = makeRun({ archetype: 'bear' });
    sClean.events = [{ ...fakePump }];
    stepTicks(sClean, 4);
    assert.equal(s.rng, sClean.rng);
    assert.notEqual(rngBefore, s.rng);

    // 2. Riding a real call (long during Penelope's real pump) -> +8 XP
    const sRide = makeRun({ archetype: 'degen' });
    sRide.cash = 10_000;
    const realPump = { id: 202, fireAt: 3, type: 'pump', sym: 'SLOP', text: 'penelope real', fake: false, conf: 0.9, src: 'penelope' };
    sRide.events = [realPump];
    assert.equal(openPosition(sRide, 'SLOP', 'long', 500, 1), null);
    const xpBeforeRide = sRide.xp;
    toasts.length = 0;
    stepTicks(sRide, 3);
    assert.equal(sRide.rumorReads[202], true);
    assert.equal(sRide.xp - xpBeforeRide, 8);
    assert.equal(toasts.filter(t => t.tone === 'good' && t.msg.includes('nailed it')).length, 1);

    // 3. Betting the wrong side (long on fake pump, or opening outside rumor window) gives 0 Source Read XP
    const sWrong = makeRun({ archetype: 'degen' });
    sWrong.cash = 10_000;
    sWrong.events = [{ id: 303, fireAt: 4, type: 'pump', sym: 'SLOP', text: 'fake', fake: true, conf: 0.2, src: 'chad' }];
    openPosition(sWrong, 'SLOP', 'long', 500, 1);
    const xpBeforeWrong = sWrong.xp;
    stepTicks(sWrong, 4);
    assert.equal(sWrong.rumorReads[303], undefined);
    assert.equal(sWrong.xp, xpBeforeWrong);

    const sNoRumor = makeRun({ archetype: 'degen' });
    sNoRumor.cash = 10_000;
    sNoRumor.events = [{ id: 404, fireAt: 20, type: 'pump', sym: 'SLOP', text: 'too early', fake: false, conf: 0.9, src: 'penelope' }];
    openPosition(sNoRumor, 'SLOP', 'long', 500, 1);
    assert.equal(sNoRumor.positions[0].sourceRead, undefined);
  });

  it('preserves strict dual-stream PRNG determinism across market intel, markers, and player actions', () => {
    const meta = defaultMeta();
    const s1 = newRun(meta, { seed: 246810 });
    const s2 = newRun(meta, { seed: 246810 });

    stepTicks(s1, 360, { daily: true });
    stepTicks(s2, 360, { daily: true });

    assert.equal(s1.rng, s2.rng);
    assert.deepEqual(s1.events, s2.events);
    assert.deepEqual(s1.news, s2.news);
    assert.deepEqual(s1.sources, s2.sources);
    assert.deepEqual(
      s1.assets.map(a => a.markers),
      s2.assets.map(a => a.markers),
    );

    // Calling intel helpers + player actions on s3 never disturbs s.rng or non-target assets
    const s3 = newRun(meta, { seed: 135791 });
    const s4 = newRun(meta, { seed: 135791 });
    s4.cash = 50_000;
    s4.skills.shill = 2;
    s4.skills.short = 1;

    stepTicks(s3, 120, { daily: false });
    stepTicks(s4, 120, { daily: false });

    const rngBefore = s4.rng;
    for (const e of visibleWhispers(s4)) {
      whisperTier(s4, e);
      whisperDirection(e);
      whisperSpilloverTargets(s4, e);
      sourceRecord(s4, e.src);
      sourceAccuracy(s4, e.src);
    }
    withFixedRandom(0.99, () => shill(s4, 'SLOP'));
    openPosition(s4, 'GRUG', 'long', 500, 1);
    assert.equal(s4.rng, rngBefore);

    stepTicks(s3, 240, { daily: false });
    stepTicks(s4, 240, { daily: false });

    assert.equal(s3.rng, s4.rng);
    assert.deepEqual(s3.events, s4.events);
    for (let i = 0; i < s3.assets.length; i++) {
      if (s3.assets[i].sym === 'SLOP') continue;
      assert.equal(s3.assets[i].price, s4.assets[i].price);
      assert.deepEqual(s3.assets[i].markers, s4.assets[i].markers);
    }
  });

  it('handles #source-tip hover lifecycle, newsKey intel invalidation, and #chart-regime rug-risk cleanly', () => {
    const origDoc = globalThis.document;
    const origWin = globalThis.window;
    const origGs = G.s;

    function makeEl(id = '', extra = {}) {
      const listeners = {};
      const classes = new Set();
      const el = {
        id,
        hidden: false,
        disabled: false,
        value: '',
        textContent: '',
        innerHTML: '',
        className: '',
        style: {},
        dataset: {},
        children: [],
        firstChild: { textContent: '' },
        offsetWidth: 200,
        offsetHeight: 80,
        isConnected: true,
        classList: {
          toggle(c, force) {
            if (force === undefined) {
              if (classes.has(c)) { classes.delete(c); return false; }
              classes.add(c); return true;
            }
            if (force) classes.add(c); else classes.delete(c);
            return !!force;
          },
          add(c) { classes.add(c); },
          remove(c) { classes.delete(c); },
          contains(c) { return classes.has(c); },
        },
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        dispatch(type, ev = {}) {
          for (const fn of (listeners[type] || [])) fn({ target: el, stopPropagation() {}, preventDefault() {}, ...ev });
        },
        closest() { return null; },
        contains(other) { return other === el; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        getBoundingClientRect() { return { left: 20, top: 120, bottom: 136, width: 80, height: 16 }; },
        focus() {},
        select() {},
        ...extra,
      };
      return el;
    }

    const byId = new Map();
    const chartEl = makeMockCanvas(600, 300);
    Object.assign(chartEl, makeEl('#chart', {
      clientWidth: 600,
      clientHeight: 300,
      getContext: makeMockCanvas(600, 300).getContext,
    }));
    byId.set('#chart', chartEl);

    const regEl = makeEl('#chart-regime');
    const tipEl = makeEl('#source-tip');
    tipEl.hidden = true;
    const pinTipEl = makeEl('#chart-pin-tip');
    pinTipEl.hidden = true;
    const modalRootEl = makeEl('#modal-root');
    modalRootEl.hidden = true;
    const whispersEl = makeEl('#whispers', {
      _hover: false,
      _hovered: null,
      _badges: [],
      matches(sel) { return sel === ':hover' ? !!this._hover : false; },
      querySelector(sel) {
        const symMatch = sel.match(/\[data-sym="([^"]+)"\]/);
        const srcMatch = sel.match(/\[data-src="([^"]+)"\]/);
        const wantHover = sel.includes(':hover');
        const wantFocus = sel.includes(':focus');
        const wantSym = symMatch ? symMatch[1] : null;
        const wantSrc = srcMatch ? srcMatch[1] : null;
        return this._badges.find(b =>
          b.isConnected
          && (!wantSym || b._sym === wantSym)
          && (!wantSrc || b.dataset.src === wantSrc)
          && (!wantHover || b._hover || (this._hovered && this._hovered.src === b.dataset.src && (!this._hovered.sym || this._hovered.sym === b._sym)))
          && (!wantFocus || b._focus)
        ) || null;
      },
    });
    Object.defineProperty(whispersEl, 'innerHTML', {
      get() { return this._html || ''; },
      set(v) {
        this._html = v;
        for (const prev of this._badges) prev.isConnected = false;
        const badges = [];
        const chunks = String(v).split('<div class="whisper ').slice(1);
        for (const chunk of chunks) {
          const sym = (chunk.match(/data-sym="([^"]+)"/) || [])[1] || '';
          const row = makeEl('', { dataset: { sym } });
          for (const m of chunk.matchAll(/data-src="([^"]+)"/g)) {
            const src = m[1];
            const badge = makeEl('', {
              _sym: sym,
              _hover: false,
              _focus: false,
              dataset: { src },
              closest(sel) {
                if (sel.includes('.src-badge')) return badge;
                if (sel.includes('[data-sym]')) return row;
                if (sel === '#whispers') return whispersEl;
                return null;
              },
            });
            badges.push(badge);
          }
        }
        this._badges = badges;
      },
    });
    const newsEl = makeEl('#news');
    const docListeners = {};

    const getEl = sel => {
      if (sel === '.stat.due') return byId.get('.stat.due') || (() => { const e = makeEl('.stat.due'); byId.set('.stat.due', e); return e; })();
      if (byId.has(sel)) return byId.get(sel);
      const e = makeEl(sel);
      byId.set(sel, e);
      return e;
    };
    byId.set('#chart-regime', regEl);
    byId.set('#source-tip', tipEl);
    byId.set('#chart-pin-tip', pinTipEl);
    byId.set('#modal-root', modalRootEl);
    byId.set('#whispers', whispersEl);
    byId.set('#news', newsEl);

    const mrowList = makeEl('#market-list');
    Object.defineProperty(mrowList, 'innerHTML', {
      get() { return this._html || ''; },
      set(v) {
        this._html = v;
        const syms = [...String(v).matchAll(/data-sym="([^"]+)"/g)].map(m => m[1]);
        this.children = syms.map(sym => {
          const row = makeEl('', { dataset: { sym } });
          const px = makeEl(), chg = makeEl(), held = makeEl();
          const spark = makeMockCanvas(60, 20);
          Object.assign(spark, makeEl('', { clientWidth: 60, clientHeight: 20, getContext: makeMockCanvas(60, 20).getContext }));
          row.querySelector = q => (q === '.px' ? px : q === '.chg' ? chg : q === '.held' ? held : q === 'canvas' ? spark : null);
          return row;
        });
      },
    });
    byId.set('#market-list', mrowList);

    globalThis.document = {
      body: makeEl('body'),
      querySelector: getEl,
      querySelectorAll() { return []; },
      addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
      createElement() { return makeEl(); },
    };
    globalThis.window = { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {} };

    try {
      initUI({ newRun() {}, endRun() {} });
      const s = makeRun({ archetype: 'degen' });
      s.events = [{ id: 501, fireAt: 3, type: 'pump', sym: 'SLOP', text: 'Chad pump', fake: true, conf: 0.3, src: 'chad' }];
      s.news = [{ t: 1, text: 'Penelope report', tone: 'info', sym: 'SLOP', src: 'penelope' }];
      G.s = s;
      resetUI();
      render();

      // 1. Hovering a whisper source badge opens #source-tip; clearing s.events on render() closes it cleanly
      const badgeEl = makeEl('', {
        dataset: { src: 'chad' },
        closest(sel) { return sel.includes('.src-badge') ? badgeEl : null; },
      });
      whispersEl.dispatch('mouseover', { target: badgeEl });
      assert.equal(tipEl.hidden, false);

      s.events = [];
      render();
      assert.equal(tipEl.hidden, true);

      // 2. Hovering while whisper persists dismisses on non-badge mouseover, mouseleave, or outside document click
      s.events = [{ id: 502, fireAt: 4, type: 'pump', sym: 'SLOP', text: 'Still here', fake: false, conf: 0.9, src: 'penelope' }];
      render();
      const penBadge = makeEl('', {
        dataset: { src: 'penelope' },
        closest(sel) { return sel.includes('.src-badge') ? penBadge : null; },
      });
      whispersEl.dispatch('mouseover', { target: penBadge });
      assert.equal(tipEl.hidden, false);
      whispersEl.dispatch('mouseover', { target: makeEl('', { closest: () => null }) });
      assert.equal(tipEl.hidden, true);

      whispersEl.dispatch('mouseover', { target: penBadge });
      assert.equal(tipEl.hidden, false);
      whispersEl.dispatch('mouseleave');
      assert.equal(tipEl.hidden, true);

      whispersEl.dispatch('mouseover', { target: penBadge });
      assert.equal(tipEl.hidden, false);
      for (const fn of (docListeners.click || [])) fn({ target: makeEl('', { closest: () => null }) });
      assert.equal(tipEl.hidden, true);

      // 3. renderNews invalidates newsKey when Insider II unlocks without new news
      assert.equal(newsEl.innerHTML.includes('~88%'), false);
      s.skills.insider = 2;
      render();
      assert.equal(newsEl.innerHTML.includes('~88%'), true);

      // 4. #chart-regime does not append positive pump volMul onto ⚠️ MEME RUG RISK
      s.skills.chartist = 1;
      s.selected = 'MOONPUP';
      const meme = asset(s, 'MOONPUP');
      meme.regime = { drift: 0.05, ticks: 12, volMul: 1.4 };
      s.events = [{ id: 503, fireAt: 10, type: 'rug', sym: 'MOONPUP', text: 'Dev dumping', fake: false, conf: 0.9, src: 'dave' }];
      render();
      assert.equal(regEl.textContent.startsWith('⚠️ MEME RUG RISK'), true);
      assert.equal(regEl.textContent.includes('1.4x vol'), false);

      // 5. Stationary :hover persists across #whispers innerHTML rebuild
      s.t = 0;
      s.events = [{ id: 504, fireAt: 5, type: 'pump', sym: 'SLOP', text: 'Chad pump', fake: false, conf: 0.9, src: 'chad' }];
      render();
      const chadHoverBadge = whispersEl.querySelector('[data-sym="SLOP"] .src-badge[data-src="chad"]');
      assert.ok(chadHoverBadge);
      whispersEl._hover = true;
      whispersEl._hovered = { sym: 'SLOP', src: 'chad' };
      whispersEl.dispatch('mouseover', { target: chadHoverBadge });
      assert.equal(tipEl.hidden, false);
      s.t += 1;
      render();
      assert.equal(chadHoverBadge.isConnected, false);
      assert.equal(tipEl.hidden, false);

      // 6. Layout shrink out from under cursor (!pinned closes when top whisper expires and panel :hover is false)
      s.events = [
        { id: 505, fireAt: 4, type: 'pump', sym: 'MOONPUP', text: 'Top whisper', fake: false, conf: 0.9, src: 'penelope' },
        { id: 506, fireAt: 5, type: 'pump', sym: 'SLOP', text: 'Bottom whisper', fake: false, conf: 0.9, src: 'chad' },
      ];
      render();
      const bottomChad = whispersEl.querySelector('[data-sym="SLOP"] .src-badge[data-src="chad"]');
      assert.ok(bottomChad);
      whispersEl._hover = true;
      whispersEl._hovered = { sym: 'SLOP', src: 'chad' };
      whispersEl.dispatch('mouseover', { target: bottomChad });
      assert.equal(tipEl.hidden, false);
      s.events = [s.events[1]];
      whispersEl._hover = false;
      whispersEl._hovered = null;
      render();
      assert.equal(tipEl.hidden, true);

      // 7. Keyboard focusin + innerHTML rebuild (!pinned closes when :focus is lost)
      s.events = [{ id: 507, fireAt: 5, type: 'pump', sym: 'SLOP', text: 'Focus whisper', fake: false, conf: 0.9, src: 'chad' }];
      render();
      const focusedChad = whispersEl.querySelector('[data-sym="SLOP"] .src-badge[data-src="chad"]');
      assert.ok(focusedChad);
      focusedChad._focus = true;
      whispersEl.dispatch('focusin', { target: focusedChad });
      assert.equal(tipEl.hidden, false);
      s.t += 1;
      render();
      assert.equal(focusedChad.isConnected, false);
      assert.equal(tipEl.hidden, true);

      // 8. openModal() dismisses pinned #source-tip and #chart-pin-tip immediately
      const pinTarget = whispersEl.querySelector('[data-sym="SLOP"] .src-badge[data-src="chad"]');
      assert.ok(pinTarget);
      whispersEl.dispatch('click', { target: pinTarget });
      pinTipEl.hidden = false;
      assert.equal(tipEl.hidden, false);
      assert.equal(tipEl.classList.contains('pinned'), true);
      openModal('strike', { threat: 'Pay up.', taken: 100, penalty: 50 });
      assert.equal(modalRootEl.hidden, false);
      assert.equal(tipEl.hidden, true);
      assert.equal(pinTipEl.hidden, true);
    } finally {
      G.s = origGs;
      globalThis.document = origDoc;
      globalThis.window = origWin;
    }
  });
});
