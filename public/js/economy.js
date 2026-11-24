// Debt, deadlines, acts, desperate measures, casino.
import { ACTS, PAWNABLES, VOICES } from './data.js';
import { act, addAssetsForAct, day, dueRemaining, netWorth, scale, skill } from './state.js';
import { gainXP } from './progression.js';
import { shill as doShill, pushNews } from './market.js';
import { boon, dueMul, interestMul, weekDays } from './fx.js';
import { endBoss, maybeStartBoss } from './boss.js';
import { queueBoon } from './boons.js';
import { bus, toast, fmtMoney, pchance, ppick } from './util.js';

const SIDE_HUSTLE = [0, 60, 180, 450]; // per day at act-1 scale

export const interestRate = s => act(s).rate * (1 - 0.2 * skill(s, 'charm')) * interestMul(s);

// A creditor speaks. The UI shows it as a message bubble.
export function say(s, key, vars = {}) {
  const a = act(s);
  let text = ppick(VOICES[s.actIdx][key]);
  for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, v);
  bus.emit('creditorSays', { face: a.face, name: a.creditor, text, key });
  return text;
}
export const idleLine = s => ppick(VOICES[s.actIdx].idle);

// Called when a new in-game day begins.
export function onNewDay(s) {
  for (const a of s.assets) a.dayOpen = a.price;
  s.debt *= 1 + interestRate(s);
  s.daily = { payday: 0, shill: 0 };

  const hustle = (SIDE_HUSTLE[skill(s, 'sidehustle')] + 10 * boon(s, 'gig')) * scale(s);
  if (hustle) {
    s.cash += hustle;
    toast(`🛵 Side hustle paid ${fmtMoney(hustle)}`, 'good');
  }

  const d = day(s);
  if (d >= s.deadlineDay) resolveDeadline(s);
  else if (s.deadlineDay - d === 1 && dueRemaining(s) > 0) {
    toast(`⚠️ ${act(s).creditor} wants ${fmtMoney(dueRemaining(s))} by TOMORROW`, 'warn');
    say(s, 'warn', { due: fmtMoney(dueRemaining(s)) });
  }
}

function startWeek(s) {
  s.weekInAct++;
  s.deadlineDay = day(s) + weekDays(s);
  s.paidThisWeek = 0;
  s.weeklyDue = Math.round(s.debt * act(s).due * dueMul(s));
  s.extensionUsed = false;
  maybeStartBoss(s);
}

function resolveDeadline(s) {
  const owed = dueRemaining(s);
  const bossWeek = !!s.boss;
  let paid = true;
  if (owed <= 0) {
    gainXP(s, 50);
    toast(`${act(s).face} ${act(s).creditor} nods approvingly. +50 XP`, 'good');
    say(s, 'paid');
  } else if (s.cash >= owed) {
    s.cash -= owed;
    s.debt -= owed;
    gainXP(s, 30);
    toast(`${act(s).face} ${act(s).creditor} collected ${fmtMoney(owed)} from your wallet.`, 'warn');
    say(s, 'collected', { due: fmtMoney(owed) });
  } else {
    paid = false;
    // can't pay: they take everything, add a penalty, and you get a strike
    const taken = s.cash;
    s.debt -= taken;
    s.cash = 0;
    const penalty = (owed - taken) * 0.25;
    s.debt += penalty;
    s.strikes++;
    bus.emit('shake');
    bus.emit('strike', { taken, penalty, threat: act(s).threat, line: say(s, 'strike') });
    if (s.strikes >= s.maxStrikes) return gameOver(s, `${act(s).creditor}'s patience has run out. So have your fingers.`);
  }
  endBoss(s, paid);
  if (s.debt <= 0.01 && !s.won) return clearAct(s);
  if (paid) queueBoon(s, bossWeek ? 'boss' : 'week');
  startWeek(s);
}

export function payDebt(s, amount) {
  amount = Math.min(amount, s.cash, s.debt);
  if (!(amount > 0)) return;
  s.cash -= amount;
  s.debt -= amount;
  s.paidThisWeek += amount;
  if (s.debt <= 0.01) clearAct(s);
}

function clearAct(s) {
  if (s.won) return;
  if (s.boss) endBoss(s, true);
  s.debt = 0;
  updatePeak(s); // the brief moment you are debt-free counts
  s.stats.actsCleared++;
  gainXP(s, 250 * (s.actIdx + 1));
  if (s.actIdx >= ACTS.length - 1) {
    s.won = true;
    bus.emit('victory');
    return;
  }
  const prev = act(s);
  s.actIdx++;
  const next = act(s);
  s.debt = next.debt;
  s.cash += next.loan;
  s.pawned = {}; // a new city, new things to pawn (don't think about it)
  s.weekInAct = 0; // startWeek counts the new act's first week
  addAssetsForAct(s);
  queueBoon(s, 'act');
  startWeek(s);
  pushNews(s, `${prev.creditor} has been paid in full. ${next.creditor} enters the chat.`, 'good');
  bus.emit('actCleared', { prev, next });
}

export function gameOver(s, reason) {
  s.over = true;
  s.overReason = reason;
  bus.emit('gameOver', reason);
}

// ---------- desperate measures ----------
export const paydayAmount = s => 500 * scale(s);
export function paydayLoan(s) {
  if (s.daily.payday >= 1) return;
  const amt = paydayAmount(s);
  s.daily.payday++;
  s.cash += amt;
  s.debt += amt * 1.6;
  toast(`💸 Payday loan: +${fmtMoney(amt)} cash, +${fmtMoney(amt * 1.6)} debt`, 'warn');
}

export function pawn(s, id) {
  if (s.pawned[id]) return;
  const item = PAWNABLES.find(p => p.id === id);
  s.pawned[id] = true;
  if (item.value > 0) {
    const amt = item.value * 1000 * scale(s);
    s.cash += amt;
    toast(`${item.icon} Pawned ${item.name} for ${fmtMoney(amt)}`, 'warn');
  } else {
    gainXP(s, 80);
    toast(`${item.icon} You sold your dignity. Nobody paid, but you feel lighter. +80 XP`, 'warn');
  }
}

export function extendDeadline(s) {
  if (!skill(s, 'extension') || s.extensionUsed) return;
  s.extensionUsed = true;
  s.deadlineDay += 2;
  toast(`🗓️ "${ppick(['My cousin is wiring it', 'The check is in the mail', 'I get paid Friday, I swear'])}". Deadline +2 days.`, 'info');
}

export const shillCap = s => skill(s, 'shill') + boon(s, 'botfarm');
export const shillsLeft = s => shillCap(s) - s.daily.shill;
export function shill(s, sym) {
  if (shillsLeft(s) <= 0) return;
  s.daily.shill++;
  const ok = doShill(s, sym);
  toast(ok ? `📣 Shill campaign for $${sym} is working!` : `📣 Shill campaign for $${sym} BACKFIRED`, ok ? 'good' : 'bad');
}

// ---------- casino ----------
export const REELS = ['🍒', '🍋', '💎', '🚀', '💩', '7️⃣'];
const TRIPLE_PAY = { '7️⃣': 40, '🚀': 15, '💎': 8, '🍒': 5, '🍋': 4, '💩': 0 };

export const PAIR_PAY = s => 1.5 + 0.03 * skill(s, 'luck'); // luck trims the house edge; RTP stays under 100%

// Returns { reels, payout } and applies it to cash.
export function spinSlots(s, stake) {
  if (!(stake > 0) || stake > s.cash) return null;
  s.cash -= stake;
  const reels = [ppick(REELS), ppick(REELS), ppick(REELS)];
  let mult = 0;
  if (reels[0] === reels[1] && reels[1] === reels[2]) mult = TRIPLE_PAY[reels[0]];
  else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) mult = PAIR_PAY(s);
  const payout = stake * mult;
  s.cash += payout;
  s.stats.casinoNet += payout - stake;
  if (payout > stake) gainXP(s, 5);
  return { reels, payout, mult };
}

export function coinFlip(s, stake, call) {
  if (!(stake > 0) || stake > s.cash) return null;
  const p = 0.47 + 0.01 * skill(s, 'luck'); // tops out at a fair 50%
  const win = pchance(p);
  const result = win ? call : call === 'heads' ? 'tails' : 'heads';
  const delta = win ? stake : -stake;
  s.cash += delta;
  s.stats.casinoNet += delta;
  if (win) gainXP(s, 3);
  return { win, result };
}

export function updatePeak(s) {
  s.stats.peakNetWorth = Math.max(s.stats.peakNetWorth, netWorth(s));
}
