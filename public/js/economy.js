// Debt, deadlines, acts, desperate measures, casino.
import { ACTS, BOSSES, PAWNABLES, SHAMELESS_LINES, VOICES } from './data.js';
import { act, addAssetsForAct, day, daysUntilDeadline, dueRemaining, netWorth, scale, skill } from './state.js';
import { gainXP, grantMilestone } from './progression.js';
import { shill as doShill, pushNews } from './market.js';
import {
  addBoonEarned, boon, coinFlipLuckMul, dueMul, highRollerWinMul, houseSpinMul,
  idleCashFee, interestMul, isShameless, paydayDebtMul, shillXpBonus, sideHustleMul, tempShillBonus, weekDays,
} from './fx.js';
import { BOSS_FINAL_STAND_FRAC, endBoss, maybeStartBoss, startBoss } from './boss.js';
import { queueBoon } from './boons.js';
import { pruneTempFx, queueEncounter, shouldTriggerEncounter } from './encounters.js';
import { bus, toast, fmtMoney, pchance, ppick } from './util.js';

const SIDE_HUSTLE = [0, 20, 50, 100]; // per day at act-1 scale

export const interestRate = s => act(s).rate * (1 - 0.12 * skill(s, 'charm')) * interestMul(s);
export const dailyInterestSaved = (s, amount) => Math.max(0, Math.min(amount || 0, s.debt)) * interestRate(s);

// A creditor speaks. The UI shows it as a message bubble.
export function say(s, key, vars = {}) {
  const a = act(s);
  let text = ppick(VOICES[s.actIdx][key]);
  for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, v);
  bus.emit('creditorSays', { face: a.face, name: a.creditor, text, key });
  return text;
}
export const idleLine = s => ppick(isShameless(s) && pchance(0.4) ? SHAMELESS_LINES : VOICES[s.actIdx].idle);

// Called when a new in-game day begins.
export function onNewDay(s) {
  pruneTempFx(s, { newDay: true });
  for (const a of s.assets) a.dayOpen = a.price;
  s.debt *= 1 + interestRate(s);
  s.daily = { payday: 0, shill: 0, houseSpin: 0, freeUsed: false, casinoXp: 0 };

  const cashFee = idleCashFee(s);
  if (cashFee > 0 && s.cash > 1 && !s.won) {
    const skim = s.cash * cashFee;
    s.cash -= skim;
    toast(`🏦 ${act(s).creditor} skimmed ${fmtMoney(skim)} in "account maintenance fees".`, 'warn');
  }

  if (boon(s, 'ponzi') > 0 && s.cash > 0 && !s.won) {
    const inflow = s.cash * 0.12 * boon(s, 'ponzi');
    s.cash += inflow;
    addBoonEarned(s, 'ponzi', inflow);
    toast(`🔺 Ponzi inflows paid ${fmtMoney(inflow)}`, 'good');
  }

  const hustleMul = sideHustleMul(s);
  const gigPay = 15 * boon(s, 'gig') * scale(s) * hustleMul;
  const hustle = SIDE_HUSTLE[skill(s, 'sidehustle')] * scale(s) * hustleMul + gigPay;
  if (hustle) {
    s.cash += hustle;
    if (gigPay > 0) addBoonEarned(s, 'gig', gigPay);
    toast(`🛵 Side hustle paid ${fmtMoney(hustle)}`, 'good');
  }

  const d = day(s);
  if (d >= s.deadlineDay) resolveDeadline(s);
  else {
    maybeStartBoss(s);
    if (s.deadlineDay - d === 1 && dueRemaining(s) > 0) {
      toast(`⚠️ ${act(s).creditor} wants ${fmtMoney(dueRemaining(s))} by TOMORROW`, 'warn');
      say(s, 'warn', { due: fmtMoney(dueRemaining(s)) });
    }
    if (shouldTriggerEncounter(s, d)) {
      s.encounteredThisWeek = true;
      queueEncounter(s);
    }
  }
}

function startWeek(s, opts = {}) {
  s.weekInAct++;
  s.weekStartDay = day(s);
  s.encounteredThisWeek = false;
  s.deadlineDay = day(s) + weekDays(s);
  s.paidThisWeek = 0;
  s.earlyPayClaimed = false;
  s.weeklyDue = Math.round(s.debt * act(s).due * dueMul(s));
  s.extensionUsed = false;
  maybeStartBoss(s, opts);
}

function resolveDeadline(s) {
  const owed = dueRemaining(s);
  const bossWeek = !!s.boss;
  const needsBoss = !bossWeek && !s.bossDone?.[s.actIdx] && !!BOSSES[s.actIdx] && !s.won;
  const climaxKeep = needsBoss ? Math.min(s.debt, Math.max(1, Math.round(act(s).debt * BOSS_FINAL_STAND_FRAC))) : 0;
  const climaxHold = needsBoss && s.debt - owed <= 0.01;
  const collect = climaxHold ? Math.max(0, s.debt - climaxKeep) : owed;
  let paid = true;
  if (climaxHold && collect <= 0) {
    gainXP(s, 35);
    toast(`⚔️ ${act(s).creditor}'s Final Stand! ${fmtMoney(s.debt)} held for Boss Week.`, 'warn');
    say(s, 'paid');
  } else if (owed <= 0) {
    gainXP(s, 35);
    toast(`${act(s).face} ${act(s).creditor} nods approvingly. +35 XP`, 'good');
    say(s, 'paid');
  } else if (s.cash >= collect) {
    s.cash -= collect;
    s.debt -= collect;
    gainXP(s, 20);
    grantMilestone(s, 'firstPayment', 20, 'First weekly payment');
    if (climaxHold) {
      toast(`⚔️ ${act(s).creditor}'s Final Stand! Collected ${fmtMoney(collect)} — ${fmtMoney(s.debt)} held for Boss Week.`, 'warn');
    } else {
      toast(`${act(s).face} ${act(s).creditor} collected ${fmtMoney(collect)} from your wallet.`, 'warn');
    }
    say(s, 'collected', { due: fmtMoney(collect) });
  } else {
    paid = false;
    // can't pay: they take everything, add a penalty, and you get a strike
    const taken = s.cash;
    s.debt -= taken;
    s.cash = 0;
    const penalty = (collect - taken) * 0.25;
    s.debt += penalty;
    s.strikes += boon(s, 'wiretap') > 0 ? 2 : 1;
    bus.emit('shake');
    bus.emit('strike', { taken, penalty, threat: act(s).threat, line: say(s, 'strike') });
    if (s.strikes >= s.maxStrikes) return gameOver(s, `${act(s).creditor}'s patience has run out. So have your fingers.`);
  }
  if (s.debt <= 0.01 && !s.won && !needsBoss) {
    if (!paid) endBoss(s, false);
    return clearAct(s);
  }
  endBoss(s, paid);
  if (paid) queueBoon(s, bossWeek ? 'boss' : 'week');
  startWeek(s, { fromPay: climaxHold && paid });
  if (climaxHold && !s.boss && !s.bossDone?.[s.actIdx] && BOSSES[s.actIdx]) {
    startBoss(s, BOSSES[s.actIdx], { fromPay: paid });
  }
}

export function finalStandFloor(s) {
  if (s.won || s.boss || s.bossDone?.[s.actIdx] || !BOSSES[s.actIdx]) return 0;
  return Math.min(s.debt, Math.max(1, Math.round(act(s).debt * BOSS_FINAL_STAND_FRAC), dueRemaining(s)));
}

export function payDebt(s, amount) {
  amount = Math.min(amount, s.cash, s.debt);
  if (!(amount > 0)) return;
  const prevDebt = s.debt;
  const floor = finalStandFloor(s);
  let triggeredFinalStand = false;
  if (floor > 0 && s.debt - amount <= 0.01) {
    amount = Math.max(0, s.debt - floor);
    triggeredFinalStand = true;
  }
  const paid = amount;
  if (paid > 0) {
    const wasDue = dueRemaining(s) > 0;
    s.cash -= paid;
    s.debt -= paid;
    s.paidThisWeek += paid;
    bus.emit('debtPaid', { amount: paid, pct: prevDebt > 0 ? paid / prevDebt : 0, remaining: s.debt, triggeredFinalStand });
    if (wasDue && dueRemaining(s) <= 0) {
      grantMilestone(s, 'firstPayment', 20, 'First weekly payment');
      if (!s.earlyPayClaimed && daysUntilDeadline(s) >= 2) {
        s.earlyPayClaimed = true;
        gainXP(s, 15);
        toast('⚡ Early payment bonus! +15 XP', 'good');
      }
    }
  }
  if (triggeredFinalStand) {
    if (!s.boss && !s.bossDone?.[s.actIdx] && BOSSES[s.actIdx]) {
      startBoss(s, BOSSES[s.actIdx], { fromPay: true });
    }
    toast(`⚠️ ${act(s).creditor} refuses full payoff yet — Final Showdown triggered!`, 'warn');
    return;
  }
  if (s.debt <= 0.01) {
    clearAct(s);
    return;
  }
  maybeStartBoss(s, { fromPay: true });
}

function clearAct(s) {
  if (s.won) return;
  const wasBoss = !!s.boss;
  const bossActIdx = wasBoss ? s.boss.act : null;
  const bossDefeated = wasBoss ? BOSSES[bossActIdx] : null;
  if (wasBoss) endBoss(s, true);
  s.debt = 0;
  updatePeak(s); // the brief moment you are debt-free counts
  s.stats.actsCleared++;
  gainXP(s, 180 * (s.actIdx + 1));
  if (s.actIdx >= ACTS.length - 1) {
    s.won = true;
    bus.emit('victory');
    return;
  }
  const prev = act(s);
  s.actIdx++;
  pruneTempFx(s, { newAct: true });
  s.encounterQueue = [];
  s.activeEncounter = null;
  const next = act(s);
  s.debt = next.debt;
  s.cash += next.loan;
  s.weekInAct = 0; // startWeek counts the new act's first week
  addAssetsForAct(s);
  if (wasBoss) queueBoon(s, 'boss');
  queueBoon(s, 'act');
  startWeek(s);
  pushNews(s, `${prev.creditor} has been paid in full. ${next.creditor} enters the chat.`, 'good');
  bus.emit('actCleared', { prev, next, bossDefeated, bossActIdx });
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
  const debtAdded = amt * paydayDebtMul(s);
  s.daily.payday++;
  s.cash += amt;
  s.debt += debtAdded;
  toast(`💸 Payday loan: +${fmtMoney(amt)} cash, +${fmtMoney(debtAdded)} debt`, 'warn');
}

export function pawn(s, id) {
  if (s.pawned?.[id]) return false;
  const item = PAWNABLES.find(p => p.id === id);
  if (!item) return false;
  (s.pawned ||= {})[id] = true;
  if (id === 'kidney') {
    const prev = s.maxStrikes;
    const next = Math.max(1, prev - 1);
    (s.pawnMeta ||= {}).kidney = prev - next;
    s.maxStrikes = next;
  }
  if (item.value > 0) {
    const amt = item.value * 1000 * scale(s);
    s.cash += amt;
    toast(`${item.icon} Pawned ${item.name} for ${fmtMoney(amt)}`, 'warn');
  } else {
    gainXP(s, 60);
    toast(`${item.icon} You sold your dignity. +60 XP & "Shameless".`, 'warn');
  }
  return true;
}

export function buyBackCost(s, id) {
  const item = PAWNABLES.find(p => p.id === id);
  if (!item || !(item.value > 0)) return 0;
  return Math.round(1.5 * item.value * 1000 * scale(s));
}

export function buyBackPawn(s, id) {
  if (!s.pawned?.[id]) return false;
  const item = PAWNABLES.find(p => p.id === id);
  if (!item || !(item.value > 0)) return false;
  const cost = buyBackCost(s, id);
  if (s.cash < cost) return false;
  s.cash -= cost;
  delete s.pawned[id];
  if (id === 'kidney') {
    const restore = s.pawnMeta?.kidney ?? 1;
    s.maxStrikes += restore;
    if (s.pawnMeta) delete s.pawnMeta.kidney;
  }
  toast(`${item.icon} Bought back ${item.name} for ${fmtMoney(cost)}`, 'good');
  return true;
}

export function extendDeadline(s) {
  if (!skill(s, 'extension') || s.extensionUsed) return;
  s.extensionUsed = true;
  s.deadlineDay += 2;
  toast(`🗓️ "${ppick(['My cousin is wiring it', 'The check is in the mail', 'I get paid Friday, I swear'])}". Deadline +2 days.`, 'info');
}

export const shillCap = s => skill(s, 'shill') + boon(s, 'botfarm') + (isShameless(s) ? 1 : 0) + tempShillBonus(s);
export const shillsLeft = s => shillCap(s) - s.daily.shill;
export function shill(s, sym) {
  if (shillsLeft(s) <= 0) return;
  s.daily.shill++;
  const ok = doShill(s, sym);
  const xp = shillXpBonus(s);
  if (xp > 0) gainXP(s, xp);
  toast((ok ? `📣 Shill campaign for $${sym} is working!` : `📣 Shill campaign for $${sym} BACKFIRED`) + (xp > 0 ? ` (+${xp} XP)` : ''), ok ? 'good' : 'bad');
}

// ---------- casino ----------
export const REELS = ['🍒', '🍋', '💎', '🚀', '💩', '7️⃣'];
const TRIPLE_PAY = { '7️⃣': 40, '🚀': 15, '💎': 8, '🍒': 5, '🍋': 4, '💩': 0 };
const LUCK_XP = [1, 1.5, 2, 3];
const HOUSE_SPIN_BASE = [0, 50, 100, 180];
const luckIdx = s => Math.min(LUCK_XP.length - 1, skill(s, 'luck'));

export const PAIR_PAY = s => 1.5 + 0.03 * skill(s, 'luck'); // luck trims the house edge; RTP stays under 100%
export const houseSpinStake = s => Math.round(HOUSE_SPIN_BASE[skill(s, 'luck')] * scale(s) * houseSpinMul(s));
export const canHouseSpin = s => skill(s, 'luck') > 0 && !s.daily.houseSpin;
export const strikeJackpotMin = s => 100 * scale(s);
export const casinoMinStake = s => 25 * scale(s);
export const casinoXpCap = s => Math.round(40 * LUCK_XP[luckIdx(s)]);

function grantCasinoXP(s, baseXp, stake) {
  const minStake = casinoMinStake(s);
  if (!(stake >= minStake) || !(baseXp > 0)) return 0;
  const mult = Math.min(1, stake / (100 * scale(s)));
  const scaled = Math.round(baseXp * mult);
  const cap = casinoXpCap(s);
  const used = s.daily?.casinoXp || 0;
  const xp = Math.min(scaled, Math.max(0, cap - used));
  if (xp <= 0) return 0;
  (s.daily ||= {}).casinoXp = used + xp;
  gainXP(s, xp);
  return xp;
}

function onCasinoWager(s, stake, net) {
  const minStake = casinoMinStake(s);
  if (boon(s, 'highroller') && stake >= minStake) {
    const chargeMul = net > 0 ? highRollerWinMul(s) : 1;
    s.casinoBoost = Math.min(0.5, (s.casinoBoost || 0) + 0.05 * (stake / (1000 * scale(s))) * chargeMul);
  }
  let xp = 0;
  if (net < 0 && boon(s, 'taxwriteoff') > 0) {
    const stacks = boon(s, 'taxwriteoff');
    const loss = -net;
    const cut = Math.min(Math.max(0, s.debt - 1), loss * 0.05 * stacks);
    if (cut > 0) {
      s.debt -= cut;
      addBoonEarned(s, 'taxwriteoff', cut);
    }
    xp = grantCasinoXP(s, Math.min(18, Math.max(2, Math.round((loss / act(s).debt) * 90 * stacks))), stake);
  }
  return xp;
}

// Returns { reels, payout, mult, strikeCleared, free, stake, xp } and applies it to cash.
export function spinSlots(s, stake, { free = false } = {}) {
  if (free) {
    if (!canHouseSpin(s)) return null;
    s.daily.houseSpin = 1;
    stake = houseSpinStake(s);
  } else {
    if (!(stake > 0) || stake > s.cash) return null;
    s.cash -= stake;
  }
  const reels = [ppick(REELS), ppick(REELS), ppick(REELS)];
  let mult = 0;
  if (reels[0] === reels[1] && reels[1] === reels[2]) mult = TRIPLE_PAY[reels[0]];
  else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) mult = PAIR_PAY(s);
  const payout = stake * mult;
  s.cash += payout;
  const net = free ? payout : payout - stake;
  s.stats.casinoNet += net;
  let xp = 0;
  if (payout > (free ? 0 : stake)) xp = grantCasinoXP(s, 5 * LUCK_XP[luckIdx(s)], stake);
  if (!free) xp += onCasinoWager(s, stake, net);
  let strikeCleared = false;
  if (!free && mult >= 15 && stake >= strikeJackpotMin(s) && s.strikes > 0) {
    s.strikes--;
    strikeCleared = true;
    toast(`🎰 JACKPOT! The casino boss called ${act(s).creditor} and erased 1 strike.`, 'level');
    bus.emit('strikeCleared', { strikes: s.strikes });
  }
  return { reels, payout, mult, strikeCleared, free, stake, xp };
}

export function coinFlip(s, stake, call) {
  if (!(stake > 0) || stake > s.cash) return null;
  const p = (0.47 + 0.01 * skill(s, 'luck')) * coinFlipLuckMul(s);
  const win = pchance(p);
  const result = win ? call : call === 'heads' ? 'tails' : 'heads';
  const delta = win ? stake : -stake;
  s.cash += delta;
  s.stats.casinoNet += delta;
  let xp = 0;
  if (win) xp = grantCasinoXP(s, 3 * LUCK_XP[luckIdx(s)], stake);
  xp += onCasinoWager(s, stake, delta);
  return { win, result, xp };
}

export function updatePeak(s) {
  s.stats.peakNetWorth = Math.max(s.stats.peakNetWorth, netWorth(s));
}
