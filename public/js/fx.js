// Run-wide effects: boons + the run modifier + archetype + act passive + active boss week, combined in one place.
// Only imports data.js so market/trading/economy/state can all use it without import cycles.
import { ACTS, ARCHETYPES, BOSSES, MODIFIERS, WEEK_DAYS } from './data.js';

export const boon = (s, id) => s.boons?.[id] || 0;
export const modifier = s => MODIFIERS.find(m => m.id === s.modifier) || {};
export const archetype = s => ARCHETYPES.find(a => a.id === s?.archetype) || ARCHETYPES[0];
export const actPassive = s => ACTS[s.actIdx]?.passive || {};
export const bossDef = s => (s.boss ? BOSSES[s.boss.act] : null);
export const bossFx = s => bossDef(s)?.fx || {};

export const baseFeeMul = s => (modifier(s).feeMul ?? 1) * (bossFx(s).feeMul ?? 1) * (archetype(s).feeMul ?? 1);
export const feeMul = s => (boon(s, 'insiderkickback') > 0 ? 0 : baseFeeMul(s));
export const shortFeeMul = s => (archetype(s).shortFeeMul ?? 1) * (boon(s, 'nakedshort') > 0 ? 2 : 1);
export const longProfitTax = s => archetype(s).longProfitTax ?? 0;
export const levXpMul = s => archetype(s).levXpMul ?? 1;
export const rumorLeadBonus = s => archetype(s).rumorLead ?? 0;
export const hasSourceIntel = s => !!archetype(s).sourceIntel || (s.skills?.insider || 0) >= 2 || boon(s, 'wiretap') > 0;
export const shillXpBonus = s => archetype(s).shillXp ?? 0;
export const shillMomMul = s => archetype(s).shillMomMul ?? 1;
export const houseSpinMul = s => archetype(s).houseSpinMul ?? 1;
export const highRollerWinMul = s => archetype(s).highRollerWinMul ?? 1;

export function addBoonEarned(s, boonId, delta) {
  if (!boonId || !Number.isFinite(delta) || delta === 0) return;
  const stats = (s.stats ||= {});
  const map = (stats.boonEarned ||= {});
  map[boonId] = (map[boonId] || 0) + delta;
}

export const interestMul = s =>
  (modifier(s).interestMul ?? 1) * (bossFx(s).interestMul ?? 1) * (archetype(s).interestMul ?? 1) * (1 - 0.15 * boon(s, 'accountant')) * (1 + 0.4 * boon(s, 'ponzi'));
export const weekDays = s => (modifier(s).weekDays ?? WEEK_DAYS) + boon(s, 'grace');
export const dueMul = s => (modifier(s).dueMul ?? 1) * (archetype(s).dueMul ?? 1) * Math.pow(0.9, boon(s, 'lowdue'));

// Market-wide volatility multiplier, drift, fake-rumor shift, and mood speed.
export const worldVol = s => (modifier(s).volMul ?? 1) * (actPassive(s).volMul ?? 1) * (bossFx(s).volMul ?? 1) * (archetype(s).volMul ?? 1);
export const worldDrift = s => modifier(s).drift ?? 0;
export const fakeShift = s => (modifier(s).fakeAdd || 0) + (actPassive(s).fakeAdd || 0) - 0.1 * boon(s, 'factcheck') - 0.2 * boon(s, 'wiretap');
export const moodSpeed = s => actPassive(s).moodSpeed ?? 1;
export const idleCashFee = s => actPassive(s).cashFee ?? 0;
