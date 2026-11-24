// Shared mutable game context. `s` = current run, `meta` = cross-run progress.
export const G = {
  s: null,
  meta: null,
  speed: 1,        // 0 = paused
  modal: null,     // name of the open modal, pauses the market
  lev: 1,          // selected leverage in the trade panel
};
