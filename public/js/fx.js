// Run-wide effects: boons + the run modifier + archetype + act passive + active boss week, combined in one place.
// Only imports data.js and util.js so market/trading/economy/state can all use it without import cycles.
import { ACTS, ARCHETYPES, BOSSES, MODIFIERS, SECTOR_NAMES, TICKS_PER_DAY, WEEK_DAYS } from './data.js';
import { fill, hashStr, pick, withRng } from './util.js';

export const boon = (s, id) => s.boons?.[id] || 0;
export const modifier = s => MODIFIERS.find(m => m.id === s.modifier) || {};
export const archetype = s => ARCHETYPES.find(a => a.id === s?.archetype) || ARCHETYPES[0];
export const actPassive = s => ACTS[s.actIdx]?.passive || {};
export const bossDef = s => (s.boss ? BOSSES[s.boss.act] : null);
export const bossFx = s => bossDef(s)?.fx || {};

export const hasPawn = (s, id) => !!s?.pawned?.[id];
export const isShameless = s => hasPawn(s, 'dignity');
export const paydayDebtMul = s => (isShameless(s) ? 1.5 : 1.6);
export const coinFlipLuckMul = s => (hasPawn(s, 'ring') ? 0.9 : 1);

export const activeTempFx = s => (Array.isArray(s?.tempFx) ? s.tempFx : []).filter(
  fx => fx && (fx.daysLeft == null || fx.daysLeft > 0) && (fx.uses == null || fx.uses > 0),
);
export const tempProd = (s, key) => activeTempFx(s).reduce(
  (acc, fx) => (typeof fx[key] === 'number' && Number.isFinite(fx[key]) ? acc * fx[key] : acc),
  1,
);
export const tempSum = (s, key) => activeTempFx(s).reduce(
  (acc, fx) => (typeof fx[key] === 'number' && Number.isFinite(fx[key]) ? acc + fx[key] : acc),
  0,
);
export const sourceFakeAdj = (s, id) => {
  if (!id) return 0;
  return activeTempFx(s).reduce((acc, fx) => {
    let delta = 0;
    if (fx.sourceId === id && typeof fx.fakeDelta === 'number' && Number.isFinite(fx.fakeDelta)) delta += fx.fakeDelta;
    if (fx.sourceFake && typeof fx.sourceFake[id] === 'number' && Number.isFinite(fx.sourceFake[id])) delta += fx.sourceFake[id];
    return acc + delta;
  }, 0);
};
export const tempLevTiers = s => Math.max(0, Math.round(tempSum(s, 'levTiers')));
export const tempShillBonus = s => Math.max(0, Math.round(tempSum(s, 'shillBonus')));
export const tempLiqDebtPct = s => Math.max(0, tempSum(s, 'liqDebtPct'));
export const activeWinBoost = s => activeTempFx(s).reduce(
  (sum, fx) => sum + (typeof fx.nextWinBoost === 'number' && fx.nextWinBoost > 0 ? fx.nextWinBoost : 0),
  0,
);
export function consumeWinBoost(s) {
  if (!Array.isArray(s?.tempFx) || !s.tempFx.length) return 0;
  let total = 0;
  const kept = [];
  for (const fx of s.tempFx) {
    if (fx && (fx.daysLeft == null || fx.daysLeft > 0) && typeof fx.nextWinBoost === 'number' && fx.nextWinBoost > 0 && (fx.uses ?? 1) > 0) {
      total += fx.nextWinBoost;
      const left = (fx.uses ?? 1) - 1;
      if (left > 0) kept.push({ ...fx, uses: left });
    } else {
      kept.push(fx);
    }
  }
  if (total > 0) s.tempFx = kept;
  return total;
}

export const sideHustleMul = s => (hasPawn(s, 'car') ? 0.5 : 1) * tempProd(s, 'sideHustleMul');

export const baseFeeMul = s => (modifier(s).feeMul ?? 1) * (bossFx(s).feeMul ?? 1) * (archetype(s).feeMul ?? 1) * tempProd(s, 'feeMul');
export const feeMul = s => (boon(s, 'insiderkickback') > 0 ? 0 : baseFeeMul(s));
export const shortFeeMul = s => (archetype(s).shortFeeMul ?? 1) * (boon(s, 'nakedshort') > 0 ? 2 : 1);
export const longProfitTax = s => archetype(s).longProfitTax ?? 0;
export const levXpMul = s => archetype(s).levXpMul ?? 1;
export const rumorLeadBonus = s => archetype(s).rumorLead ?? 0;
export const hasSourceIntel = s => !!archetype(s).sourceIntel || (s.skills?.insider || 0) >= 2 || boon(s, 'wiretap') > 0;
export const shillXpBonus = s => archetype(s).shillXp ?? 0;
export const shillMomMul = s => archetype(s).shillMomMul ?? 1;
export const houseSpinMul = s => (archetype(s).houseSpinMul ?? 1) * (hasPawn(s, 'ring') ? 0.75 : 1) * tempProd(s, 'houseSpinMul');
export const highRollerWinMul = s => archetype(s).highRollerWinMul ?? 1;

export function addBoonEarned(s, boonId, delta) {
  if (!boonId || !Number.isFinite(delta) || delta === 0) return;
  const stats = (s.stats ||= {});
  const map = (stats.boonEarned ||= {});
  map[boonId] = (map[boonId] || 0) + delta;
}

export const interestMul = s =>
  (modifier(s).interestMul ?? 1) * (bossFx(s).interestMul ?? 1) * (archetype(s).interestMul ?? 1)
  * (1 - 0.15 * boon(s, 'accountant')) * (1 + 0.4 * boon(s, 'ponzi'))
  * (hasPawn(s, 'ring') ? 1.1 : 1) * tempProd(s, 'interestMul');
export const weekDays = s => (modifier(s).weekDays ?? WEEK_DAYS) + boon(s, 'grace');
export const dueMul = s => (modifier(s).dueMul ?? 1) * (archetype(s).dueMul ?? 1) * Math.pow(0.9, boon(s, 'lowdue')) * tempProd(s, 'dueMul');

// Market-wide volatility multiplier, drift, fake-rumor shift, and mood speed.
export const worldVol = s => (modifier(s).volMul ?? 1) * (actPassive(s).volMul ?? 1) * (bossFx(s).volMul ?? 1) * (archetype(s).volMul ?? 1) * tempProd(s, 'volMul');
export const worldDrift = s => modifier(s).drift ?? 0;
export const fakeShift = (s, src = null) =>
  (modifier(s).fakeAdd || 0) + (actPassive(s).fakeAdd || 0) - 0.1 * boon(s, 'factcheck') - 0.2 * boon(s, 'wiretap')
  + tempSum(s, 'fakeAdd') + (src ? sourceFakeAdj(s, src) : 0);
export const moodSpeed = s => actPassive(s).moodSpeed ?? 1;
export const idleCashFee = s => actPassive(s).cashFee ?? 0;

export function bossStepDays(s, def) {
  const wDays = weekDays(s);
  if (wDays >= WEEK_DAYS) return def.script.map(step => step.day);
  const maxDay = Math.max(1, wDays - 1);
  const days = def.script.map(step =>
    Math.min(maxDay, Math.max(1, Math.round((step.day / (WEEK_DAYS - 1)) * maxDay)))
  );
  for (let i = 1; i < days.length; i++) {
    if (days[i] <= days[i - 1]) days[i] = Math.min(maxDay, days[i - 1] + 1);
  }
  for (let i = days.length - 2; i >= 0; i--) {
    if (days[i] >= days[i + 1]) days[i] = Math.max(1, days[i + 1] - 1);
  }
  return days;
}

function pickBossTarget(s, target, prev) {
  if (!target) return null;
  if (target === 'prev' && prev) return prev;
  const assets = s.assets || [];
  if (!assets.length) return null;
  const pool = assets.filter(a => target === 'any' || target === 'prev' || a.kind === target);
  return pick(pool.length ? pool : assets);
}

export function buildBossSteps(s, actIdx, startT) {
  const def = BOSSES[actIdx];
  if (!def) return [];
  const days = bossStepDays(s, def);
  // Targets are rolled from the run seed, so a Daily run has the same boss targets for everyone.
  return withRng(hashStr(`${s.seed}:boss:${actIdx}`), () => {
    let prev = null;
    return def.script.map((step, idx) => {
      const d = days[idx];
      const a = pickBossTarget(s, step.target, prev);
      prev = a;
      const text = (a ? fill(step.text, a) : step.text).replaceAll('{sector}', SECTOR_NAMES[step.sector] || '');
      return {
        day: d,
        fireAt: startT + d * TICKS_PER_DAY,
        type: step.type,
        hint: step.hint,
        sym: a?.sym ?? null,
        sector: step.sector ?? null,
        text,
        fired: false,
      };
    });
  });
}
