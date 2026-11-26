import { FEE_STEPS, LEVERAGE_STEPS } from './data.js';
import { act, asset, posValue, skill } from './state.js';
import { gainXP, grantMilestone, profitXP } from './progression.js';
import { addBoonEarned, baseFeeMul, boon, bossFx, consumeWinBoost, feeMul, levXpMul, longProfitTax, modifier, shortFeeMul, tempLevTiers, tempLiqDebtPct } from './fx.js';
import { ASSET_TYPES, isWhisperVisible } from './market.js';
import { bus, toast, fmtMoney } from './util.js';

const SEATBELT_FLOOR = 0.4; // seatbelt closes the position when 40% of margin is left
const TRAIL_ARM = 1.5;      // the Trailing Stop boon arms once a position is worth 150% of its margin...
const TRAIL_GIVEBACK = 0.75; // ...and closes it if the value falls to 75% of its peak
export const DIAMOND_LOCK_TICKS = 15;
export const DIAMOND_HOLD_TICKS = 25;

export const baseFeeRate = (s, side = 'long') => FEE_STEPS[skill(s, 'fees')] * baseFeeMul(s) * (side === 'short' ? shortFeeMul(s) : 1);
export const feeRate = (s, side = 'long') => FEE_STEPS[skill(s, 'fees')] * feeMul(s) * (side === 'short' ? shortFeeMul(s) : 1);
export const leverageOptions = s => {
  const tiers = Math.min(LEVERAGE_STEPS.length, skill(s, 'leverage') + boon(s, 'marginmate') + 2 * boon(s, 'bloodpact') + tempLevTiers(s) + 1);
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

export function tpSlPrices(entry, side, lev, tpPct = 0, slPct = 0) {
  const dir = side === 'long' ? 1 : -1;
  let tpPrice;
  if (Number.isFinite(tpPct) && tpPct > 0 && Number.isFinite(lev) && lev > 0 && Number.isFinite(entry) && entry > 0) {
    const raw = entry + (dir * entry * tpPct) / lev;
    if (Number.isFinite(raw) && raw > 0) tpPrice = raw;
  }
  let slPrice;
  if (Number.isFinite(slPct) && slPct > 0 && Number.isFinite(lev) && lev > 0 && Number.isFinite(entry) && entry > 0) {
    const raw = entry - (dir * entry * slPct) / lev;
    if (Number.isFinite(raw) && raw > 0) slPrice = raw;
  }
  return { tpPrice, slPrice };
}

export function trailingStopPrice(s, p) {
  if (!boon(s, 'trailing') || !(p.peak >= p.margin * TRAIL_ARM) || !(p.qty > 0)) return null;
  const dir = p.side === 'long' ? 1 : -1;
  const price = p.entry + (dir * (p.peak * TRAIL_GIVEBACK - p.margin)) / p.qty;
  return Number.isFinite(price) && price > 0 ? price : null;
}

export function openPosition(s, sym, side, margin, lev, opts = {}) {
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
    if (boon(s, 'freeday') > 0) {
      addBoonEarned(s, 'freeday', normalFee);
      bus.emit('boonProc', { id: 'freeday', label: 'Comp Account', amount: normalFee });
    }
  }
  const allIn = s.cash > 0 && (margin + fee >= s.cash * 0.75 - eps);
  s.cash = Math.max(0, s.cash - margin - fee);
  const { tpPct, slPct, tpPrice, slPrice } = opts || {};
  const { tpPrice: calcTp, slPrice: calcSl } = tpSlPrices(a.price, side, lev, tpPct, slPct);
  const finalTp = Number.isFinite(tpPrice) && tpPrice > 0 ? tpPrice : calcTp;
  const finalSl = Number.isFinite(slPrice) && slPrice > 0 ? slPrice : calcSl;
  const rumor = (s.events || [])
    .filter(e => e.sym === sym && e.src && e.src !== 'boss' && ASSET_TYPES.includes(e.type) && isWhisperVisible(s, e))
    .sort((x, y) => x.fireAt - y.fireAt)[0];
  const pos = {
    id: s.nextPosId++, sym, side, lev, margin,
    entry: a.price, qty: (margin * lev) / a.price, openedAt: s.t,
    ...(allIn ? { allIn: true } : {}),
    ...(rumor ? { sourceRead: { eventId: rumor.id, src: rumor.src, type: rumor.type } } : {}),
  };
  if (finalTp !== undefined) pos.tpPrice = finalTp;
  if (finalSl !== undefined) pos.slPrice = finalSl;
  s.positions.push(pos);
  s.stats.trades++;
  gainXP(s, 3 * (lev >= 2 ? levXpMul(s) : 1));
  if (side === 'short') grantMilestone(s, 'firstShort', 15, 'First short position');
  return null;
}

const BAIL_LABEL = { seatbelt: '🪢 Seatbelt saved you. ', trail: '🛑 Trailing stop locked it in. ' };

function settleSlice(s, p, sliceMargin, sliceQty, price, reason) {
  const dir = p.side === 'long' ? 1 : -1;
  const value = Math.max(0, sliceMargin + dir * sliceQty * (price - p.entry));
  const free = reason === 'liquidated' || reason === 'rescued' || reason === 'rugsurf';
  const fee = free ? 0 : sliceQty * price * feeRate(s, p.side);
  let basePayout = reason === 'liquidated' ? 0 : (reason === 'rescued' || reason === 'rugsurf') ? sliceMargin * 0.5 : Math.max(0, value - fee);
  let basePnl = basePayout - sliceMargin;

  const whaleCap = 0.30 * act(s).debt;
  const exposure = sliceMargin * p.lev;
  if (basePnl > 1e-9 && reason !== 'rescued' && reason !== 'rugsurf' && exposure > whaleCap) {
    const ratio = exposure / whaleCap;
    const damp = (1 + Math.log(ratio)) / ratio;
    const trimmed = basePnl * (1 - damp);
    basePayout -= trimmed;
    basePnl -= trimmed;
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
    const encBoost = consumeWinBoost(s);
    if (encBoost > 0) {
      pushItem('encWinBoost', null, '⚡', 'Encounter Boost', encBoost);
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
  const pnl = payout - sliceMargin;

  s.cash += payout;
  s.stats.realized += pnl;

  for (const item of items) {
    if (item.boonId) {
      addBoonEarned(s, item.boonId, item.amt);
      if (item.amt > 0) bus.emit('boonProc', { id: item.boonId, label: item.name, amount: item.amt });
    }
  }
  if (!free && boon(s, 'insiderkickback') > 0) {
    const savedCloseFee = sliceQty * price * baseFeeRate(s, p.side);
    if (savedCloseFee > 0) addBoonEarned(s, 'insiderkickback', savedCloseFee);
  }

  let penaltyDebt = 0;
  let wipedCash = 0;
  if (reason === 'liquidated') {
    if (boon(s, 'bloodpact') > 0 && !s.won) {
      penaltyDebt = sliceMargin * 0.2 * boon(s, 'bloodpact');
      if (penaltyDebt > 0) {
        s.debt += penaltyDebt;
        addBoonEarned(s, 'bloodpact', -penaltyDebt);
      }
    }
    const encLiqPct = tempLiqDebtPct(s);
    if (encLiqPct > 0 && !s.won) {
      const encDebt = sliceMargin * encLiqPct;
      if (encDebt > 0) {
        penaltyDebt += encDebt;
        s.debt += encDebt;
      }
    }
    if (boon(s, 'doubleornothing') > 0 && s.cash > 0) {
      wipedCash = s.cash * 0.25;
      s.cash = Math.max(0, s.cash - wipedCash);
      addBoonEarned(s, 'doubleornothing', -wipedCash);
    }
  } else if (reason === 'rescued') {
    addBoonEarned(s, 'secondwind', payout);
    bus.emit('boonProc', { id: 'secondwind', label: 'Second Wind', amount: payout });
  } else if (reason === 'rugsurf') {
    addBoonEarned(s, 'rugsurfer', payout);
    bus.emit('boonProc', { id: 'rugsurfer', label: 'Rug Surfer', amount: payout });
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
    bus.emit('boonProc', { id: 'taxwriteoff', label: 'Loss Harvester', amount: cut });
  }

  return { basePayout, basePnl, items, payout, pnl, penaltyDebt, wipedCash };
}

// reason: manual | liquidated | seatbelt | trail | tp | sl | rescued (Second Wind) | rugsurf (Rug Surfer)
export function closePosition(s, id, reason = 'manual') {
  const i = s.positions.findIndex(p => p.id === id);
  if (i < 0) return null;
  const p = s.positions[i];

  if (reason === 'manual' && boon(s, 'diamondhands') > 0) {
    const lockTicks = diamondLockTicks(s, p);
    if (lockTicks > 0) {
      toast(`💎 Diamond Hands: ${p.sym} is locked for ${lockTicks} more tick${lockTicks === 1 ? '' : 's'} while losing.`, 'warn');
      return { blocked: true, reason: 'diamondhands', ticksLeft: lockTicks, id: p.id, sym: p.sym };
    }
  }

  const price = asset(s, p.sym).price;
  s.positions.splice(i, 1);
  const { basePayout, basePnl, items, payout, pnl, penaltyDebt, wipedCash } = settleSlice(s, p, p.margin, p.qty, price, reason);

  const xpMul = p.lev >= 2 ? levXpMul(s) : 1;
  if (reason === 'liquidated') {
    s.stats.liquidations++;
    s.stats.losses++;
    s.stats.winStreak = 0;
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
    s.stats.winStreak = 0;
    gainXP(s, 10 * xpMul);
    toast(`🩹 Second Wind! ${p.sym} would have liquidated. You kept ${fmtMoney(payout)}.`, 'warn');
  } else if (reason === 'rugsurf') {
    s.stats.losses++;
    s.stats.winStreak = 0;
    gainXP(s, 12 * xpMul);
    toast(`🏄 Rug Surfer! Bailed out of ${p.sym} rug pull with ${fmtMoney(payout)}.`, 'warn');
  } else if (pnl >= 0) {
    s.stats.wins++;
    if (pnl > 0) {
      s.stats.winStreak = (s.stats.winStreak || 0) + 1;
      s.stats.bestStreak = Math.max(s.stats.bestStreak || 0, s.stats.winStreak);
    }
    s.stats.biggestWin = Math.max(s.stats.biggestWin, pnl);
    gainXP(s, profitXP(s, pnl) * xpMul);
    grantMilestone(s, 'firstWin', 15, 'First winning trade');
    if (reason === 'tp') {
      toast(`🎯 Take-profit hit on $${p.sym}: ${fmtMoney(pnl, { sign: true })}`, 'good');
    } else if (reason === 'sl') {
      toast(`🛑 Stop-loss triggered on $${p.sym}: ${fmtMoney(pnl, { sign: true })}`, 'good');
    } else if (items.length === 0) {
      toast(`${BAIL_LABEL[reason] || ''}Closed ${p.sym}: ${fmtMoney(pnl, { sign: true })}`, 'good');
    }
    if (pnl > p.margin) bus.emit('bigWin');
  } else {
    s.stats.losses++;
    s.stats.winStreak = 0;
    gainXP(s, 1 * xpMul);
    const msg = reason === 'tp'
      ? `🎯 Take-profit hit on $${p.sym}: ${fmtMoney(pnl, { sign: true })}`
      : reason === 'sl'
        ? `🛑 Stop-loss triggered on $${p.sym}: ${fmtMoney(pnl, { sign: true })}`
        : `${BAIL_LABEL[reason] || ''}Closed ${p.sym}: ${fmtMoney(pnl)}`;
    toast(msg, 'bad');
  }

  if (reason === 'trail') bus.emit('boonProc', { id: 'trailing', label: 'Trailing Stop', amount: pnl });

  const summary = {
    id: p.id, sym: p.sym, side: p.side, lev: p.lev,
    margin: p.margin, entry: p.entry, exit: price, reason,
    basePayout, basePnl, items, finalPnl: pnl, payout,
    penaltyDebt, wipedCash,
    winStreak: s.stats.winStreak || 0, bestStreak: s.stats.bestStreak || 0,
  };
  bus.emit('tradeClosed', summary);
  return summary;
}

export function partialClosePosition(s, id, fraction = 0.5) {
  if (!(Number.isFinite(fraction) && fraction > 0 && fraction <= 1)) return 'Invalid close fraction';
  const p = s.positions.find(x => x.id === id);
  if (!p) return 'Position not found';
  if (fraction >= 1 - 1e-12) {
    const res = closePosition(s, id, 'manual');
    return res?.blocked ? res : null;
  }
  const lockTicks = diamondLockTicks(s, p);
  if (lockTicks > 0) {
    toast(`💎 Diamond Hands: ${p.sym} is locked for ${lockTicks} more tick${lockTicks === 1 ? '' : 's'} while losing.`, 'warn');
    return { blocked: true, reason: 'diamondhands', ticksLeft: lockTicks, id: p.id, sym: p.sym };
  }
  const price = asset(s, p.sym).price;
  const sliceMargin = p.margin * fraction;
  const sliceQty = p.qty * fraction;
  p.margin -= sliceMargin;
  p.qty -= sliceQty;
  if (p.peak != null) p.peak *= 1 - fraction;
  const { basePayout, basePnl, items, payout, pnl } = settleSlice(s, p, sliceMargin, sliceQty, price, 'manual');
  const xpMul = p.lev >= 2 ? levXpMul(s) : 1;
  if (pnl >= 0) {
    s.stats.biggestWin = Math.max(s.stats.biggestWin, pnl);
    gainXP(s, profitXP(s, pnl) * xpMul);
    if (pnl > sliceMargin) bus.emit('bigWin');
  } else {
    gainXP(s, 1 * xpMul);
  }
  toast(`✂️ Closed ${Math.round(fraction * 100)}% of $${p.sym}: ${fmtMoney(pnl, { sign: true })}`, pnl >= 0 ? 'good' : 'bad');
  const summary = {
    id: p.id, sym: p.sym, side: p.side, lev: p.lev,
    margin: sliceMargin, entry: p.entry, exit: price, reason: 'partial',
    basePayout, basePnl, items, finalPnl: pnl, payout,
    penaltyDebt: 0, wipedCash: 0,
    winStreak: s.stats.winStreak || 0, bestStreak: s.stats.bestStreak || 0,
  };
  bus.emit('tradeClosed', summary);
  return null;
}

export function flipPosition(s, id) {
  const p = s.positions.find(x => x.id === id);
  if (!p) return 'Position not found';
  const newSide = p.side === 'long' ? 'short' : 'long';
  if (newSide === 'short') {
    if (shortBanned(s)) return 'Short selling is banned this week';
    if (!canShort(s)) return 'Short selling is locked';
  }
  const price = asset(s, p.sym).price;
  const estProceeds = Math.max(0, Math.max(0, posValue(p, price)) - p.qty * price * feeRate(s, p.side));
  if (!(estProceeds > 0)) return 'Not enough proceeds to flip';

  const lockTicks = diamondLockTicks(s, p);
  if (lockTicks > 0) {
    toast(`💎 Diamond Hands: ${p.sym} is locked for ${lockTicks} more tick${lockTicks === 1 ? '' : 's'} while losing.`, 'warn');
    return { blocked: true, reason: 'diamondhands', ticksLeft: lockTicks, id: p.id, sym: p.sym };
  }

  const res = closePosition(s, p.id, 'manual');
  if (res?.blocked) return res;
  const payout = res?.payout || 0;
  const budget = Math.min(payout, s.cash);
  if (!(budget > 0)) return 'Not enough cash';

  const opts = leverageOptions(s);
  const newLev = opts.filter(l => l <= p.lev).pop() ?? opts[0];
  const newMargin = budget / (1 + newLev * effectiveOpenFeeRate(s, newSide));
  return openPosition(s, p.sym, newSide, newMargin, newLev);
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
    const price = asset(s, p.sym).price;
    const v = posValue(p, price);
    p.peak = Math.max(p.peak || 0, v);
    if (boon(s, 'trailing') && p.peak >= p.margin * TRAIL_ARM && v <= p.peak * TRAIL_GIVEBACK) {
      closePosition(s, p.id, 'trail');
    } else if (p.tpPrice > 0 && (p.side === 'long' ? price >= p.tpPrice : price <= p.tpPrice)) {
      closePosition(s, p.id, 'tp');
    } else if (p.slPrice > 0 && (p.side === 'long' ? price <= p.slPrice : price >= p.slPrice)) {
      closePosition(s, p.id, 'sl');
    } else if (floor > 0 && v <= p.margin * floor) {
      closePosition(s, p.id, 'seatbelt');
    } else if (v <= p.margin * Math.min(0, floor)) {
      if (boon(s, 'secondwind') > 0) { s.boons.secondwind--; closePosition(s, p.id, 'rescued'); }
      else closePosition(s, p.id, 'liquidated');
    }
  }
}
