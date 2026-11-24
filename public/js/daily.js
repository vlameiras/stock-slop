// The Daily run: one shared seed per UTC date, one attempt per day, a leaderboard per date.
import { TICKS_PER_DAY } from './data.js';
import { hashStr } from './util.js';

// The date string is the whole contract: same date → same seed → same market, modifier, boss targets and boon offers.
export const dailyDate = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
export const dailySeed = date => hashStr(`stockslop:daily:${date}`);

export const dailyScore = s => Math.max(0, Math.floor(s.stats.peakNetWorth));

export function dailyResult(s) {
  return {
    score: dailyScore(s), act: s.actIdx + 1, days: Math.floor(s.t / TICKS_PER_DAY) + 1, level: s.level,
    modifier: s.modifier || '', archetype: s.archetype || 'degen', won: !!s.won,
  };
}

export function clientId(meta) {
  if (!meta.clientId) meta.clientId = (crypto.randomUUID?.() ?? `c${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`);
  return meta.clientId;
}

async function request(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`leaderboard ${res.status}`);
  return res.json();
}

export const fetchBoard = date => request(`/api/daily?date=${encodeURIComponent(date)}`);

export const submitScore = (meta, date, result, name) =>
  request('/api/daily', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ date, clientId: clientId(meta), name, ...result }),
  });
