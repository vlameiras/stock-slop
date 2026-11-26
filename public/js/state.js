import { ACTS, ARCHETYPES, ASSETS, MODIFIERS, TICKS_PER_DAY } from './data.js';
import { makeAsset } from './market.js';
import { buildBossSteps, dueMul, modifier, weekDays } from './fx.js';
import { pick, randomSeed, withRng, hashStr } from './util.js';

const RUN_KEY = 'stockslop.run.v1';
const META_KEY = 'stockslop.meta.v1';

// ---------- meta (persists across runs) ----------
export function defaultMeta() {
  return {
    legacy: 0, perks: {}, runs: 0, seenIntro: false, best: { netWorth: 0, act: 1, level: 1 },
    modifiersOff: false, // play without run modifiers (the Daily always uses its modifier)
    lastArchetype: 'degen',
    name: '', clientId: '', dailies: {}, // dailies: date → { status: 'active' | 'done', score, act, days, level, submitted }
  };
}
export function loadMeta() {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY));
    return m ? { ...defaultMeta(), ...m } : defaultMeta();
  } catch { return defaultMeta(); }
}
export const saveMeta = meta => localStorage.setItem(META_KEY, JSON.stringify(meta));

// ---------- run ----------
// Which modifier / archetype a seed rolls. The Daily screen uses these to preview today's run.
export const modifierForSeed = seed => withRng(hashStr(`${seed}:modifier`), () => pick(MODIFIERS).id);
export const archetypeForSeed = seed => withRng(hashStr(`${seed}:archetype`), () => pick(ARCHETYPES).id);

// opts: { seed, dailyDate, archetype }. The seed decides the market, the run modifier, boss targets and boon offers,
// so two runs with the same seed see the same world (that's the Daily run).
export function newRun(meta, opts = {}) {
  // Daily runs disable Legacy perks so everyone competes on the exact same footing.
  const perk = opts.dailyDate ? () => 0 : id => meta.perks[id] || 0;
  const a = ACTS[0];
  const seed = (opts.seed ?? randomSeed()) >>> 0;
  const noMod = !opts.dailyDate && meta.modifiersOff; // modifiers are optional, except in the shared Daily run
  const modId = noMod ? null : modifierForSeed(seed);
  const m = MODIFIERS.find(x => x.id === modId) || {};
  const rawArch = opts.dailyDate
    ? archetypeForSeed(seed)
    : (opts.archetype ?? meta.lastArchetype ?? 'degen');
  const arch = ARCHETYPES.find(x => x.id === rawArch) || ARCHETYPES[0];
  const skills = { leverage: perk('headstart') };
  for (const [id, r] of Object.entries(m.startSkills || {})) skills[id] = Math.max(skills[id] || 0, r);
  for (const [id, r] of Object.entries(arch.startSkills || {})) skills[id] = Math.max(skills[id] || 0, r);
  const boons = {};
  for (const [id, r] of Object.entries(arch.startBoons || {})) boons[id] = (boons[id] || 0) + r;
  const cash = Math.round((a.loan + 250 * perk('trustfund')) * (m.cashMul ?? 1) * (arch.cashMul ?? 1));
  const s = {
    v: 2,
    seed,
    rng: hashStr(`${seed}:world`),
    modifier: modId,
    archetype: arch.id,
    dailyRun: opts.dailyDate || null,
    mood: { name: 'normal', ticks: 90 },
    t: 0,
    actIdx: 0,
    cash,
    debt: a.debt,
    weeklyDue: 0,
    paidThisWeek: 0,
    earlyPayClaimed: false,
    deadlineDay: 1,
    weekInAct: 1,
    extensionUsed: false,
    strikes: 0,
    maxStrikes: Math.max(2, 3 + perk('thickskull') + (m.strikeAdj || 0) + (arch.strikeAdj || 0)),
    xp: 0,
    level: 1,
    skillPoints: perk('connections') + (m.startSP || 0),
    skills,
    milestones: {},
    xpMult: (1 + 0.15 * perk('mentor')) * (m.xpMul ?? 1) * (arch.xpMul ?? 1),
    boons,
    boonQueue: [],   // pending boon offers: [{ src: 'week' | 'boss' | 'act' }]
    boonOffer: null, // the offer currently on the table: { src, ids }
    boonRolls: 0,
    encounterQueue: [],   // pending mid-week dilemma encounters
    activeEncounter: null,// currently presented encounter snapshot (prevents reload save-scumming)
    encRolls: 0,
    encSeen: [],
    tempFx: [],           // temporary/run encounter modifiers
    encounteredThisWeek: false,
    weekStartDay: 1,
    sources: {},     // news personality track records: id → { right, wrong }
    rumorReads: {},  // eventId → true once Counter-Trader / Source Read XP has been awarded
    boss: null,
    bossDone: {},
    positions: [],
    nextPosId: 1,
    assets: [],
    events: [],
    news: [],
    pawned: {},
    pawnMeta: {},
    daily: { payday: 0, shill: 0, houseSpin: 0, freeUsed: false, casinoXp: 0 },
    casinoBoost: 0,
    stats: { trades: 0, wins: 0, losses: 0, liquidations: 0, realized: 0, peakNetWorth: cash - a.debt, actsCleared: 0, casinoNet: 0, biggestWin: 0, bossesBeaten: 0, bossesDefeated: [], boonEarned: {}, winStreak: 0, bestStreak: 0 },
    selected: 'SLOP',
    over: false,
    won: false,
  };
  s.deadlineDay = 1 + weekDays(s);
  s.weeklyDue = Math.round(a.debt * a.due * dueMul(s));
  addAssetsForAct(s);
  return s;
}

// Fill in fields that older saves don't have.
export function migrate(s) {
  s.seed ??= randomSeed();
  s.rng ??= hashStr(`${s.seed}:world`);
  s.modifier ??= null;
  s.archetype ??= 'degen';
  s.dailyRun ??= null;
  s.boons ||= {};
  s.boonQueue ||= [];
  s.boonOffer ??= null;
  if (s.boonOffer) s.boonOffer.rerolls ??= 0;
  s.boonRolls ||= 0;
  s.encounterQueue ||= [];
  s.activeEncounter ??= null;
  s.encRolls ||= 0;
  s.encSeen ||= [];
  s.tempFx ||= [];
  s.encounteredThisWeek ??= false;
  const wDays = weekDays(s);
  s.weekStartDay ??= Math.max(1, (s.deadlineDay || (1 + wDays)) - (s.extensionUsed ? 2 : 0) - wDays);
  s.sources ||= {};
  s.rumorReads ||= {};
  for (const a of (s.assets ||= [])) a.markers ||= [];
  s.boss ??= null;
  s.bossDone ||= {};
  s.weekInAct ||= 1;
  s.earlyPayClaimed ??= false;
  s.milestones ||= {};
  s.pawned ||= {};
  const hadPawnMeta = s.pawnMeta != null;
  s.pawnMeta ||= {};
  if (!hadPawnMeta && s.pawned.kidney && s.pawnMeta.kidney === undefined) s.pawnMeta.kidney = 0;
  s.daily ||= {};
  s.daily.payday ??= 0;
  s.daily.shill ??= 0;
  s.daily.houseSpin ??= 0;
  s.daily.freeUsed ??= false;
  s.daily.casinoXp ??= 0;
  s.casinoBoost ||= 0;
  s.stats ||= {};
  s.stats.bossesBeaten ||= 0;
  if (!Array.isArray(s.stats.bossesDefeated)) {
    const doneActs = Object.keys(s.bossDone)
      .map(Number)
      .filter(i => Number.isInteger(i) && i >= 0 && i < ACTS.length && s.bossDone[i] && !(s.boss && s.boss.act === i))
      .sort((a, b) => a - b);
    s.stats.bossesDefeated = s.stats.bossesBeaten > 0 ? doneActs.slice(0, s.stats.bossesBeaten) : [];
  } else {
    s.stats.bossesDefeated = [...new Set(s.stats.bossesDefeated.filter(i => Number.isInteger(i) && i >= 0 && i < ACTS.length))];
  }
  if (s.boss && !Array.isArray(s.boss.steps)) {
    const startT = s.boss.startT ?? s.t ?? 0;
    const built = buildBossSteps(s, s.boss.act, startT);
    const pendingBossEvents = (s.events || []).filter(e => e.src === 'boss');
    s.boss.steps = built.map(({ day: d, fireAt, hint, sym, sector }) => {
      const stillPending = pendingBossEvents.some(e => e.fireAt === fireAt && (e.sym ?? null) === sym && (e.sector ?? null) === sector)
        || pendingBossEvents.some(e => e.fireAt === fireAt);
      const fired = fireAt <= (s.t ?? 0) && !stillPending;
      return { day: d, fireAt, hint, sym, sector, fired };
    });
  }
  s.stats.boonEarned ||= {};
  s.stats.winStreak ||= 0;
  s.stats.bestStreak = Math.max(s.stats.bestStreak || 0, s.stats.winStreak);
  return s;
}

export function addAssetsForAct(s) {
  const have = new Set(s.assets.map(a => a.sym));
  for (const def of ASSETS) {
    if (def.act <= s.actIdx + 1 && !have.has(def.sym)) s.assets.push(makeAsset(def, s.seed));
  }
}

export function saveRun(s) {
  if (s.over) localStorage.removeItem(RUN_KEY);
  else localStorage.setItem(RUN_KEY, JSON.stringify(s));
}
export function loadRun() {
  try {
    const s = JSON.parse(localStorage.getItem(RUN_KEY));
    return s && s.v === 2 && !s.over ? migrate(s) : null;
  } catch { return null; }
}
export const clearRun = () => localStorage.removeItem(RUN_KEY);

// ---------- derived ----------
export const act = s => ACTS[s.actIdx];
export const day = s => Math.floor(s.t / TICKS_PER_DAY) + 1;
export const dayProgress = s => (s.t % TICKS_PER_DAY) / TICKS_PER_DAY;
export const skill = (s, id) => s.skills[id] || 0;
export { modifier };
export const asset = (s, sym) => s.assets.find(a => a.sym === sym);
// Money scale of the current act; act 1 = 1, act 2 = 8, ... Used to scale incomes and prizes.
export const scale = s => act(s).debt / 10_000;

export function posValue(p, price) {
  const dir = p.side === 'long' ? 1 : -1;
  return p.margin + dir * p.qty * (price - p.entry);
}

export function positionsValue(s) {
  return s.positions.reduce((sum, p) => sum + Math.max(0, posValue(p, asset(s, p.sym).price)), 0);
}

export const netWorth = s => s.cash + positionsValue(s) - s.debt;

export function dueRemaining(s) {
  return Math.max(0, Math.min(s.debt, s.weeklyDue - s.paidThisWeek));
}
export const daysUntilDeadline = s => s.deadlineDay - day(s) - dayProgress(s);
