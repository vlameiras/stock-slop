import { HEADLINES, HISTORY_LEN, SECTOR_NAMES, SOURCES } from './data.js';
import { gauss, rand, randInt, pick, chance, fill, bus, toast, hashStr, withRng, rngState, setRngState, weighted, prand, prandInt, pchance, clamp } from './util.js';
import { boon, fakeShift, hasSourceIntel, modifier, moodSpeed, rumorLeadBonus, shillMomMul, worldDrift, worldVol } from './fx.js';
import { gainXP } from './progression.js';

export const PUBLIC_LEAD = 6;                     // ticks of public Social Chatter lead on named-source asset events
export const EVENT_LEAD = 40;                     // ticks between an event being scheduled and firing
export const INSIDER_LEAD = [0, 16, 24, 32];      // ticks of advance notice per Insider rank (+10/+18/+26 over public)
export const RUGDAR_LEAD = 25;
export const PUBLIC_SOURCES = new Set(['chad', 'penelope', 'dave', 'mike', 'dennis']);
const EVENT_CHANCE = 1 / 22;                      // per tick
const MEAN_REVERSION = 0.002;
const BETA = { stock: 0.5, crypto: 0.7, meme: 0.4 }; // how much of an asset's noise is its sector's

// Market-wide mood: scales volatility and tilts drift for everyone.
export const MOODS = {
  calm:     { label: 'Calm',     vol: 0.7,  drift: 0 },
  normal:   { label: 'Normal',   vol: 1,    drift: 0 },
  euphoria: { label: 'Euphoria', vol: 1.25, drift: 0.0015 },
  panic:    { label: 'Panic',    vol: 1.6,  drift: -0.002 },
};
const MOOD_WEIGHTS = { normal: 45, calm: 20, euphoria: 17, panic: 18 };
const NEUTRAL = MOODS.normal;

// The warm-up history uses its own seeded stream so listing an asset mid-run never disturbs the world stream.
export function makeAsset(def, seed = 0) {
  const a = {
    sym: def.sym, name: def.name, kind: def.kind, sector: def.sector,
    price: def.price, anchor: def.price, vol: def.vol, drift: def.drift,
    history: [], dayOpen: def.price, regime: null, markers: [],
  };
  withRng(hashStr(`${seed}:asset:${def.sym}`), () => { for (let i = 0; i < 200; i++) stepAsset(a, gauss()); });
  a.dayOpen = a.price;
  return a;
}

// z = this tick's shared sector shock (standard normal); mood scales vol and drift.
export function stepAsset(a, z = 0, mood = NEUTRAL) {
  let mu = a.drift + mood.drift;
  let sigma = a.vol * mood.vol;
  if (a.regime) {
    mu += a.regime.drift;
    sigma *= a.regime.volMul;
    if (--a.regime.ticks <= 0) a.regime = null;
  }
  a.anchor *= Math.exp(a.drift);
  mu -= Math.log(a.price / a.anchor) * MEAN_REVERSION;
  const b = BETA[a.kind] ?? 0.5;
  const noise = Math.sqrt(1 - b * b) * gauss() + b * z; // variance stays 1; b of it is shared
  a.price = Math.max(a.price * Math.exp(mu + sigma * noise), 1e-10);
  a.history.push(a.price);
  if (a.history.length > HISTORY_LEN) a.history.shift();
}

function tickMood(s) {
  s.mood ||= { name: 'normal', ticks: randInt(60, 120) };
  s.mood.ticks -= moodSpeed(s);
  if (s.mood.ticks > 0) return;
  const next = weighted(Object.entries(MOOD_WEIGHTS));
  const changed = next !== s.mood.name;
  s.mood = { name: next, ticks: randInt(90, 200) };
  if (changed && next !== 'normal') {
    const text = next === 'panic' ? 'Mood swings to PANIC. Everyone is selling and nobody knows what.'
      : next === 'euphoria' ? 'Mood swings to EUPHORIA. Taxi drivers are giving stock tips.'
      : 'Markets go quiet. Volatility takes a nap.';
    pushNews(s, text, next === 'euphoria' ? 'good' : next === 'panic' ? 'bad' : 'info');
  }
}

export function stepMarket(s) {
  // The world stream lives in the run (s.rng) so saves resume the same future and a seed replays the same market.
  setRngState(s.rng);
  stepWorld(s);
  s.rng = rngState();
}

function stepWorld(s) {
  tickMood(s);
  const base = MOODS[s.mood.name];
  const mood = { vol: base.vol * worldVol(s), drift: base.drift + worldDrift(s) };
  const shocks = {};
  for (const a of s.assets) shocks[a.sector] ??= gauss();
  for (const a of s.assets) {
    stepAsset(a, shocks[a.sector], mood);
    pruneMarkers(s, a);
  }
  if (chance(EVENT_CHANCE)) scheduleEvent(s);
  visibleWhispers(s);
  const due = s.events.filter(e => e.fireAt <= s.t);
  if (due.length) {
    s.events = s.events.filter(e => e.fireAt > s.t);
    due.forEach(e => fireEvent(s, e));
  }
}

const TYPE_WEIGHTS = { pump: 28, dump: 26, noise: 16, sectorUp: 7, sectorDown: 7, marketUp: 5, marketDown: 5, moon: 3, rug: 5 };
export const ASSET_TYPES = ['pump', 'dump', 'moon', 'rug'];

function pickType(s) {
  const weights = { ...TYPE_WEIGHTS };
  if (!s.assets.some(a => a.kind === 'meme')) delete weights.rug;
  for (const [k, m] of Object.entries(modifier(s).typeW || {})) if (weights[k]) weights[k] *= m;
  return weighted(Object.entries(weights));
}

// Pick who is reporting this event. Reliable sources lie less, which is how players learn whom to trust.
function pickSource(type) {
  const ids = Object.keys(SOURCES).filter(id => SOURCES[id].types.includes(type));
  return ids.length ? pick(ids) : null;
}
export const sourceRecord = (s, id) => s.sources?.[id] || { right: 0, wrong: 0 };
export function sourceAccuracy(s, id) {
  if (!hasSourceIntel(s)) return null;
  const src = SOURCES[id];
  if (!src || id === 'boss') return null;
  return 1 - clamp(src.fake + fakeShift(s, id), 0.02, 0.95);
}
function logSource(s, id, right) {
  if (!id || id === 'boss') return;
  const rec = (s.sources[id] ||= { right: 0, wrong: 0 });
  rec[right ? 'right' : 'wrong']++;
}

function scheduleEvent(s) {
  const type = pickType(s);
  let target = null, sector = null;
  if (type === 'rug') target = pick(s.assets.filter(a => a.kind === 'meme'));
  else if (['pump', 'dump', 'moon'].includes(type)) target = pick(s.assets);
  else if (type === 'sectorUp' || type === 'sectorDown') sector = pick([...new Set(s.assets.map(a => a.sector))]);
  // never stack two events on the same asset
  if (target && s.events.some(e => e.sym === target.sym)) return;
  const src = pickSource(type);
  const fakeRate = clamp((SOURCES[src]?.fake ?? 0.3) + fakeShift(s, src), 0.02, 0.95);
  const fake = ASSET_TYPES.includes(type) && chance(fakeRate);
  // confidence is a noisy hint at whether the rumor is real; real ones skew high, fakes skew low
  const conf = fake ? rand(0.15, 0.6) : rand(0.55, 0.95);
  // the source's own voice if they have lines for this type, otherwise the generic headline
  const quotes = SOURCES[src]?.quotes[type];
  const template = quotes && chance(0.8) ? pick(quotes) : pick(HEADLINES[type]);
  let text;
  if (target) text = fill(template, target);
  else if (sector) text = template.replaceAll('{sector}', SECTOR_NAMES[sector]);
  else text = template;
  s.events.push({ id: s.t + rand(), fireAt: s.t + EVENT_LEAD, type, sym: target?.sym ?? null, sector, text, fake, conf, src });
}

const TONE = { pump: 'good', moon: 'good', marketUp: 'good', sectorUp: 'good', dump: 'bad', rug: 'bad', marketDown: 'bad', sectorDown: 'bad', noise: 'info', squeeze: 'bad', panic: 'bad' };

// A real asset event also nudges its sector peers a little.
function spillover(s, a, dir) {
  for (const b of s.assets) {
    if (b.sector === a.sector && b.sym !== a.sym) setRegime(b, dir * b.vol * rand(0.2, 0.4), randInt(6, 12), 1.1);
  }
}

function pruneMarkers(s, a) {
  if (!a?.markers?.length) return;
  const minT = s.t - HISTORY_LEN + 1;
  if (a.markers.some(m => m.t < minT)) {
    a.markers = a.markers.filter(m => m.t >= minT);
  }
}

export function pushMarker(s, a, marker) {
  if (!a) return;
  (a.markers ||= []).push({ t: s.t, ...marker });
  pruneMarkers(s, a);
}

export function resolveSourceRead(s, e) {
  if (!e || !e.seen || !e.src || e.src === 'boss' || !e.sym || !ASSET_TYPES.includes(e.type)) return false;
  const reads = (s.rumorReads ||= {});
  if (reads[e.id]) return false;
  const expectedSide = (e.type === 'pump' || e.type === 'moon') ? 'long' : 'short';
  const pos = (s.positions || []).find(p =>
    p.sourceRead?.eventId === e.id && (e.fake ? p.side !== expectedSide : p.side === expectedSide),
  );
  if (!pos) return false;
  reads[e.id] = true;
  const src = SOURCES[e.src] || { icon: '📰', name: e.src };
  if (e.fake) {
    gainXP(s, 10);
    toast(`${src.icon} You faded ${src.name}! +10 XP`, 'good');
  } else {
    gainXP(s, 8);
    toast(`${src.icon} ${src.name} nailed it! +8 XP`, 'good');
  }
  return true;
}

function fireEvent(s, e) {
  if (e.src === 'boss' && Array.isArray(s.boss?.steps)) {
    const step = s.boss.steps.find(st => !st.fired && st.fireAt === e.fireAt && st.sym === (e.sym ?? null) && st.sector === (e.sector ?? null))
      || s.boss.steps.find(st => !st.fired && st.fireAt === e.fireAt)
      || s.boss.steps.find(st => !st.fired);
    if (step) step.fired = true;
  }
  const a = e.sym && s.assets.find(x => x.sym === e.sym);
  if (e.fake) {
    // the rumor never happened; if you traded on it, that's on you
    const lines = SOURCES[e.src]?.fizzle;
    const tmpl = lines?.length && chance(0.7) ? pick(lines) : pick(HEADLINES.fizzle);
    const text = a ? fill(tmpl, a) : (e.sym ? tmpl.replaceAll('{sym}', e.sym).replaceAll('{name}', e.sym) : tmpl);
    if (e.seen) {
      logSource(s, e.src, false);
      pushNews(s, text, 'info', e.sym, e.src);
    }
    resolveSourceRead(s, e);
    return;
  }
  if (ASSET_TYPES.includes(e.type)) logSource(s, e.src, true);
  const isBoss = e.src === 'boss';
  let rugMeta = null;
  switch (e.type) {
    case 'pump':
      if (a) {
        setRegime(a, a.vol * rand(0.6, 1.5), randInt(10, 30), 1.4);
        spillover(s, a, 1);
        pushMarker(s, a, { type: isBoss ? 'boss' : 'pump', tone: 'good', icon: isBoss ? '⚠️' : '▲', label: e.text || 'Pump' });
      }
      break;
    case 'dump':
      if (a) {
        setRegime(a, -a.vol * rand(0.6, 1.5), randInt(10, 30), 1.4);
        spillover(s, a, -1);
        pushMarker(s, a, { type: isBoss ? 'boss' : 'dump', tone: 'bad', icon: isBoss ? '⚠️' : '▼', label: e.text || 'Dump' });
      }
      break;
    case 'moon':
      if (a) {
        setRegime(a, a.vol * rand(2, 3), randInt(20, 35), 2);
        spillover(s, a, 1);
        pushMarker(s, a, { type: 'moon', tone: 'good', icon: '🚀', label: e.text || 'Moonshot' });
      }
      break;
    case 'rug':
      if (a) {
        const pre = a.price;
        a.price *= rand(0.03, 0.12);
        a.anchor = a.price * 2.5; // dead-cat bounce over the following days
        a.history[a.history.length - 1] = a.price;
        for (const p of s.positions) if (p.sym === a.sym) p.rugged = true;
        setRegime(a, -a.vol, 4, 2);
        rugMeta = { dropPct: pre > 0 ? (pre - a.price) / pre : 0.9, held: s.positions.some(p => p.sym === a.sym) };
        pushMarker(s, a, { type: 'rug', tone: 'bad', icon: '💀', label: e.text || 'Rug Pull' });
      }
      break;
    case 'sectorUp':
      s.assets.filter(x => x.sector === e.sector).forEach(x => {
        setRegime(x, x.vol * rand(0.5, 0.9), randInt(12, 22), 1.3);
        pushMarker(s, x, { type: isBoss ? 'boss' : 'sectorUp', tone: 'good', icon: isBoss ? '⚠️' : '▲', label: e.text || 'Sector Rally' });
      });
      break;
    case 'sectorDown':
      s.assets.filter(x => x.sector === e.sector).forEach(x => {
        setRegime(x, -x.vol * rand(0.5, 0.9), randInt(12, 22), 1.3);
        pushMarker(s, x, { type: isBoss ? 'boss' : 'sectorDown', tone: 'bad', icon: isBoss ? '⚠️' : '▼', label: e.text || 'Sector Drop' });
      });
      break;
    case 'marketUp':
      s.assets.forEach(x => {
        setRegime(x, x.vol * rand(0.3, 0.7), randInt(12, 20), 1.2);
        pushMarker(s, x, { type: isBoss ? 'boss' : 'marketUp', tone: 'good', icon: isBoss ? '⚠️' : '▲', label: e.text || 'Market Rally' });
      });
      break;
    case 'marketDown':
      s.assets.forEach(x => {
        setRegime(x, -x.vol * rand(0.3, 0.7), randInt(12, 20), 1.2);
        pushMarker(s, x, { type: isBoss ? 'boss' : 'marketDown', tone: 'bad', icon: isBoss ? '⚠️' : '▼', label: e.text || 'Market Drop' });
      });
      break;
    // boss-week specials
    case 'squeeze':
      if (a) {
        setRegime(a, a.vol * rand(3, 4), randInt(10, 16), 2.2);
        spillover(s, a, 1);
        pushMarker(s, a, { type: 'squeeze', tone: 'bad', icon: '⚠️', label: e.text || 'Boss Squeeze' });
      }
      break;
    case 'panic': s.mood = { name: 'panic', ticks: randInt(90, 140) }; break;
  }
  pushNews(s, e.text, TONE[e.type] || 'info', e.sym, e.src);
  if (['rug', 'moon', 'squeeze'].includes(e.type)) bus.emit('bigEvent', rugMeta ? { ...e, ...rugMeta } : e);
  resolveSourceRead(s, e);
}

function setRegime(a, drift, ticks, volMul) {
  a.regime = { drift, ticks, volMul };
  // part of the move sticks: shift the anchor so the price doesn't fully revert
  a.anchor *= Math.exp(drift * ticks * 0.5);
}

// Non-s.rng encounter market moves: apply regime shifts & news directly without touching s.rng or s.events.
export function applyEncounterPump(s, sym, driftMul, ticks, volMul, text, tone = 'good') {
  const a = s.assets.find(x => x.sym === sym);
  if (!a) return false;
  setRegime(a, a.vol * driftMul, ticks, volMul);
  if (text) pushNews(s, text, tone, sym);
  return true;
}

export function applyEncounterSector(s, sector, driftMul, ticks, volMul, text, tone = 'bad') {
  const targets = s.assets.filter(x => x.sector === sector);
  if (!targets.length) return false;
  for (const a of targets) setRegime(a, a.vol * driftMul, ticks, volMul);
  if (text) pushNews(s, text, tone, null);
  return true;
}

export function pushNews(s, text, tone = 'info', sym = null, src = null) {
  s.news.unshift({ t: s.t, text, tone, sym, src });
  if (s.news.length > 40) s.news.length = 40;
}

export function whisperLeads(s) {
  const baseInsider = INSIDER_LEAD[s.skills?.insider || 0] || 0;
  const bonus = (baseInsider > 0 || boon(s, 'tipster') > 0 || boon(s, 'wiretap') > 0) ? rumorLeadBonus(s) : 0;
  const insider = baseInsider + 8 * boon(s, 'tipster') + 12 * boon(s, 'wiretap') + bonus;
  const rugdar = s.skills?.rugdar ? RUGDAR_LEAD : 0;
  return { pub: PUBLIC_LEAD, insider, rugdar };
}

export const isPublicChatterEvent = e => !!(e?.sym && ASSET_TYPES.includes(e.type) && PUBLIC_SOURCES.has(e.src));

export function isWhisperVisible(s, e) {
  if (!e) return false;
  const left = e.fireAt - s.t;
  const { pub, insider, rugdar } = whisperLeads(s);
  const publicMatch = isPublicChatterEvent(e) && left <= pub;
  const insiderMatch = insider > 0 && left <= insider;
  const rugdarMatch = rugdar > 0 && e.type === 'rug' && left <= rugdar;
  return publicMatch || insiderMatch || rugdarMatch;
}

export function whisperTier(s, e) {
  if (!e) return 'public';
  const left = e.fireAt - s.t;
  const { insider, rugdar } = whisperLeads(s);
  if (rugdar > 0 && e.type === 'rug' && left <= rugdar) return 'rugdar';
  if (insider > 0 && left <= insider) return 'insider';
  return 'public';
}

export function whisperDirection(e) {
  if (!e) return 'info';
  if (e.type === 'rug') return 'rug';
  if (['pump', 'moon', 'sectorUp', 'marketUp', 'squeeze'].includes(e.type)) return 'bull';
  if (['dump', 'sectorDown', 'marketDown', 'panic'].includes(e.type)) return 'bear';
  return 'info';
}

export function whisperSpilloverTargets(s, e) {
  if (!e?.sym || !['pump', 'dump', 'moon', 'squeeze'].includes(e.type)) return [];
  const a = s.assets?.find(x => x.sym === e.sym);
  if (!a) return [];
  return s.assets.filter(b => b.sector === a.sector && b.sym !== a.sym).map(b => b.sym);
}

// Events the player can currently see ahead of time, given public chatter + Intel skills.
export function visibleWhispers(s) {
  const list = (s.events || [])
    .filter(e => isWhisperVisible(s, e))
    .sort((x, y) => x.fireAt - y.fireAt);
  for (const e of list) e.seen = true;
  return list;
}

export const confLabel = c => (c > 0.7 ? 'reliable' : c > 0.45 ? 'iffy' : 'dubious');

// Shill Army: pump an asset right now, with a chance it backfires.
export function shill(s, sym) {
  const a = s.assets.find(x => x.sym === sym);
  const lord = boon(s, 'shilllord') > 0;
  const backfire = !lord && pchance((s.skills.shill || 0) + boon(s, 'botfarm') >= 2 ? 0.15 : 0.25);
  if (backfire) {
    setRegime(a, -a.vol * 1.2, 20, 1.5);
    pushNews(s, `Your 14 burner accounts shilling $${sym} got exposed. Everyone is dumping.`, 'bad', sym);
  } else {
    const boost = (lord ? 1.5 : 1) * shillMomMul(s);
    setRegime(a, a.vol * prand(1.0, 1.8) * boost, prandInt(15, 25), 1.5);
    pushNews(s, `"$${sym} is the next 100x" trends after a suspicious number of identical posts.`, 'good', sym);
  }
  pushMarker(s, a, {
    type: 'shill',
    tone: backfire ? 'bad' : 'good',
    icon: '📣',
    label: backfire ? `Shill Backfire ($${sym})` : `Shill Campaign ($${sym})`,
  });
  return !backfire;
}
