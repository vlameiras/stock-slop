// Sound effects (generated with ElevenLabs sound generation). Browsers only allow audio after a user gesture,
// which is always true by the time any of these events fire. A mute toggle is saved in localStorage.
import { bus } from './util.js';

const FILES = {
  trade: 'trade', win: 'win', liquid: 'liquid', levelup: 'levelup', boon: 'boon',
  boss: 'boss', strike: 'strike', victory: 'victory', msg: 'msg',
};
const VOLUME = { trade: 0.45, win: 0.6, liquid: 0.7, levelup: 0.55, boon: 0.6, boss: 0.7, strike: 0.7, victory: 0.7, msg: 0.35 };
const MUTE_KEY = 'stockslop.muted';

let muted = false;
try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* storage unavailable */ }
const cache = {};

export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  try { localStorage.setItem(MUTE_KEY, v ? '1' : '0'); } catch { /* ignore */ }
}

export function play(name) {
  if (muted || typeof Audio === 'undefined' || !FILES[name]) return;
  const a = (cache[name] ||= new Audio(`audio/${FILES[name]}.mp3`));
  a.volume = VOLUME[name] ?? 0.5;
  a.currentTime = 0;
  a.play().catch(() => {}); // autoplay blocked or file missing: stay silent
}

export function initAudio() {
  bus.on('toast', ({ msg, tone }) => {
    if (tone === 'level') play(/LEVEL/.test(msg) ? 'levelup' : 'boon');
    else if (/Closed .*: \+/.test(msg)) play('win');
    else if (/LIQUIDATED/.test(msg)) play('liquid');
  });
  bus.on('tradeClosed', d => {
    if (d && !['liquidated', 'rescued', 'rugsurf'].includes(d.reason) && d.finalPnl >= 0 && d.items?.length) {
      play('win');
    }
  });
  bus.on('bigWin', () => play('win'));
  bus.on('strike', () => play('strike'));
  bus.on('bossStart', () => play('boss'));
  bus.on('actCleared', () => play('victory'));
  bus.on('victory', () => play('victory'));
  bus.on('creditorSays', ({ key }) => { if (key !== 'strike') play('msg'); });
}
