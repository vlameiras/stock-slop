import { G } from './ctx.js';
import { TICK_MS, TICKS_PER_DAY } from './data.js';
import { clearRun, loadMeta, loadRun, newRun, saveMeta, saveRun } from './state.js';
import { stepMarket } from './market.js';
import { checkLiquidations } from './trading.js';
import { gameOver, onNewDay, updatePeak } from './economy.js';
import { legacyForRun } from './progression.js';
import { closeModal, initUI, openModal, render, resetUI } from './ui.js';
import { bus } from './util.js';
import { initAudio } from './audio.js';
import { initJuice } from './juice.js';
import { dailyDate, dailyResult, dailySeed } from './daily.js';

const MAX_TICKS_PER_FRAME = 8;

function tick(s) {
  s.t++;
  stepMarket(s);
  checkLiquidations(s);
  if (s.t % TICKS_PER_DAY === 0) {
    onNewDay(s);
    saveRun(s);
  }
  updatePeak(s);
}

// Award Legacy exactly once per run.
function awardLegacy(s) {
  if (s.legacyEarned != null) return;
  const m = G.meta;
  s.legacyEarned = legacyForRun(s);
  m.legacy += s.legacyEarned;
  m.runs++;
  m.best.netWorth = Math.max(m.best.netWorth, s.stats.peakNetWorth);
  m.best.act = Math.max(m.best.act, s.actIdx + 1);
  m.best.level = Math.max(m.best.level, s.level);
  // a Daily run is over for good once it ends, however it ended
  if (s.dailyRun) m.dailies[s.dailyRun] = { ...m.dailies[s.dailyRun], status: 'done', ...dailyResult(s), submitted: !!m.dailies[s.dailyRun]?.submitted };
  saveMeta(m);
  clearRun();
}

function startNewRun() {
  G.s = newRun(G.meta);
  resetUI();
  bus.emit('runChanged', G.s);
  closeModal();
  saveRun(G.s);
  openModal('intro');
}

// One attempt per UTC day. Only allowed when no run is in progress (or the current one hasn't started).
function startDaily() {
  const date = dailyDate();
  const s = G.s;
  if (G.meta.dailies[date]) return;
  if (s && !s.over && s.t > 0) return;
  G.meta.dailies[date] = { status: 'active' };
  saveMeta(G.meta);
  G.s = newRun(G.meta, { seed: dailySeed(date), dailyDate: date });
  resetUI();
  bus.emit('runChanged', G.s);
  closeModal();
  saveRun(G.s);
  openModal('intro');
}

// Modifiers are optional. Flip the preference and redo the (not yet started) run.
function setModifiers(on) {
  if (G.s.t > 0 && !G.s.over) return;
  G.meta.modifiersOff = !on;
  saveMeta(G.meta);
  G.s = newRun(G.meta);
  resetUI();
  bus.emit('runChanged', G.s);
  closeModal();
  saveRun(G.s);
  openModal('intro');
}

function setArchetype(id) {
  if (!G.s || G.s.t > 0 || G.s.dailyRun || G.s.over) return;
  G.meta.lastArchetype = id;
  saveMeta(G.meta);
  G.s = newRun(G.meta, { seed: G.s.seed, archetype: id });
  resetUI();
  bus.emit('runChanged', G.s);
  saveRun(G.s);
  render();
}

function endRun(reason) {
  gameOver(G.s, reason); // emits gameOver → awardLegacy + modal
}

bus.on('gameOver', () => {
  awardLegacy(G.s);
  render();
});

// ---------- loop ----------
let last = performance.now();
let acc = 0;
function frame(now) {
  const dt = Math.min(now - last, 1000);
  last = now;
  const s = G.s;
  // boon offers wait until nothing else is on screen, ahead of encounters
  if (s && !s.over && !G.modal) {
    if (s.boonQueue.length) openModal('boon');
    else if (s.encounterQueue.length) openModal('encounter');
  }
  if (s && !s.over && !G.modal && G.speed > 0) {
    acc += dt * G.speed;
    let n = 0;
    while (acc >= TICK_MS && n < MAX_TICKS_PER_FRAME && !s.over && !G.modal) {
      tick(s);
      acc -= TICK_MS;
      n++;
    }
    if (n === MAX_TICKS_PER_FRAME) acc = 0;
    if (n) render();
  } else {
    acc = 0;
  }
  requestAnimationFrame(frame);
}

// ---------- boot ----------
G.meta = loadMeta();
initAudio();
initJuice();
initUI({
  newRun: startNewRun,
  startDaily,
  setModifiers,
  setArchetype,
  endRun,
  saveMeta: () => saveMeta(G.meta),
});

const saved = loadRun();
if (saved) {
  G.s = saved;
  bus.emit('runChanged', G.s);
  render();
} else {
  G.s = newRun(G.meta);
  bus.emit('runChanged', G.s);
  render();
  openModal('intro');
}

const persist = () => G.s && saveRun(G.s);
window.addEventListener('beforeunload', persist);
document.addEventListener('visibilitychange', () => document.hidden && persist());
setInterval(persist, 10_000);

requestAnimationFrame(frame);

// Dev cheat handle: in the console on localhost, e.g. `slop.s.cash = 1e6`
if (location.hostname === 'localhost') window.slop = G;
