// Boons: pick 1 of 3 after each payment. Offers are rolled from the run seed, so a Daily run offers the same choices.
import { BOONS, RARITY_WEIGHTS, SKILLS } from './data.js';
import { gainXP } from './progression.js';
import { addBoonEarned, boon } from './fx.js';
import { chance, hashStr, pick, toast, weighted, withRng, fmtMoney } from './util.js';
import { saveRun, scale, skill } from './state.js';

export const MAX_BOON_REROLLS = 3;

export const boonDef = id => BOONS.find(b => b.id === id);

export const rerollCashCost = (s, rerolls = s.boonOffer?.rerolls || 0) =>
  Math.round(150 * scale(s) * Math.pow(2, rerolls));

export const rerollTabCost = (s, rerolls = s.boonOffer?.rerolls || 0) =>
  Math.round(250 * scale(s) * Math.pow(2, rerolls));

export function rerollCost(s) {
  const offer = currentOffer(s);
  const rerolls = offer?.rerolls || 0;
  const cashCost = rerollCashCost(s, rerolls);
  const tabCost = rerollTabCost(s, rerolls);
  const exhausted = !offer || rerolls >= MAX_BOON_REROLLS;
  const canCash = !exhausted && s.cash >= cashCost;
  return { rerolls, max: MAX_BOON_REROLLS, cashCost, tabCost, canCash, exhausted };
}

export function ownedTags(s) {
  const tags = new Set();
  for (const sk of SKILLS) {
    if ((s.skills?.[sk.id] || 0) > 0 && sk.tags) {
      for (const t of sk.tags) tags.add(t);
    }
  }
  for (const b of BOONS) {
    if (boon(s, b.id) > 0 && b.tags) {
      for (const t of b.tags) tags.add(t);
    }
  }
  return tags;
}

export const ownedSynergyTags = ownedTags;

export function boonSynergies(s, defOrId) {
  const def = typeof defOrId === 'string' ? boonDef(defOrId) : defOrId;
  if (!def?.tags?.length) return [];
  const tags = ownedTags(s);
  return def.tags.filter(t => tags.has(t));
}

export function queueBoon(s, src) {
  s.boonQueue.push({ src });
}

// The offer on the table. Rolled once per queued offer and saved, so reloading doesn't re-roll it.
export function currentOffer(s) {
  if (s.boonOffer) {
    s.boonOffer.rerolls ??= 0;
    return s.boonOffer;
  }
  const next = s.boonQueue[0];
  if (!next) return null;
  s.boonRolls++;
  s.boonOffer = { src: next.src, ids: rollIds(s, next.src), rerolls: 0 };
  saveRun(s);
  return s.boonOffer;
}

function eligible(s, b) {
  if (boon(s, b.id) >= b.max) return false;
  if (b.minAct && s.actIdx + 1 < b.minAct) return false;
  if (b.reqShort && !skill(s, 'short') && !boon(s, 'bearpass')) return false;
  if (b.req && Object.entries(b.req).some(([id, r]) => (s.skills[id] || 0) < r)) return false;
  if (b.exclude && Object.entries(b.exclude).some(([id, r]) => (s.skills[id] || 0) >= r)) return false;
  return true;
}

function rollIds(s, src, excludeIds = []) {
  return withRng(hashStr(`${s.seed}:boon:${s.boonRolls}`), () => {
    const kind = src === 'week' ? 'week' : 'big';
    const weights = RARITY_WEIGHTS[kind];
    const cursedP = RARITY_WEIGHTS.cursedChance?.[kind] ?? 0;
    const exclude = new Set(excludeIds);
    const pool = BOONS.filter(b => eligible(s, b));
    let normalFresh = pool.filter(b => b.rarity !== 'cursed' && !exclude.has(b.id));
    let normalSeen = pool.filter(b => b.rarity !== 'cursed' && exclude.has(b.id));
    const cursedFresh = pool.filter(b => b.rarity === 'cursed' && !exclude.has(b.id));
    const cursedSeen = pool.filter(b => b.rarity === 'cursed' && exclude.has(b.id));
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const normalAvail = normalFresh.length ? normalFresh : normalSeen;
      const cursedAvail = cursedFresh.length ? cursedFresh : cursedSeen;
      // Dark Pool (cursed) deals only appear on slot 3, always alongside normal choices.
      if (i === 2 && ids.length >= 1 && cursedAvail.length > 0 && chance(cursedP)) {
        const picked = pick(cursedAvail);
        ids.push(picked.id);
        continue;
      }
      if (!normalAvail.length) break;
      // a big moment guarantees at least one rare when any is left
      const forceRare = src !== 'week' && i === 0 && normalAvail.some(b => b.rarity === 'rare');
      const from = forceRare ? normalAvail.filter(b => b.rarity === 'rare') : normalAvail;
      const picked = weighted(from.map(b => [b, weights[b.rarity]]));
      ids.push(picked.id);
      normalFresh = normalFresh.filter(b => b !== picked);
      normalSeen = normalSeen.filter(b => b !== picked);
    }
    return ids;
  });
}

export function rerollBoonOffer(s, { onTab = false } = {}) {
  const offer = currentOffer(s);
  if (!offer) return { ok: false, reason: 'No active offer' };
  const rerolls = offer.rerolls || 0;
  if (rerolls >= MAX_BOON_REROLLS) return { ok: false, reason: 'Max rerolls reached' };

  const cashCost = rerollCashCost(s, rerolls);
  const tabCost = rerollTabCost(s, rerolls);
  let paidCash = 0;
  let addedDebt = 0;

  if (s.cash >= cashCost && !onTab) {
    s.cash -= cashCost;
    paidCash = cashCost;
  } else if (onTab) {
    s.debt += tabCost;
    addedDebt = tabCost;
  } else {
    return { ok: false, reason: 'Not enough cash', cashCost, tabCost };
  }

  const seen = [...offer.ids];
  s.boonRolls++;
  const nextOffer = { ...offer, rerolls: rerolls + 1, ids: rollIds(s, offer.src, seen) };
  s.boonOffer = nextOffer;
  saveRun(s);
  toast(
    addedDebt > 0
      ? `🎲 Rerolled offer on the tab (+${fmtMoney(addedDebt)} debt)`
      : `🎲 Rerolled offer (-${fmtMoney(paidCash)})`,
    addedDebt > 0 ? 'warn' : 'info',
  );
  return { ok: true, offer: nextOffer, paidCash, addedDebt };
}

export function rerollBoon(s) {
  const rr = rerollCost(s);
  return rerollBoonOffer(s, { onTab: !rr.canCash });
}

const INSTANT = {
  windfall(s) {
    const amt = 400 * scale(s);
    s.cash += amt;
    addBoonEarned(s, 'windfall', amt);
    return `+${fmtMoney(amt)} cash`;
  },
  haircut(s) {
    const cut = s.debt * 0.06;
    s.debt -= cut;
    addBoonEarned(s, 'haircut', cut);
    return `-${fmtMoney(cut)} debt`;
  },
  nepo(s) { s.skillPoints++; return '+1 skill point'; },
  thickskull(s) { s.maxStrikes++; return '+1 strike allowed'; },
  grace(s) { s.deadlineDay += 1; return 'deadline +1 day'; },
  lowdue(s) { s.weeklyDue = Math.round(s.weeklyDue * 0.9); return 'this week\'s payment -10%'; },
};

export function takeBoon(s, id) {
  const offer = currentOffer(s);
  if (!offer || !offer.ids.includes(id)) return false;
  s.boons[id] = boon(s, id) + 1;
  const note = INSTANT[id]?.(s);
  const def = boonDef(id);
  toast(`${def.icon} ${def.name}${note ? ': ' + note : ''}`, 'level');
  finishOffer(s);
  saveRun(s);
  return true;
}

export function skipBoon(s) {
  if (!currentOffer(s)) return;
  gainXP(s, 75);
  toast('Passed on the boon. +75 XP', 'info');
  finishOffer(s);
  saveRun(s);
}

function finishOffer(s) {
  s.boonQueue.shift();
  s.boonOffer = null;
}

export function grantRandomBoon(s, rarities = ['common', 'uncommon']) {
  const pool = BOONS.filter(b => rarities.includes(b.rarity) && eligible(s, b));
  if (!pool.length) return null;
  const picked = pick(pool);
  s.boons[picked.id] = boon(s, picked.id) + 1;
  const note = INSTANT[picked.id]?.(s);
  toast(`${picked.icon} ${picked.name}${note ? ': ' + note : ''}`, 'level');
  return { def: picked, note };
}

export const pendingBoon = s => s.boonQueue.length > 0;
