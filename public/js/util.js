export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = arr => arr[Math.floor(Math.random() * arr.length)];
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const chance = p => Math.random() < p;

export function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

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
