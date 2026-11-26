// Headless balance simulator: runs the real game engine without a browser.
// Usage: node scripts/sim.js [--bot=random|reactive|smart|degen|all] [--runs=100] [--no-boons] [--no-compare] [--quiet] [--json] [--seed=42|random] [--max-days=200] [--archetype=ID]

const storageMap = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  writable: true,
  value: {
    getItem: k => (storageMap.has(String(k)) ? storageMap.get(String(k)) : null),
    setItem: (k, v) => storageMap.set(String(k), String(v)),
    removeItem: k => storageMap.delete(String(k)),
    clear: () => storageMap.clear(),
    key: i => [...storageMap.keys()][i] ?? null,
    get length() { return storageMap.size; },
  },
});

const { newRun, defaultMeta, netWorth, dueRemaining, asset, daysUntilDeadline, scale, posValue, skill } = await import('../public/js/state.js');
const { stepMarket, visibleWhispers, sourceRecord } = await import('../public/js/market.js');
const { checkLiquidations, openPosition, closePosition, closeAll, leverageOptions, maxMargin, canShort, shortBanned } = await import('../public/js/trading.js');
const { onNewDay, payDebt, updatePeak, pawn, buyBackCost, buyBackPawn, extendDeadline, paydayLoan, shill, shillsLeft, spinSlots, coinFlip, canHouseSpin } = await import('../public/js/economy.js');
const { buySkill } = await import('../public/js/progression.js');
const { currentOffer, takeBoon } = await import('../public/js/boons.js');
const { currentEncounter, encounterChoices, resolveEncounter } = await import('../public/js/encounters.js');
const { boon, worldVol } = await import('../public/js/fx.js');
const { TICKS_PER_DAY, SKILLS, MODIFIERS } = await import('../public/js/data.js');
const { bus, hashStr, randomSeed } = await import('../public/js/util.js');

const VALID_BOTS = ['random', 'reactive', 'smart', 'degen'];

// Single top-level bus listener per event so repeated runs never leak listeners.
let activeHook = null;
bus.on('actCleared', () => {
  if (!activeHook) return;
  if (activeHook.s.actIdx === 1 && activeHook.act1ClearLevel === null) {
    activeHook.act1ClearLevel = activeHook.s.level;
  }
});
bus.on('bossStart', () => {
  if (activeHook) activeHook.bossesSeen++;
});
bus.on('gameOver', reason => {
  if (activeHook) activeHook.overReason = reason;
});

function makeBotRng(seed) {
  let rs = seed >>> 0;
  const next = () => {
    rs = (rs + 0x6D2B79F5) >>> 0;
    let t = rs;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: p => next() < p,
    pick: arr => arr[Math.floor(next() * arr.length)],
  };
}

function parseArgs(argv) {
  let bot = null;
  let smartFlag = false;
  let noBoons = false;
  let noCompare = false;
  let runs = 100;
  let quiet = false;
  let json = false;
  let seedArg = '42';
  let maxDays = 200;
  let archetype = null;

  for (const arg of argv) {
    if (arg.startsWith('--bot=')) {
      bot = arg.slice(6);
    } else if (arg === '--smart') {
      smartFlag = true;
    } else if (arg === '--no-boons') {
      noBoons = true;
    } else if (arg === '--no-compare') {
      noCompare = true;
    } else if (arg.startsWith('--runs=')) {
      runs = Math.max(1, Number.parseInt(arg.slice(7), 10) || 100);
    } else if (arg === '--quiet') {
      quiet = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg.startsWith('--seed=')) {
      seedArg = arg.slice(7);
    } else if (arg.startsWith('--max-days=')) {
      maxDays = Math.max(1, Number.parseInt(arg.slice(11), 10) || 200);
    } else if (arg.startsWith('--archetype=')) {
      archetype = arg.slice(12) || null;
    }
  }

  if (bot === null) bot = smartFlag ? 'smart' : 'reactive';
  if (bot !== 'all' && !VALID_BOTS.includes(bot)) {
    console.error(`Invalid --bot="${bot}". Expected one of: ${VALID_BOTS.join(', ')}, all`);
    process.exit(1);
  }

  const baseSeed = seedArg === 'random' ? randomSeed() : (Number.isFinite(Number(seedArg)) ? Number(seedArg) >>> 0 : hashStr(seedArg));
  return { bot, noBoons, noCompare, runs, quiet, json, baseSeed, maxDays, archetype };
}

const REACTIVE_BOON_SCORES = {
  carry: 100, vulture: 95, secondwind: 92, freeday: 90, accountant: 88, lowdue: 85,
  marginmate: 84, bearpass: 82, trailing: 80, nepo: 78, windfall: 75,
  haircut: 74, xpboost: 70, rugsurfer: 68, bloodmoney: 65, thickskull: 64, grace: 62,
  gig: 60, taxwriteoff: 55, factcheck: 52, tipster: 50, highroller: 45, shilllord: 40, botfarm: 35,
  insiderkickback: 66, nakedshort: 42, diamondhands: 38, bloodpact: 28, doubleornothing: 20, wiretap: 18, ponzi: 15,
};
const SMART_BOON_SCORES = {
  ...REACTIVE_BOON_SCORES,
  tipster: 105, factcheck: 98, rugsurfer: 96, carry: 95, vulture: 94, trailing: 92,
  freeday: 90, marginmate: 88, secondwind: 86, wiretap: 82, insiderkickback: 78, nakedshort: 72,
};
const DEGEN_BOON_SCORES = {
  ...REACTIVE_BOON_SCORES,
  marginmate: 105, highroller: 100, secondwind: 98, bloodmoney: 95, shilllord: 92,
  botfarm: 90, rugsurfer: 88, carry: 85, taxwriteoff: 82, windfall: 80,
  bloodpact: 84, nakedshort: 78, doubleornothing: 76, diamondhands: 70, ponzi: 62, insiderkickback: 60,
};

const SKILL_ORDER_REACTIVE = ['leverage', 'fees', 'short', 'chartist', 'insider', 'seatbelt', 'sidehustle', 'charm', 'extension', 'luck', 'shill', 'rugdar'];
const SKILL_ORDER_SMART = ['chartist', 'insider', 'leverage', 'short', 'fees', 'seatbelt', 'rugdar', 'charm', 'sidehustle', 'extension', 'shill', 'luck'];
const SKILL_ORDER_DEGEN = ['leverage', 'short', 'shill', 'luck', 'sidehustle', 'fees', 'seatbelt', 'charm', 'chartist', 'insider', 'extension', 'rugdar'];

function pickBestBoon(s, scores, botRng) {
  const offer = currentOffer(s);
  if (!offer || !offer.ids.length) return;
  let bestId = offer.ids[0];
  let bestScore = -Infinity;
  for (const id of offer.ids) {
    const score = (scores[id] ?? 5) + botRng.next() * 0.01;
    if (score > bestScore) { bestScore = score; bestId = id; }
  }
  takeBoon(s, bestId);
}

function pickDisciplinedEncounterChoice(s, active, enabled, botName) {
  const due = dueRemaining(s);
  const daysLeft = daysUntilDeadline(s);
  const desperate = daysLeft <= 2 && due > s.cash;
  const lowCash = s.cash < Math.max(due * 1.3, 250 * scale(s));
  const superFlush = daysLeft > 2 && s.cash > Math.max(due * 2.5, s.debt * 0.4);
  const atDeathDoor = s.strikes >= s.maxStrikes - 1 && daysLeft <= 2 && s.cash < due;

  let bestPos = null;
  for (const p of s.positions || []) if (!bestPos || p.margin > bestPos.margin) bestPos = p;

  const scoreChoice = cid => {
    switch (`${active.id}.${cid}`) {
      case 'sec_audit.cooperate': return (daysLeft > 2 && s.cash > due + 120 * scale(s)) ? 85 : 55;
      case 'sec_audit.bribe': return superFlush ? 95 : 15;
      case 'sec_audit.shred': return -50;

      case 'otc_desk.walk': return 80;
      case 'otc_desk.block': return (superFlush && s.positions.some(p => p.sym === active.params?.targetSym && p.side === 'long')) ? 85 : 5;
      case 'otc_desk.rival': return -40;

      case 'underground_clinic.decline': return 80;
      case 'underground_clinic.tissue': return atDeathDoor ? 120 : -30;
      case 'underground_clinic.pills': return worldVol(s) < 1.15 ? 70 : 10;

      case 'tv_guest.referral': return 100;
      case 'tv_guest.pump': return bestPos?.side === 'long' ? 60 : -80;
      case 'tv_guest.trash': return s.positions.some(p => p.side === 'short' && asset(s, p.sym)?.sector === active.params?.targetSector) ? 75 : 10;

      case 'tax_haven.creditline': return (desperate || lowCash) ? 95 : 30;
      case 'tax_haven.pass': return 80;
      case 'tax_haven.offshore': return superFlush ? 90 : 10;

      case 'vip_backroom.coatcheck': return 95;
      case 'vip_backroom.tip': return superFlush ? 75 : 10;
      case 'vip_backroom.highstakes': return -50;

      case 'discord_mod.mute': return 85;
      case 'discord_mod.shillfud': return desperate ? 95 : -10;
      case 'discord_mod.modpump': return (superFlush && s.positions.some(p => p.sym === active.params?.memeSym && p.side === 'long')) ? 90 : 15;

      case 'shark_refi.keep': return 90;
      case 'shark_refi.cut_int': return due === 0 ? 95 : -30;
      case 'shark_refi.cut_due': return desperate ? 95 : -90;

      case 'margin_angel.blessing': return 95;
      case 'margin_angel.decline': return 70;
      case 'margin_angel.ward': return superFlush ? 75 : 5;

      case 'tabloid_exclusive.nocomment': return 85;
      case 'tabloid_exclusive.leak': return desperate ? 95 : -20;
      case 'tabloid_exclusive.bribe_src': return (botName === 'smart' && superFlush) ? 90 : 10;

      case 'flash_loan.arb': return (daysLeft > 2 && s.cash > due * 2 + 100 * scale(s)) ? 90 : -40;
      case 'flash_loan.flat': return 80;
      case 'flash_loan.borrow': return desperate ? 95 : -60;

      case 'bailout_lobby.decline': return 85;
      case 'bailout_lobby.haircut': return (superFlush && s.debt * 0.08 > s.cash * 0.25 * 1.4) ? 95 : 10;
      case 'bailout_lobby.dereg': return worldVol(s) < 1.15 ? 70 : 10;

      default: return 0;
    }
  };

  let best = enabled[0];
  let bestScore = -Infinity;
  for (const c of enabled) {
    const sc = scoreChoice(c.id);
    if (sc > bestScore) { bestScore = sc; best = c; }
  }
  return best;
}

function resolvePendingEncounters(s, botRng, botName = 'random') {
  while (s.encounterQueue?.length) {
    const active = currentEncounter(s);
    if (!active) break;
    const enabled = encounterChoices(s, active).filter(c => c.enabled);
    if (!enabled.length) {
      s.activeEncounter = null;
      s.encounterQueue.shift();
      break;
    }
    const choice = (botName === 'reactive' || botName === 'smart')
      ? pickDisciplinedEncounterChoice(s, active, enabled, botName)
      : botRng.pick(enabled);
    resolveEncounter(s, choice.id);
  }
}

function buySkillsInOrder(s, order) {
  if (s.skillPoints <= 0) return;
  for (const id of order) {
    while (buySkill(s, id)) {
      if (s.skillPoints <= 0) return;
    }
  }
}

function handleDebtDisciplined(s) {
  if (!s.pawned?.dignity) pawn(s, 'dignity');

  const due = dueRemaining(s);
  if (daysUntilDeadline(s) > 2) {
    if (s.pawned?.kidney) {
      const cost = buyBackCost(s, 'kidney');
      if (cost > 0 && s.cash > cost * 1.5 && s.cash - cost >= due * 0.6) {
        buyBackPawn(s, 'kidney');
      }
    }
    if (s.actIdx >= 1) {
      for (const id of ['ring', 'car']) {
        if (!s.pawned?.[id]) continue;
        const cost = buyBackCost(s, id);
        if (cost > 0 && s.cash > cost * 6 && s.cash - cost >= due * 2) {
          buyBackPawn(s, id);
        }
      }
    }
  }

  if (s.cash >= s.debt * 1.02) {
    payDebt(s, s.debt);
    return;
  }
  if (due > 0 && s.cash >= due * 1.15) {
    payDebt(s, due);
    return;
  }
  if (daysUntilDeadline(s) <= 1 && due > 0 && s.cash < due) {
    if (s.positions.length) closeAll(s);
    if (s.cash < due && skill(s, 'extension') && !s.extensionUsed) extendDeadline(s);
    if (s.cash < due && s.strikes >= s.maxStrikes - 1) {
      for (const id of ['ring', 'car', 'kidney']) {
        if (s.cash >= due) break;
        pawn(s, id);
      }
      if (s.cash < due && s.daily.payday < 1) paydayLoan(s);
    }
    const rem = dueRemaining(s);
    if (rem > 0 && s.cash >= rem) payDebt(s, rem);
  }
}

function pickModerateLev(s, maxAct1 = 5, maxLater = 10) {
  const levs = leverageOptions(s);
  let cap = s.actIdx === 0 ? maxAct1 : maxLater;
  if (worldVol(s) > 1.4 || daysUntilDeadline(s) <= 1) cap = Math.min(cap, 2);
  const eligible = levs.filter(l => l <= cap);
  return eligible.length ? eligible[eligible.length - 1] : levs[0];
}

function reactiveCashFraction(s, frac = 0.28) {
  const due = dueRemaining(s);
  if (daysUntilDeadline(s) <= 2 && due > 0) {
    const avail = Math.max(0, s.cash - due * 0.9);
    return frac * Math.min(1, avail / Math.max(1, s.cash));
  }
  return frac;
}

function tradeReactive(s) {
  const due = dueRemaining(s);
  const freshNews = s.news.filter(n => n.t === s.t - 1 && n.sym);
  for (const n of freshNews) {
    const a = asset(s, n.sym);
    if (!a) continue;
    if (n.tone === 'good') {
      for (const p of [...s.positions]) if (p.sym === n.sym && p.side === 'short') closePosition(s, p.id);
      if (s.positions.length < 3 && !s.positions.some(p => p.sym === n.sym && p.side === 'long')) {
        const lev = pickModerateLev(s);
        const margin = maxMargin(s, lev) * reactiveCashFraction(s, 0.28);
        if (margin > 5 * scale(s)) openPosition(s, n.sym, 'long', margin, lev);
      }
    } else if (n.tone === 'bad') {
      for (const p of [...s.positions]) if (p.sym === n.sym && p.side === 'long') closePosition(s, p.id);
      const prevP = a.history[a.history.length - 2] || a.price;
      const isRug = (a.price / prevP <= 0.5) || n.text.startsWith('💀');
      if (!isRug && canShort(s) && !shortBanned(s) && s.positions.length < 3 && !s.positions.some(p => p.sym === n.sym && p.side === 'short')) {
        const lev = pickModerateLev(s);
        const margin = maxMargin(s, lev) * reactiveCashFraction(s, 0.28);
        if (margin > 5 * scale(s) && (s.cash > due * 0.5 || daysUntilDeadline(s) > 2)) {
          openPosition(s, n.sym, 'short', margin, lev);
        }
      }
    }
  }
}

function stepBot(botName, s, botRng, state, noBoons) {
  if (botName === 'random') {
    if (s.t % 15 === 0 && s.positions.length < 3 && s.cash > 10 * scale(s)) {
      const a = botRng.pick(s.assets);
      const lev = botRng.pick(leverageOptions(s));
      const side = canShort(s) && !shortBanned(s) && botRng.chance(0.4) ? 'short' : 'long';
      openPosition(s, a.sym, side, maxMargin(s, lev) * 0.3, lev);
    }
    for (const p of [...s.positions]) {
      if (s.t - p.openedAt > 40) closePosition(s, p.id);
    }
    const due = dueRemaining(s);
    if (due > 0 && s.cash > due * 1.2) payDebt(s, due);
    if (s.cash > s.debt * 1.05) payDebt(s, s.debt);
    for (const sk of SKILLS) buySkill(s, sk.id);
    while (s.boonQueue.length) {
      if (noBoons) { s.boonQueue.length = 0; break; }
      const o = currentOffer(s);
      takeBoon(s, botRng.pick(o.ids));
    }
    resolvePendingEncounters(s, botRng, 'random');
    return;
  }

  if (botName === 'reactive') {
    tradeReactive(s);
    for (const p of [...s.positions]) {
      const val = posValue(p, asset(s, p.sym).price);
      const pnlPct = (val - p.margin) / p.margin;
      if (pnlPct >= 0.45 || pnlPct <= -0.30 || (s.t - p.openedAt) >= 24) {
        closePosition(s, p.id);
      }
    }
    handleDebtDisciplined(s);
    if (canHouseSpin(s)) spinSlots(s, 0, { free: true });
    buySkillsInOrder(s, SKILL_ORDER_REACTIVE);
    while (s.boonQueue.length) {
      if (noBoons) { s.boonQueue.length = 0; break; }
      pickBestBoon(s, REACTIVE_BOON_SCORES, botRng);
    }
    resolvePendingEncounters(s, botRng, 'reactive');
    return;
  }

  if (botName === 'smart') {
    const hasIntel = skill(s, 'insider') > 0 || skill(s, 'rugdar') > 0 || boon(s, 'tipster') > 0;
    if (!hasIntel) {
      tradeReactive(s);
    } else {
      const whispers = visibleWhispers(s);
      for (const e of whispers) {
        if (state.seenWhispers.has(e.id)) continue;
        state.seenWhispers.add(e.id);
        if (!e.sym) continue;

        const insiderRank = skill(s, 'insider');
        let sizeFrac = 0.30;
        if (insiderRank >= 2) {
          if (e.conf < 0.45) continue;
          sizeFrac = e.conf > 0.7 ? 0.40 : 0.25;
        } else if (insiderRank === 1) {
          const rec = sourceRecord(s, e.src);
          if (rec.wrong >= 2 && rec.wrong > rec.right) continue;
          sizeFrac = 0.25;
        }

        if (e.type === 'pump' || e.type === 'moon' || e.type === 'squeeze') {
          for (const p of [...s.positions]) if (p.sym === e.sym && p.side === 'short') closePosition(s, p.id);
          if ((e.fireAt - s.t >= 2 || e.type === 'moon') && s.positions.length < 3 && !s.positions.some(p => p.sym === e.sym && p.side === 'long')) {
            const lev = pickModerateLev(s);
            const margin = maxMargin(s, lev) * reactiveCashFraction(s, sizeFrac);
            if (margin > 5 * scale(s)) {
              const prevId = s.nextPosId;
              if (openPosition(s, e.sym, 'long', margin, lev) === null) {
                state.posMeta.set(prevId, { targetCloseAt: e.fireAt + 18 });
              }
            }
          }
        } else if (e.type === 'dump') {
          for (const p of [...s.positions]) if (p.sym === e.sym && p.side === 'long') closePosition(s, p.id);
          if (canShort(s) && !shortBanned(s) && s.positions.length < 3 && !s.positions.some(p => p.sym === e.sym && p.side === 'short')) {
            const lev = pickModerateLev(s);
            const margin = maxMargin(s, lev) * reactiveCashFraction(s, sizeFrac);
            if (margin > 5 * scale(s)) {
              const prevId = s.nextPosId;
              if (openPosition(s, e.sym, 'short', margin, lev) === null) {
                state.posMeta.set(prevId, { targetCloseAt: e.fireAt + 18 });
              }
            }
          }
        } else if (e.type === 'rug') {
          for (const p of [...s.positions]) if (p.sym === e.sym && p.side === 'long') closePosition(s, p.id);
          if (canShort(s) && !shortBanned(s) && s.positions.length < 3 && !s.positions.some(p => p.sym === e.sym && p.side === 'short')) {
            const lev = pickModerateLev(s);
            const margin = maxMargin(s, lev) * reactiveCashFraction(s, sizeFrac);
            if (margin > 5 * scale(s)) {
              const prevId = s.nextPosId;
              if (openPosition(s, e.sym, 'short', margin, lev) === null) {
                state.posMeta.set(prevId, { targetCloseAt: e.fireAt + 2 });
              }
            }
          }
        }
      }
    }

    if (shillsLeft(s) > 0 && (boon(s, 'shilllord') > 0 || skill(s, 'shill') >= 2)) {
      const longPos = s.positions.find(p => p.side === 'long');
      if (longPos) shill(s, longPos.sym);
    }

    for (const p of [...s.positions]) {
      const meta = state.posMeta.get(p.id);
      const val = posValue(p, asset(s, p.sym).price);
      const pnlPct = (val - p.margin) / p.margin;
      const hitTarget = meta && s.t >= meta.targetCloseAt;
      const expired = !meta && (s.t - p.openedAt) >= 24;
      if (hitTarget || expired || pnlPct >= 0.55 || pnlPct <= -0.30) {
        closePosition(s, p.id);
      }
    }
    handleDebtDisciplined(s);
    if (canHouseSpin(s)) spinSlots(s, 0, { free: true });
    buySkillsInOrder(s, SKILL_ORDER_SMART);
    while (s.boonQueue.length) {
      if (noBoons) { s.boonQueue.length = 0; break; }
      pickBestBoon(s, SMART_BOON_SCORES, botRng);
    }
    resolvePendingEncounters(s, botRng, 'smart');
    return;
  }

  if (botName === 'degen') {
    if (s.t % 6 === 0 && s.positions.length < 2 && s.cash > 10 * scale(s)) {
      let best = null;
      let bestScore = 0;
      let bestDir = 'long';
      for (const a of s.assets) {
        const prev = a.history[Math.max(0, a.history.length - 7)] || a.price;
        const ret = a.price / prev - 1;
        const weight = (a.kind === 'meme' || a.kind === 'crypto') ? 1.3 : 1;
        const score = Math.abs(ret) * weight;
        if (Math.abs(ret) > 0.015 && score > bestScore) {
          bestScore = score;
          best = a;
          bestDir = ret >= 0 ? 'long' : 'short';
        }
      }
      if (!best && s.news.length && s.t - s.news[0].t <= 5 && s.news[0].sym) {
        best = asset(s, s.news[0].sym);
        bestDir = s.news[0].tone === 'bad' ? 'short' : 'long';
      }
      if (best) {
        const side = bestDir === 'short' && (!canShort(s) || shortBanned(s)) ? null : bestDir;
        if (side && !s.positions.some(p => p.sym === best.sym)) {
          const levs = leverageOptions(s);
          const lev = levs[levs.length - 1];
          const margin = maxMargin(s, lev) * 0.55;
          if (margin > 5 * scale(s)) openPosition(s, best.sym, side, margin, lev);
        }
      }
    }

    if (shillsLeft(s) > 0) {
      const longPos = s.positions.find(p => p.side === 'long');
      if (longPos) shill(s, longPos.sym);
    }

    for (const p of [...s.positions]) {
      const val = posValue(p, asset(s, p.sym).price);
      const pnlPct = (val - p.margin) / p.margin;
      if (pnlPct >= 0.80 || pnlPct <= -0.45 || (s.t - p.openedAt) > 30) {
        closePosition(s, p.id);
      }
    }

    if (canHouseSpin(s)) spinSlots(s, 0, { free: true });
    const due = dueRemaining(s);
    const highRollerNeed = boon(s, 'highroller') > 0 && s.casinoBoost < 0.25;
    if (s.t % (TICKS_PER_DAY * 2) === 30 && (s.cash > due * 1.6 + 50 * scale(s) || (highRollerNeed && s.cash > due * 1.3 + 30 * scale(s)))) {
      const stake = Math.min(s.cash * 0.25, Math.max(25 * scale(s), s.cash * 0.08));
      if (stake > 0 && stake <= s.cash) {
        if (botRng.chance(0.5)) spinSlots(s, stake);
        else coinFlip(s, stake, 'heads');
      }
    }

    handleDebtDisciplined(s);
    buySkillsInOrder(s, SKILL_ORDER_DEGEN);
    while (s.boonQueue.length) {
      if (noBoons) { s.boonQueue.length = 0; break; }
      pickBestBoon(s, DEGEN_BOON_SCORES, botRng);
    }
    resolvePendingEncounters(s, botRng, 'degen');
  }
}

function runSingle(botName, seed, { noBoons, maxDays, archetype }) {
  const opts = archetype ? { seed, archetype } : { seed };
  const s = newRun(defaultMeta(), opts);
  const botRng = makeBotRng(hashStr(`${seed}:bot:${botName}`));
  const botState = { seenWhispers: new Set(), posMeta: new Map() };
  const ticksInAct = [0, 0, 0, 0, 0];
  const maxTicks = TICKS_PER_DAY * maxDays;

  activeHook = { s, act1ClearLevel: null, bossesSeen: 0, overReason: null };
  try {
    while (!s.over && !s.won && s.t < maxTicks) {
      ticksInAct[s.actIdx]++;
      s.t++;
      stepMarket(s);
      checkLiquidations(s);
      if (s.t % TICKS_PER_DAY === 0) onNewDay(s);
      updatePeak(s);
      if (s.over || s.won) break;
      stepBot(botName, s, botRng, botState, noBoons);
    }
    const maxAct = s.won ? 5 : s.actIdx + 1;
    const endAct = s.actIdx + 1;
    return {
      mod: s.modifier || 'none',
      boons: Object.values(s.boons).reduce((x, y) => x + y, 0),
      bosses: s.stats.bossesBeaten,
      bossesSeen: activeHook.bossesSeen,
      days: +(s.t / TICKS_PER_DAY).toFixed(1),
      act: endAct,
      maxAct,
      ticksInAct,
      lvl: s.level,
      act1ClearLevel: activeHook.act1ClearLevel,
      strikes: s.strikes,
      nw: Math.round(netWorth(s)),
      over: s.over,
      won: s.won,
      trades: s.stats.trades,
      liq: s.stats.liquidations,
    };
  } finally {
    activeHook = null;
  }
}

function summarize(results) {
  const n = results.length || 1;
  const wins = results.filter(r => r.won).length;
  const winRate = wins / n;
  const winRatePct = +(winRate * 100).toFixed(1);

  const funnel = {
    act1: results.filter(r => r.maxAct >= 1).length,
    act2: results.filter(r => r.maxAct >= 2).length,
    act3: results.filter(r => r.maxAct >= 3).length,
    act4: results.filter(r => r.maxAct >= 4).length,
    act5: results.filter(r => r.maxAct >= 5).length,
    won: wins,
  };
  const funnelPct = {
    act1: +(funnel.act1 / n * 100).toFixed(1),
    act2: +(funnel.act2 / n * 100).toFixed(1),
    act3: +(funnel.act3 / n * 100).toFixed(1),
    act4: +(funnel.act4 / n * 100).toFixed(1),
    act5: +(funnel.act5 / n * 100).toFixed(1),
    won: winRatePct,
  };

  const endingActDist = [0, 0, 0, 0, 0];
  for (const r of results) endingActDist[r.act - 1]++;

  const avgDaysPerAct = [0, 1, 2, 3, 4].map(idx => {
    const reached = results.filter(r => r.maxAct >= idx + 1);
    if (!reached.length) return null;
    const totalTicks = reached.reduce((sum, r) => sum + r.ticksInAct[idx], 0);
    return +(totalTicks / reached.length / TICKS_PER_DAY).toFixed(1);
  });

  const mean = fn => +(results.reduce((x, r) => x + fn(r), 0) / n).toFixed(2);
  const act1Clears = results.filter(r => r.act1ClearLevel !== null);
  const avgLevelAct1Clear = act1Clears.length
    ? +(act1Clears.reduce((x, r) => x + r.act1ClearLevel, 0) / act1Clears.length).toFixed(2)
    : null;

  const modDefs = [...MODIFIERS, { id: 'none', name: 'No Modifier' }];
  const modifiers = [];
  for (const m of modDefs) {
    const group = results.filter(r => r.mod === m.id);
    if (!group.length) continue;
    const gn = group.length;
    const gWins = group.filter(r => r.won).length;
    const reachedAct2 = group.filter(r => r.maxAct >= 2).length;
    modifiers.push({
      id: m.id,
      name: m.name,
      runs: gn,
      wins: gWins,
      winRatePct: +(gWins / gn * 100).toFixed(1),
      reachedAct2,
      act2RatePct: +(reachedAct2 / gn * 100).toFixed(1),
      avgAct: +(group.reduce((x, r) => x + r.act, 0) / gn).toFixed(2),
      avgDays: +(group.reduce((x, r) => x + r.days, 0) / gn).toFixed(1),
      avgLevel: +(group.reduce((x, r) => x + r.lvl, 0) / gn).toFixed(2),
      avgLiquidations: +(group.reduce((x, r) => x + r.liq, 0) / gn).toFixed(2),
    });
  }

  return {
    runs: results.length,
    wins,
    winRate,
    winRatePct,
    funnel,
    funnelPct,
    endingActDist,
    avgDaysPerAct,
    avgDays: +(results.reduce((x, r) => x + r.days, 0) / n).toFixed(1),
    avgAct: mean(r => r.act),
    avgLevelEnd: mean(r => r.lvl),
    avgLevelAct1Clear,
    avgBossesBeaten: mean(r => r.bosses),
    avgBossesEncountered: mean(r => r.bossesSeen),
    avgBoonsTaken: mean(r => r.boons),
    avgLiquidations: mean(r => r.liq),
    modifiers,
  };
}

function runBatch(botName, { runs, baseSeed, noBoons, maxDays, archetype }) {
  const results = [];
  for (let i = 0; i < runs; i++) {
    const seed = hashStr(`${baseSeed}:${i}`);
    results.push(runSingle(botName, seed, { noBoons, maxDays, archetype }));
  }
  return results;
}

function pickSummary(s) {
  return {
    winRatePct: s.winRatePct,
    avgAct: s.avgAct,
    avgDays: s.avgDays,
    avgLevelEnd: s.avgLevelEnd,
    avgBossesBeaten: s.avgBossesBeaten,
  };
}

function buildComparison(withBoons, noBoonsSummary) {
  return {
    withBoons: pickSummary(withBoons),
    noBoons: pickSummary(noBoonsSummary),
    delta: {
      winRatePctPts: +(withBoons.winRatePct - noBoonsSummary.winRatePct).toFixed(1),
      avgAct: +(withBoons.avgAct - noBoonsSummary.avgAct).toFixed(2),
      avgDays: +(withBoons.avgDays - noBoonsSummary.avgDays).toFixed(1),
      avgLevelEnd: +(withBoons.avgLevelEnd - noBoonsSummary.avgLevelEnd).toFixed(2),
      avgBossesBeaten: +(withBoons.avgBossesBeaten - noBoonsSummary.avgBossesBeaten).toFixed(2),
    },
  };
}

function printHumanReport(botName, summary, boonComparison, results, quiet) {
  if (!quiet) console.table(results.map(({ ticksInAct, ...rest }) => rest));
  console.log(`\n=== Bot: ${botName} (${summary.runs} runs${boonComparison ? ', with boons' : ''}) ===`);
  console.log(`Win Rate: ${summary.winRatePct}% (${summary.wins}/${summary.runs}) | Avg Act: ${summary.avgAct} | Avg Days: ${summary.avgDays}`);
  console.log(`Funnel: Act1=${summary.funnel.act1} (${summary.funnelPct.act1}%) -> Act2=${summary.funnel.act2} (${summary.funnelPct.act2}%) -> Act3=${summary.funnel.act3} (${summary.funnelPct.act3}%) -> Act4=${summary.funnel.act4} (${summary.funnelPct.act4}%) -> Act5=${summary.funnel.act5} (${summary.funnelPct.act5}%) -> Won=${summary.funnel.won} (${summary.funnelPct.won}%)`);
  console.log(`Ending Act Dist [1..5]: [${summary.endingActDist.join(', ')}] | Avg Days/Act: [${summary.avgDaysPerAct.map(d => (d === null ? '-' : d)).join(', ')}]`);
  console.log(`Avg Level End: ${summary.avgLevelEnd} | Avg Level @ Act1 Clear: ${summary.avgLevelAct1Clear ?? '-'} | Bosses: ${summary.avgBossesBeaten}/${summary.avgBossesEncountered} | Boons: ${summary.avgBoonsTaken} | Liq: ${summary.avgLiquidations}`);
  console.log('Modifiers:', summary.modifiers.map(m => `${m.id}:${m.wins}/${m.runs}(A2:${m.act2RatePct}%)`).join(' '));
  if (boonComparison) {
    const d = boonComparison.delta;
    console.log(`Boon Impact vs --no-boons: winRate=${d.winRatePctPts >= 0 ? '+' : ''}${d.winRatePctPts}pp, avgAct=${d.avgAct >= 0 ? '+' : ''}${d.avgAct}, avgDays=${d.avgDays >= 0 ? '+' : ''}${d.avgDays}, avgLvl=${d.avgLevelEnd >= 0 ? '+' : ''}${d.avgLevelEnd}`);
  }
}

function main() {
  const cfg = parseArgs(process.argv.slice(2));
  const botsToRun = cfg.bot === 'all' ? VALID_BOTS : [cfg.bot];
  const compare = !cfg.noBoons && !cfg.noCompare;

  if (cfg.bot === 'all') {
    const bots = {};
    for (const b of botsToRun) {
      const results = runBatch(b, cfg);
      const summary = summarize(results);
      let boonComparison = null;
      if (compare) {
        const nbResults = runBatch(b, { ...cfg, noBoons: true });
        boonComparison = buildComparison(summary, summarize(nbResults));
      }
      bots[b] = { ...summary, boonComparison };
      if (!cfg.json) printHumanReport(b, summary, boonComparison, results, cfg.quiet);
    }
    if (cfg.json) {
      console.log(JSON.stringify({ bot: 'all', runs: cfg.runs, seed: cfg.baseSeed, noBoons: cfg.noBoons, bots }, null, 2));
    }
  } else {
    const b = botsToRun[0];
    const results = runBatch(b, cfg);
    const summary = summarize(results);
    let boonComparison = null;
    if (compare) {
      const nbResults = runBatch(b, { ...cfg, noBoons: true });
      boonComparison = buildComparison(summary, summarize(nbResults));
    }
    if (cfg.json) {
      console.log(JSON.stringify({ bot: b, runs: cfg.runs, seed: cfg.baseSeed, noBoons: cfg.noBoons, ...summary, boonComparison }, null, 2));
    } else {
      printHumanReport(b, summary, boonComparison, results, cfg.quiet);
    }
  }
}

main();
