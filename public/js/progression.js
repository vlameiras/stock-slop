import { SKILLS, PERKS } from './data.js';
import { bus, toast } from './util.js';
import { act } from './state.js';
import { boon, modifier } from './fx.js';

export const xpNeeded = level => Math.round(70 * Math.pow(level, 1.42));

export function gainXP(s, amount, source = null) {
  if (amount <= 0) return;
  const gained = amount * s.xpMult * (1 + 0.2 * boon(s, 'xpboost'));
  s.xp += gained;
  bus.emit('xpGained', { amount: gained, source });
  while (s.xp >= xpNeeded(s.level)) {
    s.xp -= xpNeeded(s.level);
    s.level++;
    s.skillPoints++;
    toast(`⭐ LEVEL ${s.level}! +1 skill point`, 'level');
    bus.emit('levelUp', { level: s.level });
  }
}

export function grantMilestone(s, id, xp, label) {
  if (s.milestones?.[id]) return false;
  (s.milestones ||= {})[id] = true;
  gainXP(s, xp);
  toast(`🏅 ${label} (+${xp} XP)`, 'level');
  return true;
}

// XP for realized profit is relative to the current act so it stays meaningful as numbers grow.
export const profitXP = (s, profit) => (profit > 0 ? 2 + (profit / act(s).debt) * 400 : 0);

export function skillStatus(s, def) {
  const rank = s.skills[def.id] || 0;
  const max = def.ranks.length;
  if (rank >= max) return { rank, max, state: 'maxed' };
  const needAct = Math.max(def.minAct || 1, def.rankAct?.[rank] || 1);
  if (s.actIdx + 1 < needAct) {
    return { rank, max, state: 'locked', why: `Unlocks in Act ${needAct}` };
  }
  const missing = Object.entries(def.req || {}).filter(([id, r]) => (s.skills[id] || 0) < r);
  if (missing.length) {
    const names = missing.map(([id, r]) => `${SKILLS.find(x => x.id === id).name} ${toRoman(r)}`);
    return { rank, max, state: 'locked', why: 'Requires ' + names.join(', ') };
  }
  const cost = def.cost[rank];
  return { rank, max, cost, state: s.skillPoints >= cost ? 'buyable' : 'poor' };
}

export function buySkill(s, id) {
  const def = SKILLS.find(x => x.id === id);
  const st = skillStatus(s, def);
  if (st.state !== 'buyable') return false;
  s.skillPoints -= st.cost;
  s.skills[id] = st.rank + 1;
  toast(`${def.icon} ${def.name} ${toRoman(st.rank + 1)} unlocked`, 'level');
  return true;
}

export function perkStatus(meta, def) {
  const rank = meta.perks[def.id] || 0;
  if (rank >= def.max) return { rank, state: 'maxed' };
  const cost = def.cost(rank);
  return { rank, cost, state: meta.legacy >= cost ? 'buyable' : 'poor' };
}

export function buyPerk(meta, id) {
  const def = PERKS.find(x => x.id === id);
  const st = perkStatus(meta, def);
  if (st.state !== 'buyable') return false;
  meta.legacy -= st.cost;
  meta.perks[id] = st.rank + 1;
  return true;
}

export function legacyForRun(s) {
  const nw = Math.max(1, s.stats.peakNetWorth);
  const base = s.level * 1.5 + s.stats.actsCleared * 10 + Math.log10(nw) * 2 + (s.won ? 50 : 0);
  return Math.floor(base * (modifier(s).legacyMul ?? 1));
}

export const toRoman = n => ['', 'I', 'II', 'III', 'IV', 'V'][n] || String(n);
