// Seeded mid-run Dilemma Encounters: triggered once per non-boss week (Day 3 or Day 4).
// Uses isolated seeded PRNG via withRng(hashStr(...)) and NEVER reads or mutates s.rng or s.events.
import { SECTOR_NAMES, SOURCES } from './data.js';
import { day, saveRun, scale } from './state.js';
import { gainXP } from './progression.js';
import { applyEncounterPump, applyEncounterSector } from './market.js';
import { grantRandomBoon } from './boons.js';
import { chance, fmtMoney, hashStr, pick, toast, withRng } from './util.js';

function safeCashDelta(s, delta) {
  if (!Number.isFinite(delta)) return 0;
  const prev = Number.isFinite(s.cash) ? s.cash : 0;
  const next = Math.max(0, prev + delta);
  s.cash = next;
  return next - prev;
}

function safeDebtDelta(s, delta) {
  if (!Number.isFinite(delta)) return 0;
  const prev = Number.isFinite(s.debt) ? s.debt : 1;
  const next = s.won ? Math.max(0, prev + delta) : Math.max(1, prev + delta);
  s.debt = next;
  return next - prev;
}

function addTempFx(s, fx) {
  (s.tempFx ||= []).push(fx);
}

const cashCost = (s, pct) => Math.min(Math.max(0, s.cash), Math.round(Math.max(0, s.cash) * pct));
const cashGuard = minScale => s => (s.cash >= minScale * scale(s) ? '' : `Requires ${fmtMoney(minScale * scale(s))} cash`);
const largestPosSym = s => {
  if (!s.positions?.length) return null;
  let best = s.positions[0];
  for (const p of s.positions) if (p.margin > best.margin) best = p;
  return best.sym;
};

export const ENCOUNTERS = [
  {
    id: 'sec_audit',
    icon: '🕵️',
    title: 'SEC "Routine" Audit',
    prompt: 'Two clipboard agents in cheap suits are squinting at your trade log. One of them keeps looking at his empty coffee mug.',
    choices: [
      {
        id: 'bribe',
        label: 'Slip the intern an envelope',
        guard: cashGuard(50),
        good: () => 'Random common/uncommon boon (or +80 XP)',
        risk: s => `${fmtMoney(cashCost(s, 0.15))} cash`,
        apply(s) {
          const cost = cashCost(s, 0.15);
          safeCashDelta(s, -cost);
          const got = grantRandomBoon(s, ['common', 'uncommon']);
          if (!got) {
            gainXP(s, 80);
            toast(`🕵️ Audit squared away (-${fmtMoney(cost)}). +80 XP`, 'good');
          }
          return `Paid ${fmtMoney(cost)} for ${got ? got.def.name : '+80 XP'}`;
        },
      },
      {
        id: 'shred',
        label: 'Shred the spreadsheets',
        good: () => '50%: +1 Skill Point',
        risk: () => '50%: +15% debt in fines',
        apply(s) {
          if (chance(0.5)) {
            s.skillPoints++;
            toast('🕵️ Shredder jammed right after the good pages. +1 Skill Point!', 'good');
            return '+1 Skill Point';
          }
          const added = Math.round(s.debt * 0.15);
          safeDebtDelta(s, added);
          toast(`🕵️ They taped the confetti back together. +${fmtMoney(added)} debt`, 'bad');
          return `+${fmtMoney(added)} debt`;
        },
      },
      {
        id: 'cooperate',
        label: 'Cooperate politely',
        guard: cashGuard(20),
        good: () => '-25% trading fees for 3 days',
        risk: s => `${fmtMoney(cashCost(s, 0.05))} cash`,
        apply(s) {
          const cost = cashCost(s, 0.05);
          safeCashDelta(s, -cost);
          addTempFx(s, { id: 'sec_rebate', icon: '🕵️', label: 'Compliance Rebate (-25% fees)', feeMul: 0.75, daysLeft: 3 });
          toast(`🕵️ Compliance badge issued: -25% fees for 3 days (-${fmtMoney(cost)})`, 'info');
          return '-25% fees (3d)';
        },
      },
    ],
  },
  {
    id: 'otc_desk',
    icon: '🕶️',
    title: 'Back-Alley OTC Block Desk',
    prompt: (_, a) => `A broker behind a laundromat offers an off-exchange block of $${a.params.targetSym} before the tape prints.`,
    choices: [
      {
        id: 'block',
        label: (_, a) => `Buy locked $${a.params.targetSym} block`,
        guard: cashGuard(50),
        good: (_, a) => `Pump $${a.params.targetSym} & +1 lev tier (3d)`,
        risk: s => `${fmtMoney(cashCost(s, 0.30))} cash`,
        apply(s, a) {
          const cost = cashCost(s, 0.30);
          safeCashDelta(s, -cost);
          applyEncounterPump(s, a.params.targetSym, 1.35, 22, 1.4, `🕶️ Dark-pool block sweeps $${a.params.targetSym} higher!`, 'good');
          addTempFx(s, { id: 'otc_lev', icon: '🕶️', label: 'OTC Prime Line (+1 lev tier)', levTiers: 1, daysLeft: 3 });
          toast(`🕶️ Bought $${a.params.targetSym} block (-${fmtMoney(cost)}): pump + 1 lev tier (3d)`, 'good');
          return `Pump $${a.params.targetSym} + lev tier`;
        },
      },
      {
        id: 'rival',
        label: "Short the desk's rival",
        good: () => '+50% bonus profit on next winning trade',
        risk: s => `+${fmtMoney(Math.round(s.debt * 0.10))} debt (10%)`,
        apply(s) {
          const added = Math.round(s.debt * 0.10);
          safeDebtDelta(s, added);
          addTempFx(s, { id: 'otc_win', icon: '🕶️', label: 'OTC Rival Edge (+50% next win)', nextWinBoost: 0.5, uses: 1 });
          toast(`🕶️ Borrowed OTC margin (+${fmtMoney(added)} debt): +50% on next winning trade`, 'warn');
          return '+50% next win';
        },
      },
      {
        id: 'walk',
        label: 'Decline and take notes',
        good: () => '+35 XP',
        risk: () => 'Pass on the OTC edge',
        apply(s) {
          gainXP(s, 35);
          toast('🕶️ Walked away with your cash intact. +35 XP', 'info');
          return '+35 XP';
        },
      },
    ],
  },
  {
    id: 'underground_clinic',
    icon: '🩺',
    title: 'Underground Clinic',
    prompt: 'A flickering neon sign promises "no-questions-asked orthopedic debt repair" and suspiciously cheap focus pills.',
    choices: [
      {
        id: 'tissue',
        label: 'Patch up a strike',
        guard: s => (s.strikes > 0 ? '' : 'Requires at least 1 strike'),
        good: () => '-1 strike',
        risk: () => '+10% daily interest (rest of act)',
        apply(s) {
          s.strikes = Math.max(0, s.strikes - 1);
          addTempFx(s, { id: 'clinic_interest', icon: '🩺', label: 'Clinic Tab (+10% interest, act)', interestMul: 1.1, untilActClear: true });
          toast('🩺 Finger splinted! -1 strike, +10% daily interest this act.', 'warn');
          return '-1 strike';
        },
      },
      {
        id: 'pills',
        label: 'Buy unregulated focus pills',
        good: () => '+1 Skill Point',
        risk: () => '+15% market volatility for 4 days',
        apply(s) {
          s.skillPoints++;
          addTempFx(s, { id: 'clinic_vol', icon: '🩺', label: 'Jitters (+15% volatility)', volMul: 1.15, daysLeft: 4 });
          toast('🩺 Everything moves in slow motion—Wait, no, faster. +1 SP, +15% vol (4d)', 'warn');
          return '+1 SP';
        },
      },
      {
        id: 'decline',
        label: 'Keep your vital parts',
        good: () => '+40 XP',
        risk: () => 'Stay battered',
        apply(s) {
          gainXP(s, 40);
          toast('🩺 Left the clinic with all parts accounted for. +40 XP', 'info');
          return '+40 XP';
        },
      },
    ],
  },
  {
    id: 'tv_guest',
    icon: '📺',
    title: 'Financial TV Guest Spot',
    prompt: 'A cable network needs a "retail market visionary" in 90 seconds because their real guest is in handcuffs.',
    choices: [
      {
        id: 'pump',
        label: s => {
          const sym = largestPosSym(s);
          return sym ? `Pump your biggest bag ($${sym})` : 'Pump your biggest bag';
        },
        guard: s => (s.positions?.length ? '' : 'Requires an open position'),
        good: s => `Mega-pump $${largestPosSym(s) || 'holding'}`,
        risk: () => 'Volatile swings on target',
        apply(s) {
          const sym = largestPosSym(s);
          if (sym) {
            applyEncounterPump(s, sym, 1.85, 22, 1.6, `📺 Live on cable: you called $${sym} "literally free money". Buyers stampede!`, 'good');
            toast(`📺 Mega-pumped $${sym} on live TV!`, 'good');
          }
          return `Pumped $${sym}`;
        },
      },
      {
        id: 'trash',
        label: (_, a) => `Trash-talk ${SECTOR_NAMES[a.params.targetSector]}`,
        good: (_, a) => `Sell-off across ${SECTOR_NAMES[a.params.targetSector]}`,
        risk: () => 'Hits every stock in that sector',
        apply(s, a) {
          const sec = a.params.targetSector;
          applyEncounterSector(s, sec, -1.1, 20, 1.4, `📺 You called ${SECTOR_NAMES[sec]} "three spreadsheets in a trenchcoat". Sector sells off!`, 'bad');
          toast(`📺 Tanked ${SECTOR_NAMES[sec]} on air`, 'warn');
          return `Dumped ${SECTOR_NAMES[sec]}`;
        },
      },
      {
        id: 'referral',
        label: 'Plug your referral code',
        good: s => `+${fmtMoney(250 * scale(s))} cash`,
        risk: () => 'No market movement',
        apply(s) {
          const gain = 250 * scale(s);
          safeCashDelta(s, gain);
          toast(`📺 Referral signups paid ${fmtMoney(gain)}!`, 'good');
          return `+${fmtMoney(gain)}`;
        },
      },
    ],
  },
  {
    id: 'tax_haven',
    icon: '💼',
    title: 'Shady Tax Haven Pitch',
    prompt: 'A notary on a folding chair offers to incorporate your trading desk in a jurisdiction that only exists at low tide.',
    choices: [
      {
        id: 'offshore',
        label: 'Set up offshore shell',
        guard: cashGuard(50),
        good: () => '-50% trading fees (5d) & +60 XP',
        risk: s => `${fmtMoney(cashCost(s, 0.20))} cash`,
        apply(s) {
          const cost = cashCost(s, 0.20);
          safeCashDelta(s, -cost);
          addTempFx(s, { id: 'tax_offshore', icon: '💼', label: 'Offshore Routing (-50% fees)', feeMul: 0.5, daysLeft: 5 });
          gainXP(s, 60);
          toast(`💼 Incorporated on a sandbar (-${fmtMoney(cost)}): -50% fees (5d) & +60 XP`, 'good');
          return '-50% fees (5d)';
        },
      },
      {
        id: 'creditline',
        label: 'Open Cayman credit line',
        good: s => `+${fmtMoney(350 * scale(s))} cash & +1 shill/day (4d)`,
        risk: s => `+${fmtMoney(Math.round(s.debt * 0.08))} debt (8%)`,
        apply(s) {
          const cashGain = 350 * scale(s);
          const debtAdd = Math.round(s.debt * 0.08);
          safeCashDelta(s, cashGain);
          safeDebtDelta(s, debtAdd);
          addTempFx(s, { id: 'cayman_shill', icon: '💼', label: 'Bot Syndicate (+1 shill/day)', shillBonus: 1, daysLeft: 4 });
          toast(`💼 Cayman wire cleared: +${fmtMoney(cashGain)} cash, +1 shill/day (4d), +${fmtMoney(debtAdd)} debt`, 'warn');
          return `+${fmtMoney(cashGain)} cash`;
        },
      },
      {
        id: 'pass',
        label: 'File domestically',
        good: () => '+30 XP',
        risk: () => 'Pay standard broker fees',
        apply(s) {
          gainXP(s, 30);
          toast('💼 Kept your receipts in a shoebox. +30 XP', 'info');
          return '+30 XP';
        },
      },
    ],
  },
  {
    id: 'vip_backroom',
    icon: '🎰',
    title: 'VIP Backroom Invite',
    prompt: 'The Slop Machine pit boss slides a velvet card across the bar. The back room has higher stakes and worse lighting.',
    choices: [
      {
        id: 'highstakes',
        label: 'Play the high-stakes table',
        guard: cashGuard(50),
        good: () => '55%: +120% wager & +1 Skill Point',
        risk: s => `45%: lose ${fmtMoney(cashCost(s, 0.25))} wager`,
        apply(s) {
          const wager = cashCost(s, 0.25);
          if (chance(0.55)) {
            const winAmt = Math.round(wager * 1.2);
            safeCashDelta(s, winAmt);
            s.skillPoints++;
            toast(`🎰 VIP table hit! +${fmtMoney(winAmt)} & +1 Skill Point!`, 'good');
            return `+${fmtMoney(winAmt)} & +1 SP`;
          }
          safeCashDelta(s, -wager);
          toast(`🎰 House swept the felt. -${fmtMoney(wager)}`, 'bad');
          return `-${fmtMoney(wager)}`;
        },
      },
      {
        id: 'tip',
        label: 'Buy the pit boss a drink',
        guard: cashGuard(25),
        good: () => '+35% bonus profit on next winning trade',
        risk: s => `${fmtMoney(cashCost(s, 0.10))} cash`,
        apply(s) {
          const cost = cashCost(s, 0.10);
          safeCashDelta(s, -cost);
          addTempFx(s, { id: 'vip_tip', icon: '🎰', label: 'Pit Boss Tip (+35% next win)', nextWinBoost: 0.35, uses: 1 });
          toast(`🎰 Pit boss whispered a name (-${fmtMoney(cost)}): +35% on next winning trade`, 'good');
          return '+35% next win';
        },
      },
      {
        id: 'coatcheck',
        label: 'Raid the coat-check tip jar',
        good: s => `+${fmtMoney(100 * scale(s))} cash`,
        risk: () => 'Zero VIP clout',
        apply(s) {
          const gain = 100 * scale(s);
          safeCashDelta(s, gain);
          toast(`🎰 Grabbed ${fmtMoney(gain)} on the way out`, 'info');
          return `+${fmtMoney(gain)}`;
        },
      },
    ],
  },
  {
    id: 'discord_mod',
    icon: '📱',
    title: 'Meme Discord Mod Offer',
    prompt: (_, a) => `A 19-year-old admin of "APE_ALPHA_420" offers to pin your $${a.params.memeSym} call to 60,000 members.`,
    choices: [
      {
        id: 'modpump',
        label: (_, a) => `Sponsor $${a.params.memeSym} raid`,
        guard: cashGuard(25),
        good: (_, a) => `Pump $${a.params.memeSym} & +1 shill/day (3d)`,
        risk: s => `${fmtMoney(cashCost(s, 0.10))} cash`,
        apply(s, a) {
          const cost = cashCost(s, 0.10);
          safeCashDelta(s, -cost);
          applyEncounterPump(s, a.params.memeSym, 1.45, 20, 1.5, `📱 60,000 Discord traders just piled into $${a.params.memeSym}!`, 'good');
          addTempFx(s, { id: 'discord_shill', icon: '📱', label: 'Mod Pin (+1 shill/day)', shillBonus: 1, daysLeft: 3 });
          toast(`📱 Pinned $${a.params.memeSym} (-${fmtMoney(cost)}): pump + 1 shill/day (3d)`, 'good');
          return `Pump $${a.params.memeSym}`;
        },
      },
      {
        id: 'shillfud',
        label: 'Sell FUD threads for cash',
        good: s => `+${fmtMoney(100 * scale(s))} cash`,
        risk: () => '+8% fake rumors for 4 days',
        apply(s) {
          const gain = 100 * scale(s);
          safeCashDelta(s, gain);
          addTempFx(s, { id: 'discord_fud', icon: '📱', label: 'FUD Echo (+8% fake rumors)', fakeAdd: 0.08, daysLeft: 4 });
          toast(`📱 Sold FUD packs (+${fmtMoney(gain)}), but rumors are +8% faker for 4d`, 'warn');
          return `+${fmtMoney(gain)}`;
        },
      },
      {
        id: 'mute',
        label: 'Mute server & verify sources',
        good: () => '-8% fake rumors (4d) & +35 XP',
        risk: () => 'No quick cash',
        apply(s) {
          addTempFx(s, { id: 'discord_clean', icon: '📱', label: 'Signal Filter (-8% fake rumors)', fakeAdd: -0.08, daysLeft: 4 });
          gainXP(s, 35);
          toast('📱 Muted noise channels: -8% fake rumors (4d) & +35 XP', 'good');
          return '-8% fake rumors (4d)';
        },
      },
    ],
  },
  {
    id: 'shark_refi',
    icon: '🤝',
    title: 'Rival Loan Shark Refinance',
    prompt: 'A guy in a velvet tracksuit offers to restructure your weekly payment schedule—for a modest adjustment.',
    choices: [
      {
        id: 'cut_int',
        label: 'Swap to lower daily interest',
        good: () => '-25% daily interest (rest of act)',
        risk: () => "This week's due +20%",
        apply(s) {
          addTempFx(s, { id: 'refi_int_down', icon: '🤝', label: 'Refi (-25% interest, act)', interestMul: 0.75, untilActClear: true });
          s.weeklyDue = Math.round(s.weeklyDue * 1.2);
          toast('🤝 Daily interest -25% this act, but weekly due jumped +20%!', 'warn');
          return '-25% interest (act)';
        },
      },
      {
        id: 'cut_due',
        label: "Stretch this week's payment",
        good: () => "This week's due -25%",
        risk: () => '+25% daily interest (rest of act)',
        apply(s) {
          s.weeklyDue = Math.max(0, Math.round(s.weeklyDue * 0.75));
          addTempFx(s, { id: 'refi_int_up', icon: '🤝', label: 'Deferred Vig (+25% interest, act)', interestMul: 1.25, untilActClear: true });
          toast('🤝 Weekly payment cut -25%, but daily interest +25% this act!', 'warn');
          return '-25% weekly due';
        },
      },
      {
        id: 'keep',
        label: 'Keep current loan terms',
        good: () => '+35 XP',
        risk: () => 'No payment relief',
        apply(s) {
          gainXP(s, 35);
          toast('🤝 Stuck with the devil you know. +35 XP', 'info');
          return '+35 XP';
        },
      },
    ],
  },
  {
    id: 'margin_angel',
    icon: '🔮',
    title: 'Margin Angel',
    prompt: 'Your brokerage app glitches into a blinding gold theme and offers "unsecured divine leverage".',
    choices: [
      {
        id: 'blessing',
        label: 'Accept leverage blessing',
        good: () => '+1 lev tier (4d) & +1 Skill Point',
        risk: () => '+15% margin liquidation penalty debt (4d)',
        apply(s) {
          s.skillPoints++;
          addTempFx(s, { id: 'angel_bless', icon: '🔮', label: 'Margin Angel (+1 lev, +15% liq debt)', levTiers: 1, liqDebtPct: 0.15, daysLeft: 4 });
          toast('🔮 Blessed with +1 leverage tier (4d) & +1 SP. Do NOT get liquidated.', 'warn');
          return '+1 lev tier & +1 SP';
        },
      },
      {
        id: 'ward',
        label: 'Buy liquidation protection ward',
        guard: cashGuard(40),
        good: () => '+1 Second Wind boon',
        risk: s => `${fmtMoney(cashCost(s, 0.15))} cash`,
        apply(s) {
          const cost = cashCost(s, 0.15);
          safeCashDelta(s, -cost);
          (s.boons ||= {}).secondwind = (s.boons.secondwind || 0) + 1;
          toast(`🔮 Second Wind ward bound (-${fmtMoney(cost)}). Next liquidation saves 50%.`, 'good');
          return '+1 Second Wind';
        },
      },
      {
        id: 'decline',
        label: 'Restart the app',
        good: () => '+40 XP',
        risk: () => 'No leverage blessing',
        apply(s) {
          gainXP(s, 40);
          toast('🔮 Closed the pop-up. +40 XP', 'info');
          return '+40 XP';
        },
      },
    ],
  },
  {
    id: 'tabloid_exclusive',
    icon: '📰',
    title: 'Tabloid Exclusive',
    prompt: (_, a) => `A gossip editor has dirt on ${SOURCES[a.params.targetSrc]?.name || 'a rumor source'}—or wants a smear on ${SOURCES[a.params.altSrc]?.name || 'a rival'}.`,
    choices: [
      {
        id: 'bribe_src',
        label: (_, a) => `Sponsor ${SOURCES[a.params.targetSrc]?.name} fact-check`,
        guard: cashGuard(40),
        good: (_, a) => `${SOURCES[a.params.targetSrc]?.name}: -20% fake rate (run)`,
        risk: s => `${fmtMoney(cashCost(s, 0.20))} cash`,
        apply(s, a) {
          const cost = cashCost(s, 0.20);
          safeCashDelta(s, -cost);
          const src = a.params.targetSrc;
          addTempFx(s, { id: `tabloid_clean_${src}`, icon: '📰', label: `${SOURCES[src]?.name} (-20% fake, run)`, sourceId: src, fakeDelta: -0.20 });
          toast(`📰 ${SOURCES[src]?.name} hired an editor (-${fmtMoney(cost)}): -20% fake rate`, 'good');
          return `${SOURCES[src]?.name} -20% fake`;
        },
      },
      {
        id: 'leak',
        label: (_, a) => `Leak hit-piece on ${SOURCES[a.params.altSrc]?.name}`,
        good: s => `+${fmtMoney(200 * scale(s))} cash`,
        risk: (_, a) => `${SOURCES[a.params.altSrc]?.name}: +15% fake rate (run)`,
        apply(s, a) {
          const gain = 200 * scale(s);
          safeCashDelta(s, gain);
          const src = a.params.altSrc;
          addTempFx(s, { id: `tabloid_dirty_${src}`, icon: '📰', label: `${SOURCES[src]?.name} (+15% fake, run)`, sourceId: src, fakeDelta: 0.15 });
          toast(`📰 Tabloid paid ${fmtMoney(gain)}! ${SOURCES[src]?.name} is +15% less trustworthy`, 'warn');
          return `+${fmtMoney(gain)}`;
        },
      },
      {
        id: 'nocomment',
        label: 'No comment',
        good: () => '+35 XP',
        risk: () => 'Miss tabloid payout',
        apply(s) {
          gainXP(s, 35);
          toast('📰 Stayed out of the tabloids. +35 XP', 'info');
          return '+35 XP';
        },
      },
    ],
  },
  {
    id: 'flash_loan',
    icon: '⚡',
    title: 'Flash Loan Arbitrage',
    prompt: 'Two decentralized exchanges disagree by 11% for one block. A smart contract awaits your signature.',
    choices: [
      {
        id: 'arb',
        label: 'Execute flash-loan arb',
        guard: cashGuard(30),
        good: () => '65%: +45% cash & +40 XP',
        risk: () => '35%: -25% cash (+20 XP)',
        apply(s) {
          if (chance(0.65)) {
            const profit = Math.round(s.cash * 0.45);
            safeCashDelta(s, profit);
            gainXP(s, 40);
            toast(`⚡ Arb landed! +${fmtMoney(profit)} cash & +40 XP`, 'good');
            return `+${fmtMoney(profit)}`;
          }
          const loss = Math.round(s.cash * 0.25);
          safeCashDelta(s, -loss);
          gainXP(s, 20);
          toast(`⚡ MEV bot front-ran you! -${fmtMoney(loss)} cash (+20 XP)`, 'bad');
          return `-${fmtMoney(loss)}`;
        },
      },
      {
        id: 'borrow',
        label: 'Draw uncollateralized line',
        good: s => `+${fmtMoney(400 * scale(s))} cash`,
        risk: s => `+${fmtMoney(520 * scale(s))} debt`,
        apply(s) {
          const cashGain = 400 * scale(s);
          const debtAdd = 520 * scale(s);
          safeCashDelta(s, cashGain);
          safeDebtDelta(s, debtAdd);
          toast(`⚡ Flash line drawn: +${fmtMoney(cashGain)} cash, +${fmtMoney(debtAdd)} debt`, 'warn');
          return `+${fmtMoney(cashGain)} cash`;
        },
      },
      {
        id: 'flat',
        label: 'Skip the gas war',
        good: () => '+30 XP',
        risk: () => 'Miss the arb spread',
        apply(s) {
          gainXP(s, 30);
          toast('⚡ Watched the block confirm from the sidelines. +30 XP', 'info');
          return '+30 XP';
        },
      },
    ],
  },
  {
    id: 'bailout_lobby',
    icon: '🏛️',
    title: 'Bailout Lobbyist',
    prompt: 'A man with three phones offers to classify your trading account as "systemically fragile".',
    choices: [
      {
        id: 'haircut',
        label: 'Lobby for debt haircut',
        guard: cashGuard(60),
        good: s => `-${fmtMoney(Math.round(s.debt * 0.08))} debt (8%)`,
        risk: s => `${fmtMoney(cashCost(s, 0.25))} cash`,
        apply(s) {
          const cost = cashCost(s, 0.25);
          safeCashDelta(s, -cost);
          const cut = Math.min(Math.max(0, s.debt - 1), Math.round(s.debt * 0.08));
          safeDebtDelta(s, -cut);
          toast(`🏛️ Relief rider passed (-${fmtMoney(cost)}): -${fmtMoney(cut)} debt`, 'good');
          return `-${fmtMoney(cut)} debt`;
        },
      },
      {
        id: 'dereg',
        label: 'Push deregulation bill',
        good: () => '-20% trading fees (4d) & +1 Skill Point',
        risk: () => '+20% market volatility for 4 days',
        apply(s) {
          s.skillPoints++;
          addTempFx(s, { id: 'dereg_bill', icon: '🏛️', label: 'Deregulation (-20% fees, +20% vol)', feeMul: 0.8, volMul: 1.2, daysLeft: 4 });
          toast('🏛️ Deregulated! -20% fees & +20% vol (4d), +1 Skill Point', 'warn');
          return '-20% fees & +1 SP';
        },
      },
      {
        id: 'decline',
        label: 'Refuse the lobbyist',
        good: () => '+35 XP',
        risk: () => 'Keep full debt burden',
        apply(s) {
          gainXP(s, 35);
          toast('🏛️ Paid your own way. +35 XP', 'info');
          return '+35 XP';
        },
      },
    ],
  },
];

const SOURCE_POOL = Object.keys(SOURCES).filter(id => id !== 'boss');
const TARGET_SOURCE_POOL = SOURCE_POOL.filter(id => (SOURCES[id]?.fake || 0) > 0);

export function pruneTempFx(s, { newDay = false, newAct = false } = {}) {
  if (!Array.isArray(s?.tempFx) || !s.tempFx.length) return;
  s.tempFx = s.tempFx.filter(fx => {
    if (!fx) return false;
    if (newAct && fx.untilActClear) return false;
    if (newDay && fx.daysLeft != null) {
      fx.daysLeft -= 1;
      if (fx.daysLeft <= 0) return false;
    }
    if (fx.uses != null && fx.uses <= 0) return false;
    return true;
  });
}

export function shouldTriggerEncounter(s, d = day(s)) {
  if (!s || s.over || s.won || s.boss) return false;
  if (d >= s.deadlineDay) return false;
  if (s.encounteredThisWeek) return false;
  if (s.encounterQueue?.length || s.activeEncounter) return false;
  const weekStart = s.weekStartDay || 1;
  const dayInWeek = d - weekStart + 1;
  const maxMidDay = Math.max(2, s.deadlineDay - weekStart);
  const rolled = withRng(hashStr(`${s.seed}:encday:${s.actIdx}:${s.weekInAct}`), () => (chance(0.5) ? 3 : 4));
  const targetDay = Math.min(rolled, maxMidDay);
  return dayInWeek >= targetDay;
}

export function queueEncounter(s) {
  if (!s || s.over || s.won) return false;
  (s.encounterQueue ||= []).push({ actIdx: s.actIdx, weekInAct: s.weekInAct, queuedAtDay: day(s) });
  return true;
}

export function currentEncounter(s) {
  if (!s) return null;
  if (s.activeEncounter) {
    if (ENCOUNTERS.some(e => e.id === s.activeEncounter.id)) return s.activeEncounter;
    s.activeEncounter = null;
  }
  if (!s.encounterQueue?.length) return null;
  s.encRolls = (s.encRolls || 0) + 1;
  const active = withRng(hashStr(`${s.seed}:enc:${s.encRolls}`), () => {
    const seen = new Set(s.encSeen || []);
    const unseen = ENCOUNTERS.filter(e => !seen.has(e.id));
    const pool = unseen.length ? unseen : ENCOUNTERS;
    const def = pick(pool);
    const assets = s.assets || [];
    const memes = assets.filter(a => a.kind === 'meme');
    const sectors = [...new Set(assets.map(a => a.sector))];
    const targetSrc = pick(TARGET_SOURCE_POOL.length ? TARGET_SOURCE_POOL : SOURCE_POOL);
    const altPool = SOURCE_POOL.filter(id => id !== targetSrc);
    const altSrc = pick(altPool.length ? altPool : SOURCE_POOL);
    const params = {
      targetSym: (pick(assets) || {}).sym || 'SLOP',
      memeSym: (pick(memes.length ? memes : assets) || {}).sym || 'MOONPUP',
      targetSector: sectors.length ? pick(sectors) : 'tech',
      targetSrc,
      altSrc,
    };
    return { id: def.id, roll: s.encRolls, params };
  });
  const nextSeen = [...(s.encSeen || []), active.id];
  s.encSeen = nextSeen.length >= ENCOUNTERS.length ? [] : nextSeen;
  s.activeEncounter = active;
  saveRun(s);
  return s.activeEncounter;
}

export function encounterChoices(s, active = currentEncounter(s)) {
  if (!s || !active) return [];
  const def = ENCOUNTERS.find(e => e.id === active.id);
  if (!def) return [];
  return def.choices.map(c => {
    const reason = c.guard ? (c.guard(s, active) || '') : '';
    return {
      id: c.id,
      label: typeof c.label === 'function' ? c.label(s, active) : c.label,
      good: typeof c.good === 'function' ? c.good(s, active) : c.good,
      risk: typeof c.risk === 'function' ? c.risk(s, active) : (c.risk || ''),
      enabled: !reason,
      reason,
    };
  });
}

export function resolveEncounter(s, choiceId) {
  const active = currentEncounter(s);
  if (!active) return { ok: false, reason: 'No active encounter' };
  const def = ENCOUNTERS.find(e => e.id === active.id);
  if (!def) return { ok: false, reason: 'Unknown encounter' };
  const choices = encounterChoices(s, active);
  const info = choices.find(c => c.id === choiceId);
  if (!info) return { ok: false, reason: 'Unknown choice' };
  if (!info.enabled) return { ok: false, reason: info.reason || 'Choice unavailable' };
  const chDef = def.choices.find(c => c.id === choiceId);
  const outcome = withRng(hashStr(`${s.seed}:enc:${active.roll}:pick:${choiceId}`), () => chDef.apply(s, active));

  if (!Number.isFinite(s.cash) || s.cash < 0) s.cash = Math.max(0, Number.isFinite(s.cash) ? s.cash : 0);
  if (!Number.isFinite(s.debt) || (!s.won && s.debt < 1)) s.debt = s.won ? 0 : Math.max(1, Number.isFinite(s.debt) ? s.debt : 1);
  if (!Number.isFinite(s.strikes) || s.strikes < 0) s.strikes = 0;
  if (!Number.isFinite(s.weeklyDue) || s.weeklyDue < 0) s.weeklyDue = 0;

  s.activeEncounter = null;
  if (s.encounterQueue?.length) s.encounterQueue.shift();
  saveRun(s);
  return { ok: true, id: def.id, choiceId, outcome };
}
