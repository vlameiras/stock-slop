import './helpers.js';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeRun, resetStorage, stepTicks } from './helpers.js';
import { G } from '../public/js/ctx.js';
import { asset, defaultMeta, newRun } from '../public/js/state.js';
import { closePosition, openPosition } from '../public/js/trading.js';
import { payDebt } from '../public/js/economy.js';
import { gainXP } from '../public/js/progression.js';
import { bus, fmtMoney } from '../public/js/util.js';
import { initJuice, MAX_CONFETTI, MAX_POPUPS, MAX_STAMPS, resetJuice } from '../public/js/juice.js';
import { initAudio, isMuted, play, playClick, resetAudio, setMuted, THROTTLE_MS, winRate } from '../public/js/audio.js';
import { initUI } from '../public/js/ui.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const GLOBAL_KEYS = [
  'document',
  'window',
  'Audio',
  'AudioContext',
  'webkitAudioContext',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'matchMedia',
];

const origGlobals = new Map(GLOBAL_KEYS.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
const origPerformance = Object.getOwnPropertyDescriptor(globalThis, 'performance');
const origSetTimeout = globalThis.setTimeout;
const origClearTimeout = globalThis.clearTimeout;

function restoreGlobals() {
  for (const k of GLOBAL_KEYS) {
    const desc = origGlobals.get(k);
    if (desc) Object.defineProperty(globalThis, k, desc);
    else delete globalThis[k];
  }
  if (origPerformance) Object.defineProperty(globalThis, 'performance', origPerformance);
  globalThis.setTimeout = origSetTimeout;
  globalThis.clearTimeout = origClearTimeout;
}

class MockClassList {
  constructor(el) {
    this.el = el;
    this.set = new Set();
  }
  syncFromString(str) {
    this.set.clear();
    for (const part of String(str || '').split(/\s+/)) {
      if (part) this.set.add(part);
    }
  }
  add(...tokens) {
    for (const t of tokens) if (t) this.set.add(t);
  }
  remove(...tokens) {
    for (const t of tokens) this.set.delete(t);
  }
  contains(t) {
    return this.set.has(t);
  }
  toggle(t, force) {
    if (force === true) { this.set.add(t); return true; }
    if (force === false) { this.set.delete(t); return false; }
    if (this.set.has(t)) { this.set.delete(t); return false; }
    this.set.add(t);
    return true;
  }
  toString() {
    return [...this.set].join(' ');
  }
}

class MockElement {
  constructor(tagName = 'div', id = '') {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.parentNode = null;
    this.children = [];
    this.dataset = {};
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.classList = new MockClassList(this);
    this._attrs = {};
    this._rect = { left: 200, top: 40, width: 120, height: 24 };
    this.style = {
      setProperty: (k, v) => { this.style[k] = v; },
    };
  }
  get className() {
    return this.classList.toString();
  }
  set className(v) {
    this.classList.syncFromString(v);
  }
  get innerHTML() {
    return '';
  }
  set innerHTML(v) {
    if (v === '') {
      for (const c of this.children) c.parentNode = null;
      this.children.length = 0;
    }
  }
  get offsetWidth() {
    return 100;
  }
  setAttribute(k, v) {
    this._attrs[k] = String(v);
  }
  addEventListener() {}
  getBoundingClientRect() {
    return this._rect;
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(newNode, refNode) {
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    const idx = refNode ? this.children.indexOf(refNode) : -1;
    newNode.parentNode = this;
    if (idx >= 0) this.children.splice(idx, 0, newNode);
    else this.children.push(newNode);
    return newNode;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  matches(selector) {
    if (!selector) return false;
    return selector.split(',').map(s => s.trim()).some(part => {
      if (part.startsWith('#')) return this.id === part.slice(1);
      if (part.startsWith('[') && part.endsWith(']')) {
        const key = part.slice(1, -1);
        return key in this._attrs || (key.startsWith('data-') && key.slice(5) in this.dataset);
      }
      if (part === 'button:not(:disabled)') return this.tagName === 'BUTTON' && !this.disabled;
      if (part.startsWith('.')) return this.classList.contains(part.slice(1));
      return this.tagName.toLowerCase() === part.toLowerCase();
    });
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches?.(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  _walk(out = []) {
    for (const c of this.children) {
      out.push(c);
      c._walk(out);
    }
    return out;
  }
  querySelectorAll(sel) {
    const all = this._walk();
    if (sel.startsWith('.')) {
      const classes = sel.slice(1).split('.').filter(Boolean);
      return all.filter(el => classes.every(c => el.classList.contains(c)));
    }
    if (sel.startsWith('#')) {
      const id = sel.slice(1);
      return all.filter(el => el.id === id);
    }
    return [];
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

function createMockDom({ reducedMotion = false, vw = 1024, vh = 768 } = {}) {
  const body = new MockElement('body');
  const topbar = body.appendChild(new MockElement('header', 'topbar'));
  const stCash = topbar.appendChild(new MockElement('b', 'st-cash'));
  stCash.textContent = '$1,250.00';
  const stDebt = topbar.appendChild(new MockElement('b', 'st-debt'));
  stDebt.textContent = '$10,000.00';
  const stStrikes = topbar.appendChild(new MockElement('b', 'st-strikes'));
  stStrikes.textContent = '○○○';
  const stLevel = topbar.appendChild(new MockElement('label', 'st-level'));
  stLevel.textContent = 'LVL 1';
  stLevel._rect = { left: 950, top: 20, width: 80, height: 20 };

  const menu = body.appendChild(new MockElement('nav', 'menu'));
  const streakPill = menu.appendChild(new MockElement('span', 'streak-pill'));
  streakPill.className = 'streak-pill';
  streakPill.hidden = true;
  const hudChips = menu.appendChild(new MockElement('span', 'hud-chips'));

  const center = body.appendChild(new MockElement('section', 'center'));
  const chartPrice = center.appendChild(new MockElement('b', 'chart-price'));
  chartPrice._rect = { left: 980, top: 90, width: 60, height: 24 };
  center.appendChild(new MockElement('canvas', 'chart'));
  center.appendChild(new MockElement('div', 'trade'));

  const toasts = body.appendChild(new MockElement('div', 'toasts'));
  const layer = body.appendChild(new MockElement('div', 'juice-layer'));

  const listeners = new Map();
  const doc = {
    body,
    createElement(tag) {
      return new MockElement(tag);
    },
    getElementById(id) {
      return body.querySelector(`#${id}`);
    },
    querySelector(sel) {
      return body.querySelector(sel);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchClick(target) {
      for (const fn of listeners.get('click') || []) fn({ target });
    },
  };

  const matchMedia = query => ({
    matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
    media: query,
  });

  const win = {
    innerWidth: vw,
    innerHeight: vh,
    matchMedia,
  };

  globalThis.document = doc;
  globalThis.window = win;
  globalThis.matchMedia = matchMedia;

  return {
    doc,
    win,
    layer,
    center,
    hudChips,
    streakPill,
    stCash,
    stDebt,
    toasts,
    menu,
    setReducedMotion(val) {
      reducedMotion = val;
    },
  };
}

function installFakeTimers() {
  let now = 1000;
  let nextId = 1;
  const pending = new Map();

  globalThis.setTimeout = (fn, ms = 0) => {
    const id = nextId++;
    pending.set(id, { id, fn, runAt: now + Math.max(0, ms) });
    return id;
  };
  globalThis.clearTimeout = id => {
    pending.delete(id);
  };

  return {
    pending,
    getNow: () => now,
    advance(ms) {
      const target = now + ms;
      while (true) {
        let earliest = null;
        for (const entry of pending.values()) {
          if (entry.runAt <= target && (!earliest || entry.runAt < earliest.runAt)) {
            earliest = entry;
          }
        }
        if (!earliest) break;
        now = earliest.runAt;
        pending.delete(earliest.id);
        earliest.fn();
      }
      now = target;
    },
  };
}

describe('Game Feel (juice.js, audio.js, and PRNG isolation)', () => {
  afterEach(() => {
    resetJuice();
    resetAudio({ clearCache: true });
    setMuted(false);
    G.s = null;
    resetStorage();
    restoreGlobals();
  });

  // 1. Node-test safety MUST run first before any test installs globalThis.document
  it('is Node-test safe when document, window, Audio, rAF, matchMedia, and performance are missing', () => {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.Audio;
    delete globalThis.AudioContext;
    delete globalThis.webkitAudioContext;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
    delete globalThis.matchMedia;
    Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: undefined });

    assert.doesNotThrow(() => initJuice());
    assert.doesNotThrow(() => resetJuice());
    assert.doesNotThrow(() => initAudio());
    assert.doesNotThrow(() => resetAudio());
    assert.equal(play('win'), false);
    assert.equal(playClick(), false);
    assert.equal(winRate(0), 1);
    assert.equal(winRate(10), 1.35);

    assert.doesNotThrow(() => {
      bus.emit('tradeClosed', { finalPnl: 120, winStreak: 3 });
      bus.emit('debtPaid', { amount: 1000, pct: 0.2, remaining: 4000 });
      bus.emit('xpGained', { amount: 25 });
      bus.emit('levelUp', { level: 2 });
      bus.emit('actCleared', {});
      bus.emit('victory', {});
      bus.emit('boonProc', { id: 'carry', label: 'Carried Interest', amount: 50 });
      bus.emit('bigEvent', { type: 'rug', sym: 'MOONPUP', dropPct: 0.92, held: true });
      bus.emit('strike', {});
      bus.emit('strikeCleared', {});
      bus.emit('runChanged', null);
    });
  });

  it('manages #streak-pill visibility, tiers, and resets on loss, liquidation, runChanged, and resetJuice', () => {
    const dom = createMockDom();
    initJuice();

    const s = makeRun({ archetype: 'influencer' });
    G.s = s;
    bus.emit('runChanged', s);
    assert.equal(dom.streakPill.hidden, true);

    for (const streak of [1, 2]) {
      bus.emit('tradeClosed', { finalPnl: 50, winStreak: streak });
      assert.equal(dom.streakPill.hidden, true);
    }

    bus.emit('tradeClosed', { finalPnl: 50, winStreak: 3 });
    assert.equal(dom.streakPill.hidden, false);
    assert.equal(dom.streakPill.textContent, 'HOT STREAK 🔥 ×3');
    assert.ok(dom.streakPill.classList.contains('tier-1'));

    bus.emit('tradeClosed', { finalPnl: 50, winStreak: 5 });
    assert.equal(dom.streakPill.textContent, 'HOT STREAK 🔥 ×5');
    assert.ok(dom.streakPill.classList.contains('tier-2'));

    bus.emit('tradeClosed', { finalPnl: 50, winStreak: 8 });
    assert.equal(dom.streakPill.textContent, 'HOT STREAK 🔥 ×8');
    assert.ok(dom.streakPill.classList.contains('tier-3'));

    // Reset on loss / liquidation
    bus.emit('tradeClosed', { finalPnl: -40, winStreak: 0 });
    assert.equal(dom.streakPill.hidden, true);

    bus.emit('tradeClosed', { finalPnl: 50, winStreak: 4 });
    assert.equal(dom.streakPill.hidden, false);
    bus.emit('tradeClosed', { finalPnl: -200, reason: 'liquidated', winStreak: 0 });
    assert.equal(dom.streakPill.hidden, true);

    // Reset on runChanged and resetJuice
    bus.emit('tradeClosed', { finalPnl: 50, winStreak: 6 });
    assert.equal(dom.streakPill.hidden, false);
    bus.emit('runChanged', makeRun());
    assert.equal(dom.streakPill.hidden, true);

    bus.emit('tradeClosed', { finalPnl: 50, winStreak: 6 });
    assert.equal(dom.streakPill.hidden, false);
    resetJuice();
    assert.equal(dom.streakPill.hidden, true);
  });

  it('spawns floating popups, staggered stamps/boonProcs, rug-crash highlight, victory/actCleared confetti, and satisfies static CSS/HTML contracts', () => {
    const dom = createMockDom({ vw: 1024, vh: 768 });
    const timers = installFakeTimers();
    initJuice();

    const s = makeRun();
    G.s = s;
    bus.emit('runChanged', s);

    // Anchor clamping on near-right-edge #chart-price (left: 980 + 30 = 1010 -> clamped to <= 1024 - 72 = 952)
    bus.emit('tradeClosed', { finalPnl: 250, winStreak: 1 });
    const tradePop = dom.layer.querySelector('.juice-pop.good');
    assert.ok(tradePop);
    assert.ok(tradePop.textContent.includes('+$250.00'));
    assert.ok(parseInt(tradePop.style.left, 10) <= 1024 - 72);

    bus.emit('debtPaid', { amount: 500, pct: 0.05, remaining: 9500 });
    assert.ok(dom.layer.querySelector('.juice-pop.debt')?.textContent.includes('-$500.00 DEBT'));

    bus.emit('xpGained', { amount: 42 });
    assert.equal(dom.layer.querySelector('.juice-pop.xp')?.textContent, '+42 XP');

    bus.emit('levelUp', { level: 3 });
    assert.equal(dom.layer.querySelector('.juice-pop.level')?.textContent, '⭐ LEVEL 3!');

    bus.emit('strikeCleared');
    assert.equal(dom.layer.querySelectorAll('.juice-pop.level').at(-1)?.textContent, '-1 STRIKE');

    // Multiple simultaneous boonProcs stagger vertically and deduplicate pulse timer
    bus.emit('boonProc', { id: 'carry', label: 'Carried Interest', amount: 80 });
    bus.emit('boonProc', { id: 'vulture', label: 'Crisis Profiteer', amount: 120 });
    const boonPops = dom.layer.querySelectorAll('.juice-pop.boon');
    assert.equal(boonPops.length, 2);
    assert.notEqual(boonPops[0].style.top, boonPops[1].style.top);
    assert.ok(dom.hudChips.classList.contains('boon-proc-pulse'));

    // Advance 300ms and fire another boonProc: pulse must survive past the original 550ms!
    timers.advance(300);
    bus.emit('boonProc', { id: 'bloodmoney', label: 'Blood Money', amount: 40 });
    timers.advance(300); // t = 600ms (> 550ms from first, 300ms from third)
    assert.ok(dom.hudChips.classList.contains('boon-proc-pulse'));
    timers.advance(300); // t = 900ms (> 550ms from third)
    assert.equal(dom.hudChips.classList.contains('boon-proc-pulse'), false);

    // Simultaneous rug + liquidation stamps stagger vertically + vignette + #center.rug-crash
    bus.emit('bigEvent', { type: 'rug', sym: 'MOONPUP', dropPct: 0.91, held: true });
    bus.emit('tradeClosed', { finalPnl: -500, reason: 'liquidated', winStreak: 0 });
    const stamps = dom.layer.querySelectorAll('.juice-stamp');
    assert.equal(stamps.length, 2);
    assert.ok(stamps[0].textContent.includes('💀 RUG PULL: $MOONPUP -91%'));
    assert.ok(stamps[0].classList.contains('held'));
    assert.equal(stamps[1].textContent, '💥 LIQUIDATED');
    assert.notEqual(stamps[0].style.top, stamps[1].style.top);
    assert.ok(dom.layer.querySelector('.juice-vignette.rug'));
    assert.ok(dom.center.classList.contains('rug-crash'));
    timers.advance(1200);
    assert.equal(dom.center.classList.contains('rug-crash'), false);

    // actCleared and victory confetti
    bus.emit('actCleared', {});
    assert.equal(dom.layer.querySelectorAll('.juice-confetti').length, 30);
    timers.advance(1200);
    assert.equal(dom.layer.querySelectorAll('.juice-confetti').length, 0);

    bus.emit('victory', {});
    assert.equal(dom.layer.querySelectorAll('.juice-confetti').length, 30);

    // Static CSS & HTML checks
    const css = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
    for (const sel of ['#juice-layer', '.juice-pop', '.juice-stamp', '.juice-vignette.rug', '.juice-confetti']) {
      const idx = css.indexOf(sel);
      assert.ok(idx >= 0, `Missing ${sel} in style.css`);
      const block = css.slice(idx, css.indexOf('}', idx));
      assert.ok(block.includes('pointer-events: none'), `${sel} must set pointer-events: none`);
    }
    assert.ok(css.includes('#center.rug-crash'), 'Missing #center.rug-crash in style.css');
    const rmIdx = css.indexOf('@media (prefers-reduced-motion: reduce)');
    assert.ok(rmIdx >= 0, 'Missing @media (prefers-reduced-motion: reduce)');
    const rmBlock = css.slice(rmIdx);
    assert.ok(rmBlock.includes('.juice-confetti'));
    assert.ok(rmBlock.includes('body.flash::after'));
    assert.ok(rmBlock.includes('body.flash-bad::after'));
    assert.ok(rmBlock.includes('.juice-vignette'));

    const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    assert.ok(html.includes('id="streak-pill"'));
    assert.ok(html.includes('id="juice-layer"'));
  });

  it('enforces pool caps, leaks zero DOM nodes or timers over 60 rapid trades, and clears overlays on resetJuice/runChanged', () => {
    const dom = createMockDom();
    const timers = installFakeTimers();
    initJuice();
    const s = makeRun();
    G.s = s;
    bus.emit('runChanged', s);

    // Confetti cap <= 30 across actCleared + rapid debtPaid bursts
    bus.emit('actCleared', {});
    bus.emit('debtPaid', { amount: 2000, pct: 0.25, remaining: 8000 });
    bus.emit('debtPaid', { amount: 2000, pct: 0.25, remaining: 6000 });
    assert.ok(dom.layer.querySelectorAll('.juice-confetti').length <= MAX_CONFETTI);

    // 60 rapid trades firing popups, stamps, boonProcs, XP, debtPaid, and rug vignettes
    for (let i = 0; i < 60; i++) {
      bus.emit('tradeClosed', { finalPnl: i % 3 === 0 ? -50 : 100, reason: i % 10 === 0 ? 'liquidated' : 'manual', winStreak: i % 3 });
      bus.emit('xpGained', { amount: 15 });
      bus.emit('boonProc', { id: 'carry', label: 'Carry', amount: 12 });
      if (i % 15 === 0) bus.emit('bigEvent', { type: 'rug', sym: 'SLOP', dropPct: 0.9, held: false });
      assert.ok(dom.layer.querySelectorAll('.juice-pop').length <= MAX_POPUPS);
      assert.ok(dom.layer.querySelectorAll('.juice-stamp').length <= MAX_STAMPS);
      assert.ok(dom.layer.querySelectorAll('.juice-confetti').length <= MAX_CONFETTI);
      // Verify evicted elements cancelled their timers (pending timers stay tightly bounded)
      assert.ok(timers.pending.size <= MAX_POPUPS + MAX_STAMPS + MAX_CONFETTI + 3);
    }

    // Flush all timers -> zero leaked DOM nodes & zero leaked timers
    timers.advance(2500);
    assert.equal(dom.layer.children.length, 0);
    assert.equal(timers.pending.size, 0);

    // runChanged clears active effects immediately
    bus.emit('boonProc', { id: 'carry', label: 'Carry', amount: 10 });
    bus.emit('bigEvent', { type: 'rug', sym: 'SLOP', dropPct: 0.9, held: true });
    bus.emit('actCleared', {});
    assert.ok(dom.layer.children.length > 0);
    assert.ok(timers.pending.size > 0);

    bus.emit('runChanged', makeRun());
    assert.equal(dom.layer.children.length, 0);
    assert.equal(timers.pending.size, 0);
    assert.equal(dom.hudChips.classList.contains('boon-proc-pulse'), false);
    assert.equal(dom.center.classList.contains('rug-crash'), false);

    // resetJuice clears active effects immediately
    bus.emit('bigEvent', { type: 'rug', sym: 'SLOP', dropPct: 0.9, held: true });
    bus.emit('victory', {});
    assert.ok(dom.layer.children.length > 0);
    resetJuice();
    assert.equal(dom.layer.children.length, 0);
    assert.equal(timers.pending.size, 0);
  });

  it('interpolates #st-cash and #st-debt via rAF, refreshes baseline after non-event mutations, and guards against external divergence', () => {
    const dom = createMockDom();
    let now = 1000;
    Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: { now: () => now } });
    let nextRaf = 1;
    const rafQueue = new Map();
    const cancelledRafs = [];
    globalThis.requestAnimationFrame = fn => {
      const id = nextRaf++;
      rafQueue.set(id, fn);
      return id;
    };
    globalThis.cancelAnimationFrame = id => {
      cancelledRafs.push(id);
      rafQueue.delete(id);
    };
    const flushNextRaf = ts => {
      const first = rafQueue.entries().next();
      if (first.done) return false;
      const [id, fn] = first.value;
      rafQueue.delete(id);
      fn(ts);
      return true;
    };

    initJuice();
    const s = makeRun();
    s.cash = 1000;
    s.debt = 10_000;
    G.s = s;
    bus.emit('runChanged', s);
    assert.equal(dom.stCash.textContent, '$1,000.00');
    assert.equal(dom.stDebt.textContent, '$10,000.00');

    // Lerp cash from 1000 -> 1500
    s.cash = 1500;
    bus.emit('tradeClosed', { finalPnl: 500, winStreak: 1 });
    assert.equal(dom.stCash.dataset.lerpActive, '1');
    assert.equal(dom.stCash.dataset.lerpTarget, '1500');

    now = 1125;
    assert.equal(flushNextRaf(now), true);
    assert.notEqual(dom.stCash.textContent, '$1,000.00');
    assert.notEqual(dom.stCash.textContent, '$1,500.00');

    // Interrupting mid-lerp cancels prior rAF
    s.cash = 2000;
    bus.emit('tradeClosed', { finalPnl: 500, winStreak: 2 });
    assert.ok(cancelledRafs.length >= 1);
    assert.equal(dom.stCash.dataset.lerpTarget, '2000');

    // Completing at >= 250ms snaps to exact target and clears dataset flags
    now = 1400;
    assert.equal(flushNextRaf(now), true);
    assert.equal(dom.stCash.textContent, '$2,000.00');
    assert.equal(dom.stCash.dataset.lerpActive, undefined);
    assert.equal(dom.stCash.dataset.lerpTarget, undefined);

    // Non-event cash mutation (openPosition) updates DOM text without firing tradeClosed;
    // subsequent tradeClosed must NOT jump back to stale 2000 baseline!
    s.cash = 200;
    dom.stCash.textContent = fmtMoney(200);
    s.cash = 260;
    bus.emit('tradeClosed', { finalPnl: 60, winStreak: 3 });
    now = 1525;
    assert.equal(flushNextRaf(now), true);
    const midVal = Number(dom.stCash.textContent.replace(/[$,]/g, ''));
    assert.ok(midVal > 200 && midVal < 260, `Expected midVal in (200, 260), got ${midVal}`);
    now = 1700;
    flushNextRaf(now);
    assert.equal(dom.stCash.textContent, '$260.00');

    // Same-value liquidation after openPosition stays at $200.00 without jumping
    s.cash = 200;
    dom.stCash.textContent = fmtMoney(200);
    bus.emit('tradeClosed', { finalPnl: -100, reason: 'liquidated', winStreak: 0 });
    assert.equal(dom.stCash.textContent, '$200.00');
    assert.equal(dom.stCash.dataset.lerpActive, undefined);

    // Divergence guard: if external renderTop clears lerpActive/lerpTarget, queued step() must not overwrite
    s.cash = 1000;
    bus.emit('tradeClosed', { finalPnl: 800, winStreak: 1 });
    assert.equal(dom.stCash.dataset.lerpActive, '1');
    s.cash = 400;
    dom.stCash.textContent = '$400.00';
    delete dom.stCash.dataset.lerpActive;
    delete dom.stCash.dataset.lerpTarget;
    now = 2100;
    assert.equal(flushNextRaf(now), true);
    assert.equal(dom.stCash.textContent, '$400.00');

    // Debt lerp on debtPaid
    s.debt = 9000;
    bus.emit('debtPaid', { amount: 1000, pct: 0.1, remaining: 9000 });
    assert.equal(dom.stDebt.dataset.lerpActive, '1');
    assert.equal(dom.stDebt.dataset.lerpTarget, '9000');
    now = 2500;
    flushNextRaf(now);
    assert.equal(dom.stDebt.textContent, '$9,000.00');
    assert.equal(dom.stDebt.dataset.lerpActive, undefined);
  });

  it('respects prefers-reduced-motion: reduce (0 confetti, instant counter snap, static popups/stamps preserved)', () => {
    const dom = createMockDom({ reducedMotion: true });
    let rafCalls = 0;
    globalThis.requestAnimationFrame = () => { rafCalls++; return rafCalls; };

    initJuice();
    const s = makeRun();
    s.cash = 1000;
    G.s = s;
    bus.emit('runChanged', s);

    s.cash = 1600;
    bus.emit('tradeClosed', { finalPnl: 600, winStreak: 3 });
    assert.equal(rafCalls, 0);
    assert.equal(dom.stCash.textContent, '$1,600.00');
    assert.equal(dom.stCash.dataset.lerpActive, undefined);

    bus.emit('actCleared', {});
    bus.emit('victory', {});
    bus.emit('debtPaid', { amount: 2500, pct: 0.25, remaining: 7500 });
    assert.equal(dom.layer.querySelectorAll('.juice-confetti').length, 0);

    // Static readable popups, stamps, and streak pill remain active
    bus.emit('bigEvent', { type: 'rug', sym: 'SLOP', dropPct: 0.9, held: true });
    assert.ok(dom.layer.querySelector('.juice-pop.good'));
    assert.ok(dom.layer.querySelector('.juice-stamp.rug'));
    assert.equal(dom.streakPill.hidden, false);
  });

  it('handles audio winRate escalation, tradeClosed filtering, 80ms throttle, mute, and click exclusions', () => {
    const dom = createMockDom();
    let now = 1000;
    Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: { now: () => now } });

    const played = [];
    globalThis.Audio = class MockAudio {
      constructor(src) {
        this.src = src;
        this.volume = 1;
        this.playbackRate = 1;
        this.currentTime = 0;
      }
      play() {
        played.push({ src: this.src, playbackRate: this.playbackRate, volume: this.volume });
        return Promise.resolve();
      }
    };

    const clicks = [];
    globalThis.AudioContext = class MockAudioContext {
      constructor() {
        this.currentTime = 0;
        this.state = 'running';
        this.destination = {};
      }
      createOscillator() {
        return {
          type: '',
          frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
          start() { clicks.push(now); },
          stop() {},
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
        };
      }
    };

    initAudio();
    assert.ok(THROTTLE_MS >= 80);

    // winRate(0..12) ramps 1.00 -> 1.35 cap
    assert.equal(winRate(0), 1);
    assert.ok(Math.abs(winRate(3) - 1.15) < 1e-9);
    assert.ok(Math.abs(winRate(7) - 1.35) < 1e-9);
    assert.equal(winRate(12), 1.35);

    // Throttle drops rapid duplicate cues < 80ms, allows >= 80ms or force: true
    assert.equal(play('boon'), true);
    assert.equal(play('boon'), false);
    assert.equal(play('boon', { force: true }), true);
    now += THROTTLE_MS;
    assert.equal(play('boon'), true);

    // tradeClosed plays win with winRate(streak) on profit, trade on loss, skips blocked/liquidated/rescued/rugsurf
    played.length = 0;
    now += 200;
    bus.emit('tradeClosed', { finalPnl: 100, winStreak: 4 });
    assert.equal(played.length, 1);
    assert.equal(played[0].src, 'audio/win.mp3');
    assert.ok(Math.abs(played[0].playbackRate - 1.2) < 1e-9);

    now += 200;
    bus.emit('tradeClosed', { finalPnl: -50, winStreak: 0 });
    assert.equal(played.length, 2);
    assert.equal(played[1].src, 'audio/trade.mp3');

    for (const payload of [
      { blocked: true, finalPnl: -10 },
      { reason: 'liquidated', finalPnl: -100 },
      { reason: 'rescued', finalPnl: -50 },
      { reason: 'rugsurf', finalPnl: -50 },
    ]) {
      now += 200;
      bus.emit('tradeClosed', payload);
    }
    assert.equal(played.length, 2);

    // Click listener ignores excluded buttons and throttles allowed buttons
    const makeBtn = (id, attr) => {
      const b = dom.doc.createElement('button');
      if (id) b.id = id;
      if (attr) b.setAttribute(attr, '1');
      dom.doc.body.appendChild(b);
      return b;
    };
    for (const excluded of [
      makeBtn('btn-long'),
      makeBtn('btn-short'),
      makeBtn('btn-mute'),
      makeBtn('btn-close-all'),
      makeBtn('', 'data-close'),
      makeBtn('', 'data-half'),
      makeBtn('', 'data-flip'),
    ]) {
      now += 200;
      dom.doc.dispatchClick(excluded);
    }
    assert.equal(clicks.length, 0);

    const genericBtn = makeBtn('btn-shark');
    now += 200;
    dom.doc.dispatchClick(genericBtn);
    assert.equal(clicks.length, 1);
    // Throttled within 80ms
    dom.doc.dispatchClick(genericBtn);
    assert.equal(clicks.length, 1);
    now += THROTTLE_MS;
    dom.doc.dispatchClick(genericBtn);
    assert.equal(clicks.length, 2);

    // Mute suppresses play and playClick
    setMuted(true);
    assert.equal(isMuted(), true);
    now += 200;
    assert.equal(play('win', { force: true }), false);
    assert.equal(playClick(), false);
  });

  it('maintains strict dual-stream PRNG determinism when juice & audio are active', () => {
    const dom = createMockDom();
    initJuice();
    initAudio();

    const meta = defaultMeta();
    const s1 = newRun(meta, { seed: 20261126 });
    const s2 = newRun(meta, { seed: 20261126 });

    // Run 1: with juice & audio active on G.s = s1
    G.s = s1;
    bus.emit('runChanged', s1);
    const a1 = asset(s1, 'SLOP');
    stepTicks(s1, 60, { daily: true });
    openPosition(s1, 'SLOP', 'long', 100, 1);
    stepTicks(s1, 30, { daily: false });
    a1.price *= 1.1;
    closePosition(s1, s1.positions[0].id);
    payDebt(s1, 100);
    gainXP(s1, 50);
    bus.emit('boonProc', { id: 'carry', label: 'Carry', amount: 10 });
    bus.emit('bigEvent', { type: 'rug', sym: 'MOONPUP', dropPct: 0.9, held: false });
    stepTicks(s1, 120, { daily: true });

    // Run 2: reset juice & audio and replay exact same actions with G.s = null
    resetJuice();
    resetAudio();
    G.s = null;
    const a2 = asset(s2, 'SLOP');
    stepTicks(s2, 60, { daily: true });
    openPosition(s2, 'SLOP', 'long', 100, 1);
    stepTicks(s2, 30, { daily: false });
    a2.price *= 1.1;
    closePosition(s2, s2.positions[0].id);
    payDebt(s2, 100);
    gainXP(s2, 50);
    stepTicks(s2, 120, { daily: true });

    assert.equal(s1.rng, s2.rng);
    assert.deepEqual(s1.mood, s2.mood);
    assert.deepEqual(s1.events, s2.events);
    assert.deepEqual(s1.news, s2.news);
    for (let i = 0; i < s1.assets.length; i++) {
      assert.equal(s1.assets[i].price, s2.assets[i].price);
      assert.deepEqual(s1.assets[i].history, s2.assets[i].history);
    }
    assert.ok(dom.doc.body);
  });

  it('initAudio handles missing document gracefully even after a prior DOM initialization', () => {
    const dom = createMockDom();
    initAudio();

    // Remove document after clickListenerAttached has been set to true
    delete globalThis.document;
    delete globalThis.window;
    assert.doesNotThrow(() => initAudio());

    // Re-attaches cleanly when a new document becomes available
    let attached = 0;
    globalThis.document = {
      addEventListener(type) {
        if (type === 'click') attached++;
      },
    };
    assert.doesNotThrow(() => initAudio());
    assert.equal(attached, 1);
    assert.ok(dom.doc);
  });

  it('ui.js pulseBody binds WebIDL-strict window.matchMedia and suppresses body pulses under reduced motion', () => {
    const dom = createMockDom();
    const timers = installFakeTimers();
    let reduced = false;

    for (const id of [
      'speed', 'btn-mute', 'market-list', 'pct', 'leverage', 'tp', 'sl', 'amount',
      'btn-long', 'btn-short', 'btn-shill', 'btn-close-all', 'positions', 'whispers',
      'news', 'modal-root', 'modal',
    ]) {
      dom.doc.body.appendChild(new MockElement('div', id));
    }

    const strictWin = {
      innerWidth: 1024,
      innerHeight: 768,
      addEventListener() {},
      matchMedia(query) {
        if (this !== strictWin) throw new TypeError('Illegal invocation');
        return {
          matches: reduced && query === '(prefers-reduced-motion: reduce)',
          media: query,
        };
      },
    };
    globalThis.window = strictWin;
    delete globalThis.matchMedia;

    const s = makeRun();
    G.s = s;
    initUI({});

    // Motion allowed: pulses body classes without throwing TypeError('Illegal invocation')
    assert.doesNotThrow(() => bus.emit('shake'));
    assert.equal(dom.doc.body.classList.contains('shake'), true);
    timers.advance(450);
    assert.equal(dom.doc.body.classList.contains('shake'), false);

    assert.doesNotThrow(() => bus.emit('bigWin'));
    assert.equal(dom.doc.body.classList.contains('flash'), true);
    timers.advance(800);
    assert.equal(dom.doc.body.classList.contains('flash'), false);

    assert.doesNotThrow(() => bus.emit('bigEvent', { type: 'rug', sym: 'SLOP', dropPct: 0.9, held: false }));
    assert.equal(dom.doc.body.classList.contains('flash-bad'), true);
    timers.advance(800);
    assert.equal(dom.doc.body.classList.contains('flash-bad'), false);

    assert.doesNotThrow(() => bus.emit('bossStart', {}));
    assert.equal(dom.doc.body.classList.contains('flash-bad'), true);
    timers.advance(800);
    assert.equal(dom.doc.body.classList.contains('flash-bad'), false);

    assert.doesNotThrow(() => bus.emit('bossBeaten'));
    assert.equal(dom.doc.body.classList.contains('flash'), true);
    timers.advance(800);
    assert.equal(dom.doc.body.classList.contains('flash'), false);

    // Reduced motion enabled: still invokes strict window.matchMedia bound and suppresses body pulses
    reduced = true;
    assert.doesNotThrow(() => {
      bus.emit('shake');
      bus.emit('bigWin');
      bus.emit('bossBeaten');
    });
    assert.equal(dom.doc.body.classList.contains('shake'), false);
    assert.equal(dom.doc.body.classList.contains('flash'), false);
    assert.equal(timers.pending.size, 0);

    assert.doesNotThrow(() => bus.emit('bigEvent', { type: 'rug', sym: 'SLOP', dropPct: 0.9, held: false }));
    assert.equal(dom.doc.body.classList.contains('flash-bad'), false);
    timers.advance(2500);
    assert.equal(timers.pending.size, 0);
  });
});
