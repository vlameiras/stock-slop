import { FEE_STEPS, LEVERAGE_STEPS } from './data.js';
import { act, asset, posValue, skill } from './state.js';
import { gainXP, grantMilestone, profitXP } from './progression.js';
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
export const effectiveOpenFeeRate = s => (boon(s, 'freeday') && !s.daily?.freeUsed ? 0 : feeRate(s));

export function openFee(s, margin, lev) {
  return margin * lev * effectiveOpenFeeRate(s);
}

// Largest margin you can post given cash, leverage and the opening fee.
export const maxMargin = (s, lev) => Math.max(0, s.cash / (1 + lev * effectiveOpenFeeRate(s)));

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
  const eps = Math.max(1e-6, s.cash * 1e-12);
  if (margin + fee > s.cash + eps) return 'Not enough cash';
  if (fee === 0 && margin * lev * feeRate(s) > 0) (s.daily ||= {}).freeUsed = true;
  s.cash = Math.max(0, s.cash - margin - fee);
  s.positions.push({
    id: s.nextPosId++, sym, side, lev, margin,
    entry: a.price, qty: (margin * lev) / a.price, openedAt: s.t,
  });
  s.stats.trades++;
  gainXP(s, 3);
  if (side === 'short') grantMilestone(s, 'firstShort', 15, 'First short position');
  return null;
}

const BAIL_LABEL = { seatbelt: '🪢 Seatbelt saved you. ', trail: '🛑 Trailing stop locked it in. ' };

// reason: manual | liquidated | seatbelt | trail | rescued (Second Wind) | rugsurf (Rug Surfer)
export function closePosition(s, id, reason = 'manual') {
  const i = s.positions.findIndex(p => p.id === id);
  if (i < 0) return;
  const p = s.positions[i];
  const price = asset(s, p.sym).price;
  const value = Math.max(0, posValue(p, price));
  const free = reason === 'liquidated' || reason === 'rescued' || reason === 'rugsurf';
  const fee = free ? 0 : p.qty * price * feeRate(s);
  let payout = reason === 'liquidated' ? 0 : (reason === 'rescued' || reason === 'rugsurf') ? p.margin * 0.5 : Math.max(0, value - fee);
  let pnl = payout - p.margin;
  if (pnl > 0 && reason !== 'rescued' && reason !== 'rugsurf') {
    let mult = 0.08 * boon(s, 'carry') - (modifier(s).profitTax || 0);
    if (boon(s, 'vulture') && (p.side === 'short' || s.mood?.name === 'panic')) mult += 0.2 * boon(s, 'vulture');
    if (boon(s, 'rugsurfer') && p.side === 'short' && p.rugged) mult += 0.5;
    if (boon(s, 'bloodmoney') && s.strikes > 0) mult += 0.15 * s.strikes * boon(s, 'bloodmoney');
    if (s.casinoBoost > 0) { mult += s.casinoBoost; s.casinoBoost = 0; }
    const adj = pnl * mult;
    payout += adj;
    pnl += adj;
  }
  const whaleCap = 0.30 * act(s).debt;
  const exposure = p.margin * p.lev;
  if (pnl > 0 && reason !== 'rescued' && reason !== 'rugsurf' && exposure > whaleCap) {
    const ratio = exposure / whaleCap;
    const damp = (1 + Math.log(ratio)) / ratio;
    const trimmed = pnl * (1 - damp);
    payout -= trimmed;
    pnl -= trimmed;
  }
  s.positions.splice(i, 1);
  s.cash += payout;
  s.stats.realized += pnl;

  // Loss Harvester boon: losing trades shave debt and grant bonus XP.
  if (pnl < 0 && boon(s, 'taxwriteoff') > 0) {
    const stacks = boon(s, 'taxwriteoff');
    const loss = -pnl;
    const cut = Math.min(Math.max(0, s.debt - 1), loss * 0.05 * stacks);
    if (cut > 0) s.debt -= cut;
    gainXP(s, Math.min(20, Math.max(2, Math.round((loss / act(s).debt) * 90 * stacks))));
  }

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
  } else if (reason === 'rugsurf') {
    s.stats.losses++;
    gainXP(s, 12);
    toast(`🏄 Rug Surfer! Bailed out of ${p.sym} rug pull with ${fmtMoney(payout)}.`, 'warn');
  } else if (pnl >= 0) {
    s.stats.wins++;
    s.stats.biggestWin = Math.max(s.stats.biggestWin, pnl);
    gainXP(s, profitXP(s, pnl));
    grantMilestone(s, 'firstWin', 15, 'First winning trade');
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
    if (p.rugged && p.side === 'long' && boon(s, 'rugsurfer')) { closePosition(s, p.id, 'rugsurf'); continue; }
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
