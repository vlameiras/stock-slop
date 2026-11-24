// Boons: pick 1 of 3 after each payment. Offers are rolled from the run seed, so a Daily run offers the same choices.
import { BOONS, RARITY_WEIGHTS } from './data.js';
import { gainXP } from './progression.js';
import { boon } from './fx.js';
import { hashStr, toast, weighted, withRng, fmtMoney } from './util.js';
import { scale } from './state.js';

export const boonDef = id => BOONS.find(b => b.id === id);

export function queueBoon(s, src) {
  s.boonQueue.push({ src });
}

// The offer on the table. Rolled once per queued offer and saved, so reloading doesn't re-roll it.
export function currentOffer(s) {
  if (s.boonOffer) return s.boonOffer;
  const next = s.boonQueue[0];
  if (!next) return null;
  s.boonRolls++;
  s.boonOffer = { src: next.src, ids: rollIds(s, next.src) };
  return s.boonOffer;
}

function eligible(s, b) {
  if (boon(s, b.id) >= b.max) return false;
  if (b.minAct && s.actIdx + 1 < b.minAct) return false;
  if (b.req && Object.entries(b.req).some(([id, r]) => (s.skills[id] || 0) < r)) return false;
  if (b.exclude && Object.entries(b.exclude).some(([id, r]) => (s.skills[id] || 0) >= r)) return false;
  return true;
}

function rollIds(s, src) {
  return withRng(hashStr(`${s.seed}:boon:${s.boonRolls}`), () => {
    const weights = RARITY_WEIGHTS[src === 'week' ? 'week' : 'big'];
    let pool = BOONS.filter(b => eligible(s, b));
    const ids = [];
    for (let i = 0; i < 3 && pool.length; i++) {
      // a big moment guarantees at least one rare when any is left
      const forceRare = src !== 'week' && i === 0 && pool.some(b => b.rarity === 'rare');
      const from = forceRare ? pool.filter(b => b.rarity === 'rare') : pool;
      const picked = weighted(from.map(b => [b, weights[b.rarity]]));
      ids.push(picked.id);
      pool = pool.filter(b => b !== picked);
    }
    return ids;
  });
}

const INSTANT = {
  windfall(s) {
    const amt = 400 * scale(s);
    s.cash += amt;
    return `+${fmtMoney(amt)} cash`;
  },
  haircut(s) {
    const cut = s.debt * 0.06;
    s.debt -= cut;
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
  return true;
}

export function skipBoon(s) {
  if (!currentOffer(s)) return;
  gainXP(s, 75);
  toast('Passed on the boon. +75 XP', 'info');
  finishOffer(s);
}

function finishOffer(s) {
  s.boonQueue.shift();
  s.boonOffer = null;
}

export const pendingBoon = s => s.boonQueue.length > 0;
