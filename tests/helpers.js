// Shared test helpers and in-memory localStorage mock (zero external dependencies).
// Import this module FIRST in every test file so globalThis.localStorage is defined
// before any public/js/* module executes or accesses it.

const store = new Map();

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  writable: true,
  value: {
    getItem(k) {
      const key = String(k);
      return store.has(key) ? store.get(key) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(String(k));
    },
    clear() {
      store.clear();
    },
    key(i) {
      return [...store.keys()][i] ?? null;
    },
    get length() {
      return store.size;
    },
  },
});

const { defaultMeta, newRun } = await import('../public/js/state.js');
const { stepMarket } = await import('../public/js/market.js');
const { checkLiquidations } = await import('../public/js/trading.js');
const { onNewDay } = await import('../public/js/economy.js');
const { TICKS_PER_DAY } = await import('../public/js/data.js');

export function resetStorage() {
  globalThis.localStorage.clear();
}

export function makeRun(opts = {}, metaOverrides = {}) {
  const meta = { ...defaultMeta(), modifiersOff: true, ...metaOverrides };
  return newRun(meta, { seed: 12345, ...opts });
}

export function stepTicks(s, n, { daily = false } = {}) {
  for (let i = 0; i < n; i++) {
    s.t++;
    stepMarket(s);
    checkLiquidations(s);
    if (daily && s.t % TICKS_PER_DAY === 0) onNewDay(s);
  }
  return s;
}

export function withFixedRandom(valOrSeq, fn) {
  const orig = Math.random;
  let idx = 0;
  const seq = Array.isArray(valOrSeq) ? valOrSeq : [valOrSeq];
  Math.random = () => {
    const v = seq[Math.min(idx, seq.length - 1)];
    idx++;
    return v;
  };
  try {
    return fn();
  } finally {
    Math.random = orig;
  }
}
