// ---------- randomness ----------
// The WORLD stream (rand/pick/chance/gauss) is a seeded PRNG so a seed replays the same market.
// It must only be consumed by market/world logic. Anything the player triggers (casino, shill, flavor text)
// uses the PLAYER stream (prand/ppick/pchance), so a player's actions never change the world's future.
let rs = (Math.random() * 2 ** 32) >>> 0;
function next() { // mulberry32
  rs = (rs + 0x6D2B79F5) >>> 0;
  let t = rs;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const rngState = () => rs;
export const setRngState = n => { rs = n >>> 0; };
export const randomSeed = () => (Math.random() * 2 ** 32) >>> 0;
// Run fn with the world stream temporarily replaced by `seed`; the real stream is restored afterwards.
export function withRng(seed, fn) {
  const saved = rs;
  rs = seed >>> 0;
  try { return fn(); } finally { rs = saved; }
}
export function hashStr(str) { // FNV-1a
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export const rand = (a = 0, b = 1) => a + next() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = arr => arr[Math.floor(next() * arr.length)];
export const chance = p => next() < p;
export function gauss() {
  let u = 0, v = 0;
  while (!u) u = next();
  while (!v) v = next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
// weighted pick from [[item, weight], ...] on the world stream
export function weighted(entries) {
  const total = entries.reduce((x, [, w]) => x + w, 0);
  let r = next() * total;
  for (const [item, w] of entries) if ((r -= w) < 0) return item;
  return entries[entries.length - 1][0];
}

// player stream
export const prand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const prandInt = (a, b) => Math.floor(prand(a, b + 1));
export const ppick = arr => arr[Math.floor(Math.random() * arr.length)];
export const pchance = p => Math.random() < p;
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function fmtMoney(n, { sign = false } = {}) {
  const neg = n < 0;
  const a = Math.abs(n);
  let s;
  if (a >= 1e9) s = (a / 1e9).toFixed(2) + 'B';
  else if (a >= 1e6) s = (a / 1e6).toFixed(2) + 'M';
  else if (a >= 1e5) s = (a / 1e3).toFixed(1) + 'K';
  else s = a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (neg ? '-' : sign ? '+' : '') + '$' + s;
}

export function fmtPrice(p) {
  if (p >= 1000) return p.toFixed(0);
  if (p >= 1) return p.toFixed(2);
  if (p >= 0.01) return p.toFixed(4);
  return p.toPrecision(3);
}

export const fmtPct = x => (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + '%';

export function fill(template, asset) {
  return template.replaceAll('{name}', asset.name).replaceAll('{sym}', asset.sym);
}

// Tiny event bus so game logic can talk to the UI without importing it.
const listeners = {};
export const bus = {
  on(name, fn) { (listeners[name] ||= []).push(fn); },
  emit(name, payload) { (listeners[name] || []).forEach(fn => fn(payload)); },
};
export const toast = (msg, tone = 'info') => bus.emit('toast', { msg, tone });
