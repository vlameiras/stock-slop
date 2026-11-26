// Presentation-only game feel layer (popups, counter lerp, streak pill, stamps, confetti).
// Zero external dependencies; never touches world PRNG (s.rng).
import { G } from './ctx.js';
import { bus, fmtMoney } from './util.js';

export const MAX_POPUPS = 12;
export const MAX_STAMPS = 3;
export const MAX_CONFETTI = 30;
const LERP_MS = 250;

const CONFETTI_COLORS = ['#ffcc33', '#3dff8b', '#b46bff', '#ffb020', '#e9e7f5'];

let initialized = false;
const activeTimers = new Set();
const elTimers = new WeakMap();
let boonPulseTimer = null;
let rugCrashTimer = null;
const activePopups = [];
const activeStamps = [];
const activeConfetti = [];
const lerpState = { cash: null, debt: null };

const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

function prefersReducedMotion() {
  try {
    const mm = (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia.bind(window))
      || (typeof globalThis !== 'undefined' && typeof globalThis.matchMedia === 'function' && globalThis.matchMedia.bind(globalThis));
    return !!(mm && mm('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

function getEl(id) {
  if (typeof document === 'undefined') return null;
  return document.getElementById?.(id) || document.querySelector?.(`#${id}`) || null;
}

function ensureLayer() {
  if (typeof document === 'undefined' || !document.body) return null;
  let layer = getEl('juice-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'juice-layer';
    layer.setAttribute?.('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  return layer;
}

function cancelElTimer(el) {
  if (!el || !elTimers.has(el)) return;
  const tid = elTimers.get(el);
  clearTimeout(tid);
  activeTimers.delete(tid);
  elTimers.delete(el);
}

function scheduleCleanup(ms, fn, el = null) {
  if (el) cancelElTimer(el);
  const id = setTimeout(() => {
    activeTimers.delete(id);
    if (el && elTimers.get(el) === id) elTimers.delete(el);
    fn();
  }, ms);
  activeTimers.add(id);
  if (el) elTimers.set(el, id);
  return id;
}

function removeFromPool(el, pool) {
  cancelElTimer(el);
  const idx = pool.indexOf(el);
  if (idx >= 0) pool.splice(idx, 1);
  if (typeof el.remove === 'function') el.remove();
  else el.parentNode?.removeChild?.(el);
}

function anchorPoint(el, dx = 0, dy = 0, fallbackX = 0.5, fallbackY = 0.45) {
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 1024;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 768;
  let x = vw * fallbackX;
  let y = vh * fallbackY;
  const rect = el?.getBoundingClientRect?.();
  if (rect && (rect.width > 0 || rect.height > 0)) {
    x = rect.left + rect.width / 2;
    y = rect.top + Math.min(rect.height / 2, 16);
  }
  const padX = Math.min(72, Math.floor(vw / 4));
  return {
    x: Math.max(padX, Math.min(vw - padX, Math.round(x + dx))),
    y: Math.max(24, Math.min(vh - 24, Math.round(y + dy))),
  };
}

function spawnPopup(text, cls, anchorEl, offset = {}) {
  if (typeof document === 'undefined') return null;
  const layer = ensureLayer();
  if (!layer) return null;
  while (activePopups.length >= MAX_POPUPS) {
    const oldest = activePopups.shift();
    if (oldest) removeFromPool(oldest, activePopups);
  }
  const el = document.createElement('div');
  el.className = `juice-pop ${cls}`;
  el.textContent = text;
  const { x, y } = anchorPoint(anchorEl, offset.dx || 0, offset.dy || 0);
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  layer.appendChild(el);
  activePopups.push(el);
  scheduleCleanup(950, () => removeFromPool(el, activePopups), el);
  return el;
}

function spawnStamp(text, cls, duration = 1650) {
  if (typeof document === 'undefined') return null;
  const layer = ensureLayer();
  if (!layer) return null;
  while (activeStamps.length >= MAX_STAMPS) {
    const oldest = activeStamps.shift();
    if (oldest) removeFromPool(oldest, activeStamps);
  }
  const anchor = getEl('chart') || getEl('center');
  const dy = activeStamps.length * 58;
  const { x, y } = anchorPoint(anchor, 0, dy, 0.5, 0.42);
  const el = document.createElement('div');
  el.className = `juice-stamp ${cls}`;
  el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  layer.appendChild(el);
  activeStamps.push(el);
  scheduleCleanup(duration, () => removeFromPool(el, activeStamps), el);
  return el;
}

function spawnVignette(cls, duration = 1200) {
  if (typeof document === 'undefined') return null;
  const layer = ensureLayer();
  if (!layer) return null;
  const prev = layer.querySelector?.('.juice-vignette');
  if (prev) {
    cancelElTimer(prev);
    if (typeof prev.remove === 'function') prev.remove();
    else prev.parentNode?.removeChild?.(prev);
  }
  const el = document.createElement('div');
  el.className = `juice-vignette ${cls}`;
  layer.appendChild(el);
  scheduleCleanup(duration, () => {
    if (typeof el.remove === 'function') el.remove();
    else el.parentNode?.removeChild?.(el);
  }, el);
  return el;
}

function spawnConfetti(requested, originEl) {
  if (typeof document === 'undefined' || prefersReducedMotion()) return 0;
  const layer = ensureLayer();
  if (!layer) return 0;
  const count = Math.min(Math.max(0, requested | 0), MAX_CONFETTI);
  if (!count) return 0;
  while (activeConfetti.length + count > MAX_CONFETTI && activeConfetti.length > 0) {
    const oldest = activeConfetti.shift();
    if (oldest) removeFromPool(oldest, activeConfetti);
  }
  const { x, y } = anchorPoint(originEl, 0, 0, 0.5, 0.35);
  for (let i = 0; i < count; i++) {
    const p = document.createElement('span');
    p.className = 'juice-confetti';
    const angle = (Math.random() * Math.PI * 2);
    const dist = 45 + Math.random() * 140;
    const dx = Math.round(Math.cos(angle) * dist);
    const dy = Math.round(Math.sin(angle) * dist - 30);
    const rot = Math.round((Math.random() - 0.5) * 720);
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    p.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    p.style.setProperty?.('--dx', `${dx}px`);
    p.style.setProperty?.('--dy', `${dy}px`);
    p.style.setProperty?.('--rot', `${rot}deg`);
    layer.appendChild(p);
    activeConfetti.push(p);
    scheduleCleanup(1100, () => removeFromPool(p, activeConfetti), p);
  }
  return count;
}

function parseDisplayedMoney(text) {
  if (!text || typeof text !== 'string') return null;
  const m = text.trim().match(/^(-?)\$([0-9,.]+)([KMB]?)$/);
  if (!m) return null;
  const num = Number(m[2].replaceAll(',', ''));
  if (!Number.isFinite(num)) return null;
  const mul = m[3] === 'B' ? 1e9 : m[3] === 'M' ? 1e6 : m[3] === 'K' ? 1e3 : 1;
  return (m[1] === '-' ? -1 : 1) * num * mul;
}

function clearLerp(key, el) {
  const st = lerpState[key];
  if (st?.rafId != null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(st.rafId);
  }
  if (st) st.rafId = null;
  if (el?.dataset) {
    delete el.dataset.lerpActive;
    delete el.dataset.lerpTarget;
  }
}

function lerpCounter(key, elId, targetVal) {
  if (typeof document === 'undefined' || !Number.isFinite(targetVal)) return;
  const el = getEl(elId);
  if (!el) return;
  let st = lerpState[key];
  if (!st) {
    const parsed = parseDisplayedMoney(el.textContent);
    const initial = parsed !== null ? parsed : targetVal;
    st = { displayed: initial, from: initial, target: initial, start: 0, rafId: null };
    lerpState[key] = st;
  } else if (el.dataset?.lerpActive !== '1') {
    const parsed = parseDisplayedMoney(el.textContent);
    if (parsed !== null) st.displayed = parsed;
  }
  if (st.rafId != null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(st.rafId);
    st.rafId = null;
  }

  if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function' || Math.abs(targetVal - st.displayed) < 0.01) {
    st.displayed = targetVal;
    st.target = targetVal;
    if (el.dataset) {
      delete el.dataset.lerpActive;
      delete el.dataset.lerpTarget;
    }
    el.textContent = fmtMoney(targetVal);
    return;
  }

  st.from = st.displayed;
  st.target = targetVal;
  st.start = nowMs();
  if (el.dataset) {
    el.dataset.lerpActive = '1';
    el.dataset.lerpTarget = String(targetVal);
  }

  const step = ts => {
    if (el.dataset && el.dataset.lerpActive !== '1') {
      st.rafId = null;
      return;
    }
    const elapsed = (Number.isFinite(ts) ? ts : nowMs()) - st.start;
    const t = Math.max(0, Math.min(1, elapsed / LERP_MS));
    const eased = 1 - Math.pow(1 - t, 3);
    st.displayed = st.from + (st.target - st.from) * eased;
    el.textContent = fmtMoney(st.displayed);
    if (t < 1 && (!el.dataset || el.dataset.lerpActive === '1')) {
      st.rafId = requestAnimationFrame(step);
    } else {
      st.displayed = st.target;
      st.rafId = null;
      if (el.dataset) {
        delete el.dataset.lerpActive;
        delete el.dataset.lerpTarget;
      }
      el.textContent = fmtMoney(st.target);
    }
  };
  st.rafId = requestAnimationFrame(step);
}

function syncStreakPill(streak) {
  if (typeof document === 'undefined') return;
  const hudChips = getEl('hud-chips');
  if (!hudChips) return;
  let pill = getEl('streak-pill');
  if (!pill) {
    pill = document.createElement('span');
    pill.id = 'streak-pill';
    pill.className = 'streak-pill';
    pill.hidden = true;
    hudChips.parentNode?.insertBefore(pill, hudChips);
  }
  const n = Number(streak) || 0;
  if (n >= 3) {
    pill.hidden = false;
    const tier = n >= 8 ? 'tier-3' : n >= 5 ? 'tier-2' : 'tier-1';
    pill.className = `streak-pill ${tier}`;
    pill.textContent = `HOT STREAK 🔥 ×${n}`;
  } else {
    pill.hidden = true;
    pill.className = 'streak-pill';
    pill.textContent = '';
  }
}

function clearEffects() {
  for (const id of activeTimers) clearTimeout(id);
  activeTimers.clear();
  boonPulseTimer = null;
  rugCrashTimer = null;
  activePopups.length = 0;
  activeStamps.length = 0;
  activeConfetti.length = 0;
  const layer = getEl('juice-layer');
  if (layer) layer.innerHTML = '';
  getEl('hud-chips')?.classList?.remove('boon-proc-pulse');
  getEl('center')?.classList?.remove('rug-crash');
}

function syncRunState(s) {
  clearEffects();
  const cashEl = getEl('st-cash');
  const debtEl = getEl('st-debt');
  clearLerp('cash', cashEl);
  clearLerp('debt', debtEl);
  if (s) {
    lerpState.cash = Number.isFinite(s.cash) ? { displayed: s.cash, from: s.cash, target: s.cash, start: 0, rafId: null } : null;
    lerpState.debt = Number.isFinite(s.debt) ? { displayed: s.debt, from: s.debt, target: s.debt, start: 0, rafId: null } : null;
    if (cashEl && Number.isFinite(s.cash)) cashEl.textContent = fmtMoney(s.cash);
    if (debtEl && Number.isFinite(s.debt)) debtEl.textContent = fmtMoney(s.debt);
    syncStreakPill(s.stats?.winStreak || 0);
  } else {
    lerpState.cash = null;
    lerpState.debt = null;
    syncStreakPill(0);
  }
}

export function resetJuice() {
  clearEffects();
  clearLerp('cash', getEl('st-cash'));
  clearLerp('debt', getEl('st-debt'));
  lerpState.cash = null;
  lerpState.debt = null;
  syncStreakPill(0);
}

export function initJuice() {
  if (typeof document === 'undefined' || initialized) return;
  initialized = true;

  bus.on('tradeClosed', d => {
    if (!d || d.blocked) return;
    const anchor = getEl('chart-price') || getEl('trade') || getEl('chart');
    const pnl = d.finalPnl ?? 0;
    const cls = pnl >= 0 ? 'good' : 'bad';
    spawnPopup(fmtMoney(pnl, { sign: true }), cls, anchor, { dx: (Math.random() - 0.5) * 32, dy: -8 });
    if (d.reason === 'liquidated') {
      spawnStamp('💥 LIQUIDATED', 'liq', 1700);
    }
    const streak = d.winStreak ?? G.s?.stats?.winStreak ?? 0;
    syncStreakPill(streak);
    if (Number.isFinite(G.s?.cash)) lerpCounter('cash', 'st-cash', G.s.cash);
  });

  bus.on('debtPaid', d => {
    if (!d || !(d.amount > 0)) return;
    const anchor = getEl('st-debt');
    spawnPopup(`-${fmtMoney(d.amount)} DEBT`, 'debt', anchor);
    if (Number.isFinite(G.s?.cash)) lerpCounter('cash', 'st-cash', G.s.cash);
    const rem = Number.isFinite(d.remaining) ? d.remaining : G.s?.debt;
    if (Number.isFinite(rem)) lerpCounter('debt', 'st-debt', rem);
    if ((d.pct ?? 0) >= 0.10) spawnConfetti(24, anchor);
  });

  bus.on('xpGained', d => {
    if (!d || !(d.amount > 0)) return;
    const anchor = getEl('st-level');
    const xp = Math.max(1, Math.round(d.amount));
    spawnPopup(`+${xp} XP`, 'xp', anchor, { dx: (Math.random() - 0.5) * 24, dy: 0 });
  });

  bus.on('levelUp', d => {
    const lvl = typeof d === 'number' ? d : d?.level;
    if (!lvl) return;
    const anchor = getEl('st-level');
    spawnPopup(`⭐ LEVEL ${lvl}!`, 'level', anchor, { dx: 0, dy: -16 });
  });

  const celebrateActOrVictory = () => {
    const anchor = getEl('topbar') || getEl('center');
    spawnConfetti(30, anchor);
    if (G.s) {
      if (Number.isFinite(G.s.cash)) lerpCounter('cash', 'st-cash', G.s.cash);
      if (Number.isFinite(G.s.debt)) lerpCounter('debt', 'st-debt', G.s.debt);
    }
  };
  bus.on('actCleared', celebrateActOrVictory);
  bus.on('victory', celebrateActOrVictory);

  bus.on('boonProc', d => {
    if (!d) return;
    const chips = getEl('hud-chips');
    if (chips?.classList) {
      if (boonPulseTimer !== null) {
        clearTimeout(boonPulseTimer);
        activeTimers.delete(boonPulseTimer);
        boonPulseTimer = null;
      }
      chips.classList.remove('boon-proc-pulse');
      void chips.offsetWidth;
      chips.classList.add('boon-proc-pulse');
      boonPulseTimer = scheduleCleanup(550, () => {
        boonPulseTimer = null;
        chips.classList.remove('boon-proc-pulse');
      });
    }
    const boonCount = activePopups.filter(p => p.classList?.contains?.('boon') || /\bboon\b/.test(p.className || '')).length;
    const amtStr = Number.isFinite(d.amount) && d.amount !== 0 ? ` ${fmtMoney(d.amount, { sign: true })}` : '';
    spawnPopup(`${d.label || d.id}${amtStr}`, 'boon', chips, { dx: 0, dy: 14 + boonCount * 26 });
  });

  bus.on('bigEvent', e => {
    if (e?.type !== 'rug' && e?.kind !== 'rug') return;
    const sym = e.sym || '';
    const a = sym ? G.s?.assets?.find?.(x => x.sym === sym) : null;
    const prev = a?.history?.length >= 2 ? a.history[a.history.length - 2] : null;
    const fallbackDrop = prev > 0 && a?.price > 0 ? Math.max(0, (prev - a.price) / prev) : 0.9;
    const dropPct = Number.isFinite(e.dropPct) ? e.dropPct : fallbackDrop;
    const pct = Math.max(1, Math.round(dropPct * 100));
    const held = e.held ?? !!(sym && G.s?.positions?.some?.(p => p.sym === sym));
    const symLabel = sym ? `$${sym} ` : '';
    spawnStamp(`💀 RUG PULL: ${symLabel}-${pct}%`, `rug${held ? ' held' : ''}`, 2000);
    spawnVignette('rug', 1200);
    const center = getEl('center');
    if (center?.classList) {
      if (rugCrashTimer !== null) {
        clearTimeout(rugCrashTimer);
        activeTimers.delete(rugCrashTimer);
        rugCrashTimer = null;
      }
      center.classList.remove('rug-crash');
      void center.offsetWidth;
      center.classList.add('rug-crash');
      rugCrashTimer = scheduleCleanup(1200, () => {
        rugCrashTimer = null;
        center.classList.remove('rug-crash');
      });
    }
  });

  bus.on('strike', () => {
    spawnStamp('☠ STRIKE!', 'strike', 1500);
  });

  bus.on('strikeCleared', () => {
    spawnPopup('-1 STRIKE', 'level', getEl('st-strikes'));
  });

  bus.on('runChanged', syncRunState);
}
