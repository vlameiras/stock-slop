// Boss weeks: once per act, near the end, the creditor makes a scripted move.
import { ACTS, BOSSES, SECTOR_NAMES, TICKS_PER_DAY } from './data.js';
import { gainXP } from './progression.js';
import { pushNews } from './market.js';
import { bus, fill, hashStr, pick, withRng } from './util.js';

// Starts when you've been at it for 3+ weeks and have halved the debt, or at the latest in week 4.
export function maybeStartBoss(s) {
  const def = BOSSES[s.actIdx];
  if (!def || s.boss || s.bossDone[s.actIdx] || s.won) return;
  const half = s.debt <= ACTS[s.actIdx].debt * 0.5;
  if (!((s.weekInAct >= 3 && half) || s.weekInAct >= 4)) return;
  startBoss(s, def);
}

function startBoss(s, def) {
  s.boss = { act: s.actIdx, startT: s.t };
  s.bossDone[s.actIdx] = true;
  // Targets are rolled from the run seed, so a Daily run has the same boss targets for everyone.
  withRng(hashStr(`${s.seed}:boss:${s.actIdx}`), () => {
    let prev = null;
    for (const step of def.script) {
      const a = pickTarget(s, step.target, prev);
      prev = a;
      const text = (a ? fill(step.text, a) : step.text).replaceAll('{sector}', SECTOR_NAMES[step.sector] || '');
      s.events.push({
        id: s.t + step.day / 100, fireAt: s.t + step.day * TICKS_PER_DAY, type: step.type,
        sym: a?.sym ?? null, sector: step.sector ?? null, text, fake: false, conf: 0.99, src: 'boss',
      });
    }
  });
  pushNews(s, `⚠️ BOSS WEEK: "${def.name}". ${def.blurb}`, 'bad', null, 'boss');
  bus.emit('bossStart', { def, act: ACTS[s.actIdx] });
}

function pickTarget(s, target, prev) {
  if (!target) return null;
  if (target === 'prev' && prev) return prev;
  const pool = s.assets.filter(a => target === 'any' || target === 'prev' || a.kind === target);
  return pick(pool.length ? pool : s.assets);
}

// Called when the boss week's deadline resolves (survived = you made the payment).
export function endBoss(s, survived) {
  if (!s.boss) return;
  const def = BOSSES[s.boss.act];
  s.boss = null;
  s.events = s.events.filter(e => e.src !== 'boss'); // anything unscripted-yet is cancelled
  if (!survived) return;
  s.stats.bossesBeaten++;
  gainXP(s, 150 * (s.actIdx + 1));
  pushNews(s, `You survived "${def.name}". Bonus XP and a better boon.`, 'good', null, 'boss');
  bus.emit('bossBeaten', def);
}
