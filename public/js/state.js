import { ACTS, ASSETS, TICKS_PER_DAY, WEEK_DAYS } from './data.js';
import { makeAsset } from './market.js';

const RUN_KEY = 'stockslop.run.v1';
const META_KEY = 'stockslop.meta.v1';

// ---------- meta (persists across runs) ----------
export function defaultMeta() {
  return { legacy: 0, perks: {}, runs: 0, seenIntro: false, best: { netWorth: 0, act: 1, level: 1 } };
}
export function loadMeta() {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY));
    return m ? { ...defaultMeta(), ...m } : defaultMeta();
  } catch { return defaultMeta(); }
}
export const saveMeta = meta => localStorage.setItem(META_KEY, JSON.stringify(meta));

// ---------- run ----------
export function newRun(meta) {
  const perk = id => meta.perks[id] || 0;
  const a = ACTS[0];
  const s = {
    v: 2,
    mood: { name: 'normal', ticks: 90 },
    t: 0,
    actIdx: 0,
    cash: a.loan + 400 * perk('trustfund'),
    debt: a.debt,
    weeklyDue: Math.round(a.debt * a.due),
    paidThisWeek: 0,
    deadlineDay: 1 + WEEK_DAYS,
    extensionUsed: false,
    strikes: 0,
    maxStrikes: 3 + perk('thickskull'),
    xp: 0,
    level: 1,
    skillPoints: perk('connections'),
    skills: { leverage: perk('headstart') },
    xpMult: 1 + 0.2 * perk('mentor'),
    positions: [],
    nextPosId: 1,
    assets: [],
    events: [],
    news: [],
    pawned: {},
    daily: { payday: 0, shill: 0 },
    stats: { trades: 0, wins: 0, losses: 0, liquidations: 0, realized: 0, peakNetWorth: a.loan - a.debt, actsCleared: 0, casinoNet: 0, biggestWin: 0 },
    selected: 'SLOP',
    over: false,
    won: false,
  };
  addAssetsForAct(s);
  return s;
}

export function addAssetsForAct(s) {
  const have = new Set(s.assets.map(a => a.sym));
  for (const def of ASSETS) {
    if (def.act <= s.actIdx + 1 && !have.has(def.sym)) s.assets.push(makeAsset(def));
  }
}

export function saveRun(s) {
  if (s.over) localStorage.removeItem(RUN_KEY);
  else localStorage.setItem(RUN_KEY, JSON.stringify(s));
}
export function loadRun() {
  try {
    const s = JSON.parse(localStorage.getItem(RUN_KEY));
    return s && s.v === 2 && !s.over ? s : null;
  } catch { return null; }
}
export const clearRun = () => localStorage.removeItem(RUN_KEY);

// ---------- derived ----------
export const act = s => ACTS[s.actIdx];
export const day = s => Math.floor(s.t / TICKS_PER_DAY) + 1;
export const dayProgress = s => (s.t % TICKS_PER_DAY) / TICKS_PER_DAY;
export const skill = (s, id) => s.skills[id] || 0;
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
