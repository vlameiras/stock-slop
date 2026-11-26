// Boss weeks: once per act, near the end, the creditor makes a scripted move.
import { ACTS, BOSSES } from './data.js';
import { bossStepDays, buildBossSteps, weekDays } from './fx.js';
import { day } from './state.js';
import { gainXP } from './progression.js';
import { pushNews } from './market.js';
import { bus, toast } from './util.js';

export { bossStepDays };

export const BOSS_CLIMAX_DEBT_FRAC = 0.30;
export const BOSS_FINAL_STAND_FRAC = 0.10;

export const bossClimaxThreshold = s => {
  const a = ACTS[s.actIdx];
  return a ? Math.round(a.debt * BOSS_CLIMAX_DEBT_FRAC) : 0;
};

export function bossRuleLabels(def) {
  const fx = def?.fx || {};
  return [
    fx.interestMul && `Interest ×${fx.interestMul}`,
    fx.feeMul && `Fees ×${fx.feeMul}`,
    fx.volMul && `Volatility ×${fx.volMul}`,
    fx.levCap && `Max leverage ${fx.levCap}x`,
    fx.shortBan && 'Shorting banned',
  ].filter(Boolean);
}

// Strict Insider II+ gate (or already fired); never use hasSourceIntel(s) so Whistleblower at Insider I sees no spoilers.
export const isBossStepSymVisible = (s, step) => !!(step?.sym && (step.fired || (s.skills?.insider || 0) >= 2));

// Mandatory act climax: starts in week 3+, or whenever debt drops to <= 30% of the act's starting debt.
export function maybeStartBoss(s, opts = {}) {
  const def = BOSSES[s.actIdx];
  if (!def || s.boss || s.bossDone?.[s.actIdx] || s.won || s.over) return false;
  const climax = s.debt <= ACTS[s.actIdx].debt * BOSS_CLIMAX_DEBT_FRAC;
  if (!(s.weekInAct >= 3 || climax)) return false;
  return startBoss(s, def, opts);
}

export function startBoss(s, def, opts = {}) {
  if (!def || s.boss) return false;
  const built = buildBossSteps(s, s.actIdx, s.t);
  s.boss = {
    act: s.actIdx,
    startT: s.t,
    steps: built.map(({ day: d, fireAt, hint, sym, sector, fired }) => ({ day: d, fireAt, hint, sym, sector, fired })),
  };
  (s.bossDone ||= {})[s.actIdx] = true;
  s.deadlineDay = Math.max(s.deadlineDay, day(s) + weekDays(s));
  for (const st of built) {
    s.events.push({
      id: s.t + st.day / 100,
      fireAt: st.fireAt,
      type: st.type,
      sym: st.sym,
      sector: st.sector,
      text: st.text,
      fake: false,
      conf: 0.99,
      src: 'boss',
    });
  }
  pushNews(s, `⚠️ BOSS WEEK: "${def.name}". ${def.blurb}`, 'bad', null, 'boss');
  bus.emit('bossStart', { def, act: ACTS[s.actIdx], fromPay: !!opts.fromPay });
  return true;
}

// Called when the boss week's deadline resolves or debt is paid off during the Boss Week.
export function endBoss(s, survived) {
  if (!s.boss) return;
  const actIdx = s.boss.act;
  const def = BOSSES[actIdx];
  s.boss = null;
  s.events = s.events.filter(e => e.src !== 'boss'); // anything unscripted-yet is cancelled
  if (!survived) return;
  s.stats.bossesBeaten = (s.stats.bossesBeaten || 0) + 1;
  const defeated = (s.stats.bossesDefeated ||= []);
  if (!defeated.includes(actIdx)) defeated.push(actIdx);
  const xp = 150 * (actIdx + 1);
  gainXP(s, xp);
  toast(`🏆 BOSS DEFEATED: "${def.name}"! +${xp} XP`, 'level');
  pushNews(s, `You beat "${def.name}". Bonus XP and a better boon.`, 'good', null, 'boss');
  bus.emit('bossBeaten', { def, actIdx, act: ACTS[actIdx], xp });
}
