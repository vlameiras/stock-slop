import { FEE_STEPS, LEVERAGE_STEPS } from './data.js';
import { asset, posValue, skill } from './state.js';
import { gainXP, profitXP } from './progression.js';
import { bus, toast, fmtMoney } from './util.js';

const SEATBELT_FLOOR = 0.4; // seatbelt closes the position when 40% of margin is left

export const feeRate = s => FEE_STEPS[skill(s, 'fees')];
export const leverageOptions = s => LEVERAGE_STEPS.slice(0, skill(s, 'leverage') + 1);

// Largest margin you can post given cash, leverage and the opening fee.
export const maxMargin = (s, lev) => Math.max(0, s.cash / (1 + lev * feeRate(s)));

export function liquidationPrice(s, p) {
  const lossAllowed = skill(s, 'seatbelt') ? 1 - SEATBELT_FLOOR : 1;
  const move = (p.margin * lossAllowed) / p.qty;
  return p.side === 'long' ? p.entry - move : p.entry + move;
}

export function openPosition(s, sym, side, margin, lev) {
  const a = asset(s, sym);
  if (!a) return 'Unknown asset';
  if (side === 'short' && !skill(s, 'short')) return 'Short selling is locked';
  if (!leverageOptions(s).includes(lev)) return 'Leverage locked';
  if (!(margin > 0)) return 'Enter an amount';
  const fee = margin * lev * feeRate(s);
  if (margin + fee > s.cash + 1e-6) return 'Not enough cash';
  s.cash = Math.max(0, s.cash - margin - fee);
  s.positions.push({
    id: s.nextPosId++, sym, side, lev, margin,
    entry: a.price, qty: (margin * lev) / a.price, openedAt: s.t,
  });
  s.stats.trades++;
  gainXP(s, 3);
  return null;
}

export function closePosition(s, id, reason = 'manual') {
  const i = s.positions.findIndex(p => p.id === id);
  if (i < 0) return;
  const p = s.positions[i];
  const price = asset(s, p.sym).price;
  const value = Math.max(0, posValue(p, price));
  const fee = reason === 'liquidated' ? 0 : p.qty * price * feeRate(s);
  const payout = reason === 'liquidated' ? 0 : Math.max(0, value - fee);
  const pnl = payout - p.margin;
  s.positions.splice(i, 1);
  s.cash += payout;
  s.stats.realized += pnl;

  if (reason === 'liquidated') {
    s.stats.liquidations++;
    s.stats.losses++;
    gainXP(s, 10); // pain is a great teacher
    toast(`💥 LIQUIDATED: ${p.sym} ${p.lev}x ${p.side}. ${fmtMoney(-p.margin)}`, 'bad');
    bus.emit('shake');
  } else if (pnl >= 0) {
    s.stats.wins++;
    s.stats.biggestWin = Math.max(s.stats.biggestWin, pnl);
    gainXP(s, profitXP(s, pnl));
    toast(`${reason === 'seatbelt' ? '🪢 ' : ''}Closed ${p.sym}: ${fmtMoney(pnl, { sign: true })}`, 'good');
    if (pnl > p.margin) bus.emit('bigWin');
  } else {
    s.stats.losses++;
    gainXP(s, 1);
    toast(`${reason === 'seatbelt' ? '🪢 Seatbelt saved you. ' : ''}Closed ${p.sym}: ${fmtMoney(pnl)}`, 'bad');
  }
}

export function closeAll(s) {
  [...s.positions].forEach(p => closePosition(s, p.id));
}

export function checkLiquidations(s) {
  const belt = skill(s, 'seatbelt');
  for (const p of [...s.positions]) {
    const v = posValue(p, asset(s, p.sym).price);
    if (belt && v <= p.margin * SEATBELT_FLOOR) closePosition(s, p.id, 'seatbelt');
    else if (v <= 0) closePosition(s, p.id, 'liquidated');
  }
}
