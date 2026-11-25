import { FEE_STEPS, LEVERAGE_STEPS } from './data.js';
import { act, asset, posValue, skill } from './state.js';
import { gainXP, profitXP } from './progression.js';
import { addBoonEarned, baseFeeMul, boon, bossFx, feeMul, levXpMul, longProfitTax, modifier, shortFeeMul } from './fx.js';
import { bus, toast, fmtMoney } from './util.js';

const SEATBELT_FLOOR = 0.4; // seatbelt closes the position when 40% of margin is left
const TRAIL_ARM = 1.5;      // the Trailing Stop boon arms once a position is worth 150% of its margin...
const TRAIL_GIVEBACK = 0.75; // ...and closes it if the value falls to 75% of its peak
export const DIAMOND_LOCK_TICKS = 15;
export const DIAMOND_HOLD_TICKS = 25;

export const baseFeeRate = (s, side = 'long') => FEE_STEPS[skill(s, 'fees')] * baseFeeMul(s) * (side === 'short' ? shortFeeMul(s) : 1);
export const feeRate = (s, side = 'long') => FEE_STEPS[skill(s, 'fees')] * feeMul(s) * (side === 'short' ? shortFeeMul(s) : 1);
export const leverageOptions = s => {
  const tiers = Math.min(LEVERAGE_STEPS.length, skill(s, 'leverage') + boon(s, 'marginmate') + 2 * boon(s, 'bloodpact') + 1);
  const cap = bossFx(s).levCap ?? Infinity;
  const opts = LEVERAGE_STEPS.slice(0, tiers).filter(l => l <= cap);
  return opts.length ? opts : [1];
};
export const canShort = s => !!(skill(s, 'short') || boon(s, 'bearpass'));
export const shortBanned = s => !!bossFx(s).shortBan;

// The fraction of margin at which a position bails out (0 = only liquidation at zero; -0.2 = Margin Pact -120%).
export const bailFloor = s => (skill(s, 'seatbelt') ? SEATBELT_FLOOR : boon(s, 'bloodpact') > 0 ? -0.2 : 0);
export const lossAllowed = s => 1 - bailFloor(s);

// The opening fee, after Comp Account (first trade of each day) or Shell Company (0% fees).
export const effectiveOpenFeeRate = (s, side = 'long') => (boon(s, 'freeday') && !s.daily?.freeUsed ? 0 : feeRate(s, side));

export function openFee(s, margin, lev, side = 'long') {
  return margin * lev * effectiveOpenFeeRate(s, side);
}

// Largest margin you can post given cash, leverage and the opening fee.
export const maxMargin = (s, lev, side = 'long') => Math.max(0, s.cash / (1 + lev * effectiveOpenFeeRate(s, side)));

export function liquidationPrice(s, p) {
  const move = (p.margin * lossAllowed(s)) / p.qty;
  return p.side === 'long' ? p.entry - move : p.entry + move;
}

export function diamondLockTicks(s, p) {
  if (!p || !boon(s, 'diamondhands')) return 0;
  const left = DIAMOND_LOCK_TICKS - (s.t - p.openedAt);
  if (left <= 0) return 0;
  const price = asset(s, p.sym)?.price ?? p.entry;
  const value = Math.max(0, posValue(p, price));
  const fee = p.qty * price * feeRate(s, p.side);
  const basePnl = Math.max(0, value - fee) - p.margin;
  return basePnl < 0 ? left : 0;
}

export function openPosition(s, sym, side, margin, lev) {
  const a = asset(s, sym);
  if (!a) return 'Unknown asset';
  if (side === 'short' && shortBanned(s)) return 'Short selling is banned this week';
  if (side === 'short' && !canShort(s)) return 'Short selling is locked';
  if (!leverageOptions(s).includes(lev)) return 'Leverage locked';
  if (!(margin > 0)) return 'Enter an amount';
  const fee = openFee(s, margin, lev, side);
  const eps = Math.max(1e-6, s.cash * 1e-12);
  if (margin + fee > s.cash + eps) return 'Not enough cash';
  const normalFee = margin * lev * baseFeeRate(s, side);
  if (boon(s, 'insiderkickback') > 0) {
    if (normalFee > 0) addBoonEarned(s, 'insiderkickback', normalFee);
  } else if (fee === 0 && normalFee > 0) {
    (s.daily ||= {}).freeUsed = true;
    if (boon(s, 'freeday') > 0) addBoonEarned(s, 'freeday', normalFee);
  }
  const allIn = s.cash > 0 && (margin + fee >= s.cash * 0.75 - eps);
  s.cash = Math.max(0, s.cash - margin - fee);
  s.positions.push({
    id: s.nextPosId++, sym, side, lev, margin,
    entry: a.price, qty: (margin * lev) / a.price, openedAt: s.t,
    ...(allIn ? { allIn: true } : {}),
  });
  s.stats.trades++;
  gainXP(s, 3 * (lev >= 2 ? levXpMul(s) : 1));
  return null;
}

const BAIL_LABEL = { seatbelt: '🪢 Seatbelt saved you. ', trail: '🛑 Trailing stop locked it in. ' };

// reason: manual | liquidated | seatbelt | trail | rescued (Second Wind) | rugsurf (Rug Surfer)
export function closePosition(s, id, reason = 'manual') {
  const i = s.positions.findIndex(p => p.id === id);
  if (i < 0) return null;
  const p = s.positions[i];
  const price = asset(s, p.sym).price;
  const value = Math.max(0, posValue(p, price));
  const free = reason === 'liquidated' || reason === 'rescued' || reason === 'rugsurf';
  const fee = free ? 0 : p.qty * price * feeRate(s, p.side);
  const basePayout = reason === 'liquidated' ? 0 : (reason === 'rescued' || reason === 'rugsurf') ? p.margin * 0.5 : Math.max(0, value - fee);
  const basePnl = basePayout - p.margin;

  if (reason === 'manual' && boon(s, 'diamondhands') > 0 && basePnl < 0) {
    const lockTicks = DIAMOND_LOCK_TICKS - (s.t - p.openedAt);
    if (lockTicks > 0) {
      toast(`💎 Diamond Hands: ${p.sym} is locked for ${lockTicks} more tick${lockTicks === 1 ? '' : 's'} while losing.`, 'warn');
      return { blocked: true, reason: 'diamondhands', ticksLeft: lockTicks, id: p.id, sym: p.sym };
    }
  }

  const items = [];
  if (basePnl > 1e-9 && reason !== 'rescued' && reason !== 'rugsurf') {
    const pushItem = (itemId, boonId, icon, name, pct) => {
      if (!pct) return;
      items.push({ id: itemId, boonId, icon, name, pct, amt: basePnl * pct });
    };
    if (boon(s, 'carry') > 0) pushItem('carry', 'carry', '💸', 'Carried Interest', 0.08 * boon(s, 'carry'));
    if (boon(s, 'vulture') > 0 && (p.side === 'short' || s.mood?.name === 'panic')) {
      pushItem('vulture', 'vulture', '🦅', 'Crisis Profiteer', 0.2 * boon(s, 'vulture'));
    }
    if (boon(s, 'rugsurfer') > 0 && p.side === 'short' && p.rugged) {
      pushItem('rugsurfer', 'rugsurfer', '🏄', 'Rug Surfer', 0.5);
    }
    if (boon(s, 'bloodmoney') > 0 && s.strikes > 0) {
      pushItem('bloodmoney', 'bloodmoney', '🩸', 'Blood in the Water', 0.15 * s.strikes * boon(s, 'bloodmoney'));
    }
    if (boon(s, 'nakedshort') > 0 && p.side === 'short') {
      pushItem('nakedshort', 'nakedshort', '🩳', 'Naked Shorting', 0.4 * boon(s, 'nakedshort'));
    }
    if (boon(s, 'diamondhands') > 0 && (s.t - p.openedAt) >= DIAMOND_HOLD_TICKS) {
      pushItem('diamondhands', 'diamondhands', '💎', 'Diamond Hands', 0.35 * boon(s, 'diamondhands'));
    }
    if (boon(s, 'doubleornothing') > 0 && p.allIn) {
      pushItem('doubleornothing', 'doubleornothing', '🪙', 'All-In Mentality', 0.3 * boon(s, 'doubleornothing'));
    }
    if (s.casinoBoost > 0) {
      pushItem('casinoBoost', 'highroller', '🎲', "Comp'd High Roller", s.casinoBoost);
      s.casinoBoost = 0;
    }
    if ((modifier(s).profitTax || 0) > 0) {
      pushItem('profitTax', null, '🧾', 'Tax Season', -modifier(s).profitTax);
    }
    if (p.side === 'long' && longProfitTax(s) > 0) {
      pushItem('longProfitTax', null, '🐻', 'Permabear Tax', -longProfitTax(s));
    }
    if (boon(s, 'insiderkickback') > 0) {
      pushItem('insiderkickback', 'insiderkickback', '💼', 'Shell Company', -0.12 * boon(s, 'insiderkickback'));
    }
  }

  const adj = items.reduce((sum, x) => sum + x.amt, 0);
  const payout = Math.max(0, basePayout + adj);
  const pnl = payout - p.margin;

  s.positions.splice(i, 1);
  s.cash += payout;
  s.stats.realized += pnl;

  for (const item of items) {
    if (item.boonId) addBoonEarned(s, item.boonId, item.amt);
  }
  if (!free && boon(s, 'insiderkickback') > 0) {
    const savedCloseFee = p.qty * price * baseFeeRate(s, p.side);
    if (savedCloseFee > 0) addBoonEarned(s, 'insiderkickback', savedCloseFee);
  }

  let penaltyDebt = 0;
  let wipedCash = 0;
  if (reason === 'liquidated') {
    if (boon(s, 'bloodpact') > 0 && !s.won) {
      penaltyDebt = p.margin * 0.2 * boon(s, 'bloodpact');
      if (penaltyDebt > 0) {
        s.debt += penaltyDebt;
        addBoonEarned(s, 'bloodpact', -penaltyDebt);
      }
    }
    if (boon(s, 'doubleornothing') > 0 && s.cash > 0) {
      wipedCash = s.cash * 0.25;
      s.cash = Math.max(0, s.cash - wipedCash);
      addBoonEarned(s, 'doubleornothing', -wipedCash);
    }
  } else if (reason === 'rescued') {
    addBoonEarned(s, 'secondwind', payout);
  } else if (reason === 'rugsurf') {
    addBoonEarned(s, 'rugsurfer', payout);
  }

  // Loss Harvester boon: losing trades shave debt and grant bonus XP.
  if (pnl < 0 && boon(s, 'taxwriteoff') > 0) {
    const stacks = boon(s, 'taxwriteoff');
    const loss = -pnl;
    const cut = Math.min(Math.max(0, s.debt - 1), loss * 0.05 * stacks);
    if (cut > 0) {
      s.debt -= cut;
      addBoonEarned(s, 'taxwriteoff', cut);
    }
    gainXP(s, Math.min(20, Math.max(2, Math.round((loss / act(s).debt) * 90 * stacks))));
  }

  const xpMul = p.lev >= 2 ? levXpMul(s) : 1;
  if (reason === 'liquidated') {
    s.stats.liquidations++;
    s.stats.losses++;
    gainXP(s, 10 * xpMul); // pain is a great teacher
    const extra = [
      penaltyDebt > 0 ? `+${fmtMoney(penaltyDebt)} pact debt` : '',
      wipedCash > 0 ? `-${fmtMoney(wipedCash)} cash wiped` : '',
    ].filter(Boolean).join(', ');
    toast(`💥 LIQUIDATED: ${p.sym} ${p.lev}x ${p.side}. ${fmtMoney(-p.margin)}${extra ? ` (${extra})` : ''}`, 'bad');
    bus.emit('shake');
  } else if (reason === 'rescued') {
    s.stats.liquidations++;
    s.stats.losses++;
    gainXP(s, 10 * xpMul);
    toast(`🩹 Second Wind! ${p.sym} would have liquidated. You kept ${fmtMoney(payout)}.`, 'warn');
  } else if (reason === 'rugsurf') {
    s.stats.losses++;
    gainXP(s, 12 * xpMul);
    toast(`🏄 Rug Surfer! Bailed out of ${p.sym} rug pull with ${fmtMoney(payout)}.`, 'warn');
  } else if (pnl >= 0) {
    s.stats.wins++;
    s.stats.biggestWin = Math.max(s.stats.biggestWin, pnl);
    gainXP(s, profitXP(s, pnl) * xpMul);
    if (items.length === 0) {
      toast(`${BAIL_LABEL[reason] || ''}Closed ${p.sym}: ${fmtMoney(pnl, { sign: true })}`, 'good');
    }
    if (pnl > p.margin) bus.emit('bigWin');
  } else {
    s.stats.losses++;
    gainXP(s, 1 * xpMul);
    toast(`${BAIL_LABEL[reason] || ''}Closed ${p.sym}: ${fmtMoney(pnl)}`, 'bad');
  }

  const summary = {
    id: p.id, sym: p.sym, side: p.side, lev: p.lev,
    margin: p.margin, entry: p.entry, exit: price, reason,
    basePayout, basePnl, items, finalPnl: pnl, payout,
    penaltyDebt, wipedCash,
  };
  bus.emit('tradeClosed', summary);
  return summary;
}

export function closeAll(s) {
  let blocked = 0;
  for (const p of [...s.positions]) {
    const res = closePosition(s, p.id);
    if (res?.blocked) blocked++;
  }
  return blocked;
}

export function checkLiquidations(s) {
  const floor = bailFloor(s);
  for (const p of [...s.positions]) {
    if (p.rugged && p.side === 'long' && boon(s, 'rugsurfer')) { closePosition(s, p.id, 'rugsurf'); continue; }
    const v = posValue(p, asset(s, p.sym).price);
    p.peak = Math.max(p.peak || 0, v);
    if (boon(s, 'trailing') && p.peak >= p.margin * TRAIL_ARM && v <= p.peak * TRAIL_GIVEBACK) closePosition(s, p.id, 'trail');
    else if (floor > 0 && v <= p.margin * floor) closePosition(s, p.id, 'seatbelt');
    else if (v <= p.margin * Math.min(0, floor)) {
      if (boon(s, 'secondwind') > 0) { s.boons.secondwind--; closePosition(s, p.id, 'rescued'); }
      else closePosition(s, p.id, 'liquidated');
    }
  }
}
