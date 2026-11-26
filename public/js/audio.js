// Sound effects (generated with ElevenLabs sound generation). Browsers only allow audio after a user gesture,
// which is always true by the time any of these events fire. A mute toggle is saved in localStorage.
import { G } from './ctx.js';
import { bus, prand } from './util.js';

const FILES = {
  trade: 'trade', win: 'win', liquid: 'liquid', levelup: 'levelup', boon: 'boon',
  boss: 'boss', strike: 'strike', victory: 'victory', msg: 'msg',
};
const VOLUME = { trade: 0.45, win: 0.6, liquid: 0.7, levelup: 0.55, boon: 0.6, boss: 0.7, strike: 0.7, victory: 0.7, msg: 0.35 };
const MUTE_KEY = 'stockslop.muted';
export const THROTTLE_MS = 80;

let muted = false;
try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* storage unavailable */ }
const cache = {};
const lastPlayed = {};
let audioCtx = null;
let busInitialized = false;
let clickListenerAttached = false;
let clickBoundDoc = null;

const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

export const winRate = (streak = 0) => 1 + Math.min(0.35, Math.max(0, Number(streak) || 0) * 0.05);

export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  try { localStorage.setItem(MUTE_KEY, v ? '1' : '0'); } catch { /* ignore */ }
}

export function resetAudio({ clearCache = false } = {}) {
  for (const k of Object.keys(lastPlayed)) delete lastPlayed[k];
  if (clearCache) for (const k of Object.keys(cache)) delete cache[k];
  audioCtx = null;
}

export function play(name, opts = {}) {
  if (muted || typeof Audio === 'undefined' || !FILES[name]) return false;
  const now = nowMs();
  if (!opts.force && lastPlayed[name] !== undefined && (now - lastPlayed[name]) < THROTTLE_MS) return false;
  lastPlayed[name] = now;
  const a = (cache[name] ||= new Audio(`audio/${FILES[name]}.mp3`));
  a.volume = opts.volume ?? VOLUME[name] ?? 0.5;
  const rate = Number.isFinite(opts.rate) && opts.rate > 0 ? opts.rate : 1;
  try {
    a.preservesPitch = false;
    a.mozPreservesPitch = false;
    a.webkitPreservesPitch = false;
    a.playbackRate = rate;
  } catch { /* ignore */ }
  a.currentTime = 0;
  try {
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(() => {}); // autoplay blocked or file missing: stay silent
  } catch { /* ignore */ }
  return true;
}

export function playClick() {
  if (muted) return false;
  const now = nowMs();
  if (lastPlayed.__click !== undefined && (now - lastPlayed.__click) < THROTTLE_MS) return false;
  const Ctx = (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext))
    || (typeof globalThis !== 'undefined' && (globalThis.AudioContext || globalThis.webkitAudioContext));
  if (!Ctx) return false;
  lastPlayed.__click = now;
  try {
    audioCtx ||= new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume?.().catch?.(() => {});
    const t0 = audioCtx.currentTime || 0;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, t0);
    osc.frequency.exponentialRampToValueAtTime(280, t0 + 0.018);
    gain.gain.setValueAtTime(0.035, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.02);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.022);
    return true;
  } catch {
    return false;
  }
}

export function initAudio() {
  if (!busInitialized) {
    busInitialized = true;
    bus.on('toast', ({ msg, tone }) => {
      if (tone === 'level') play(/LEVEL/.test(msg) ? 'levelup' : 'boon', { rate: prand(0.97, 1.03) });
      else if (/LIQUIDATED/.test(msg)) play('liquid');
    });
    bus.on('tradeClosed', d => {
      if (!d || d.blocked) return;
      if (['liquidated', 'rescued', 'rugsurf'].includes(d.reason)) return;
      if ((d.finalPnl ?? 0) >= 0) {
        const streak = d.winStreak ?? G.s?.stats?.winStreak ?? 0;
        play('win', { rate: winRate(streak) });
      } else {
        play('trade', { rate: prand(0.96, 1.04) });
      }
    });
    bus.on('boonProc', () => play('boon', { rate: prand(0.96, 1.04) }));
    bus.on('strike', () => play('strike'));
    bus.on('bossStart', () => play('boss'));
    bus.on('actCleared', () => play('victory'));
    bus.on('victory', () => play('victory'));
    bus.on('creditorSays', ({ key }) => { if (key !== 'strike') play('msg'); });
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && (!clickListenerAttached || clickBoundDoc !== document)) {
    clickListenerAttached = true;
    clickBoundDoc = document;
    document.addEventListener('click', e => {
      const btn = e?.target?.closest?.('button:not(:disabled)');
      if (!btn) return;
      if (btn.matches?.('#btn-long, #btn-short, #btn-mute, #btn-close-all, [data-close], [data-half], [data-flip]')) return;
      playClick();
    });
  }
}
