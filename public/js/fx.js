// Run-wide effects: boons + the run modifier + the active boss week, combined in one place.
// Only imports data.js so market/trading/economy/state can all use it without import cycles.
import { BOSSES, MODIFIERS, WEEK_DAYS } from './data.js';

export const boon = (s, id) => s.boons?.[id] || 0;
export const modifier = s => MODIFIERS.find(m => m.id === s.modifier) || {};
export const bossDef = s => (s.boss ? BOSSES[s.boss.act] : null);
export const bossFx = s => bossDef(s)?.fx || {};

export const feeMul = s => (modifier(s).feeMul ?? 1) * (bossFx(s).feeMul ?? 1);
export const interestMul = s =>
  (modifier(s).interestMul ?? 1) * (bossFx(s).interestMul ?? 1) * (1 - 0.25 * boon(s, 'accountant'));
export const weekDays = s => (modifier(s).weekDays ?? WEEK_DAYS) + boon(s, 'grace');
export const dueMul = s => (modifier(s).dueMul ?? 1) * Math.pow(0.85, boon(s, 'lowdue'));

// Market-wide volatility multiplier and extra drift from the modifier and boss week.
export const worldVol = s => (modifier(s).volMul ?? 1) * (bossFx(s).volMul ?? 1);
export const worldDrift = s => modifier(s).drift ?? 0;
