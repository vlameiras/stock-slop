import { FEE_STEPS, LEVERAGE_STEPS } from './data.js';
import { asset, posValue, skill } from './state.js';
import { gainXP, profitXP } from './progression.js';
import { boon, bossFx, feeMul, modifier } from './fx.js';
import { bus, toast, fmtMoney } from './util.js';

const SEATBELT_FLOOR = 0.4; // seatbelt closes the position when 40% of margin is left
const TRAIL_ARM = 1.5;      // the Trailing Stop boon arms once a position is worth 150% of its margin...
const TRAIL_GIVEBACK = 0.75; // ...and closes it if the value falls to 75% of its peak

export const feeRate = s => FEE_STEPS[skill(s, 'fees')] * feeMul(s);
export const leverageOptions = s => {
  const tiers = Math.min(LEVERAGE_STEPS.length, skill(s, 'leverage') + boon(s, 'marginmate') + 1);
  const cap = bossFx(s).levCap ?? Infinity;
  const opts = LEVERAGE_STEPS.slice(0, tiers).filter(l => l <= cap);
  return opts.length ? opts : [1];
};
export const canShort = s => !!(skill(s, 'short') || boon(s, 'bearpass'));
export const shortBanned = s => !!bossFx(s).shortBan;

// The fraction of margin at which a position bails out (0 = only liquidation at zero).
export const bailFloor = s => (skill(s, 'seatbelt') ? SEATBELT_FLOOR : 0);
export const lossAllowed = s => 1 - bailFloor(s);

// The opening fee, after the Comp Account boon (first trade of each day is free).
export function openFee(s, margin, lev) {
  const fee = margin * lev * feeRate(s);
  return fee > 0 && boon(s, 'freeday') && !s.daily.freeUsed ? 0 : fee;
}

// Largest margin you can post given cash, leverage and the opening fee.
export const maxMargin = (s, lev) => Math.max(0, s.cash / (1 + lev * feeRate(s)));

export function liquidationPrice(s, p) {
  const move = (p.margin * lossAllowed(s)) / p.qty;
  return p.side === 'long' ? p.entry - move : p.entry + move;
}

export function openPosition(s, sym, side, margin, lev) {
  const a = asset(s, sym);
  if (!a) return 'Unknown asset';
  if (side === 'short' && shortBanned(s)) return 'Short selling is banned this week';
  if (side === 'short' && !canShort(s)) return 'Short selling is locked';
  if (!leverageOptions(s).includes(lev)) return 'Leverage locked';
  if (!(margin > 0)) return 'Enter an amount';
  const fee = openFee(s, margin, lev);
  if (margin + fee > s.cash + 1e-6) return 'Not enough cash';
  if (fee === 0 && margin * lev * feeRate(s) > 0) s.daily.freeUsed = true;
  s.cash = Math.max(0, s.cash - margin - fee);
  s.positions.push({
    id: s.nextPosId++, sym, side, lev, margin,
    entry: a.price, qty: (margin * lev) / a.price, openedAt: s.t,
  });
  s.stats.trades++;
  gainXP(s, 3);
  return null;
}

const BAIL_LABEL = { seatbelt: '🪢 Seatbelt saved you. ', trail: '🛑 Trailing stop locked it in. ' };

// reason: manual | liquidated | seatbelt | trail | rescued (Second Wind)
export function closePosition(s, id, reason = 'manual') {
  const i = s.positions.findIndex(p => p.id === id);
  if (i < 0) return;
  const p = s.positions[i];
  const price = asset(s, p.sym).price;
  const value = Math.max(0, posValue(p, price));
  const free = reason === 'liquidated' || reason === 'rescued';
  const fee = free ? 0 : p.qty * price * feeRate(s);
  let payout = reason === 'liquidated' ? 0 : reason === 'rescued' ? p.margin * 0.5 : Math.max(0, value - fee);
  let pnl = payout - p.margin;
  if (pnl > 0 && reason !== 'rescued') {
    // carried interest pays extra, tax season takes some back
    const adj = pnl * (0.1 * boon(s, 'carry') - (modifier(s).profitTax || 0));
    payout += adj;
    pnl += adj;
  }
  s.positions.splice(i, 1);
  s.cash += payout;
  s.stats.realized += pnl;

  if (reason === 'liquidated') {
    s.stats.liquidations++;
    s.stats.losses++;
    gainXP(s, 10); // pain is a great teacher
    toast(`💥 LIQUIDATED: ${p.sym} ${p.lev}x ${p.side}. ${fmtMoney(-p.margin)}`, 'bad');
    bus.emit('shake');
  } else if (reason === 'rescued') {
    s.stats.liquidations++;
    s.stats.losses++;
    gainXP(s, 10);
    toast(`🩹 Second Wind! ${p.sym} would have liquidated. You kept ${fmtMoney(payout)}.`, 'warn');
  } else if (pnl >= 0) {
    s.stats.wins++;
    s.stats.biggestWin = Math.max(s.stats.biggestWin, pnl);
    gainXP(s, profitXP(s, pnl));
    toast(`${BAIL_LABEL[reason] || ''}Closed ${p.sym}: ${fmtMoney(pnl, { sign: true })}`, 'good');
    if (pnl > p.margin) bus.emit('bigWin');
  } else {
    s.stats.losses++;
    gainXP(s, 1);
    toast(`${BAIL_LABEL[reason] || ''}Closed ${p.sym}: ${fmtMoney(pnl)}`, 'bad');
  }
}

export function closeAll(s) {
  [...s.positions].forEach(p => closePosition(s, p.id));
}

export function checkLiquidations(s) {
  const floor = bailFloor(s);
  for (const p of [...s.positions]) {
    const v = posValue(p, asset(s, p.sym).price);
    p.peak = Math.max(p.peak || 0, v);
    if (boon(s, 'trailing') && p.peak >= p.margin * TRAIL_ARM && v <= p.peak * TRAIL_GIVEBACK) closePosition(s, p.id, 'trail');
    else if (floor && v <= p.margin * floor) closePosition(s, p.id, 'seatbelt');
    else if (v <= 0) {
      if (boon(s, 'secondwind') > 0) { s.boons.secondwind--; closePosition(s, p.id, 'rescued'); }
      else closePosition(s, p.id, 'liquidated');
    }
  }
}
