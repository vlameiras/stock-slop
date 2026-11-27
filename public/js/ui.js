import { G } from './ctx.js';
import { ACTS, ARCHETYPES, BOONS, BOSSES, MODIFIERS, PAWNABLES, PERKS, SECTOR_NAMES, SKILLS, SOURCES, TICK_MS, TICKS_PER_DAY } from './data.js';
import {
  act, archetypeForSeed, asset, day, dayProgress, daysUntilDeadline, dueRemaining, modifierForSeed, netWorth, posValue, scale, skill,
} from './state.js';
import { confLabel, MOODS, PUBLIC_LEAD, sourceAccuracy, sourceRecord, visibleWhispers, whisperDirection, whisperSpilloverTargets, whisperTier } from './market.js';
import {
  bailFloor, canShort, closeAll, closePosition, diamondLockTicks, feeRate, flipPosition, leverageOptions, liquidationPrice, lossAllowed, maxMargin, openFee,
  openPosition, partialClosePosition, shortBanned, tpSlPrices, trailingStopPrice,
} from './trading.js';
import {
  buyBackCost, buyBackPawn, canHouseSpin, coinFlip, dailyInterestSaved, extendDeadline, finalStandFloor, houseSpinStake, idleLine, interestRate, pawn, payDebt, paydayAmount, paydayLoan, PAIR_PAY, REELS, shill, shillCap, shillsLeft, spinSlots, strikeJackpotMin,
} from './economy.js';
import { actPassive, activeTempFx, activeWinBoost, archetype, boon, bossDef, fakeShift, hasSourceIntel, isShameless, longProfitTax, modifier, paydayDebtMul, weekDays } from './fx.js';
import { bossClimaxThreshold, bossRuleLabels, bossStepDays, isBossStepSymVisible } from './boss.js';
import { boonSynergies, currentOffer, ownedSynergyTags, rerollBoon, rerollCost, skipBoon, takeBoon } from './boons.js';
import { currentEncounter, encounterChoices, ENCOUNTERS, resolveEncounter } from './encounters.js';
import { dailyDate, dailyResult, dailySeed, fetchBoard, submitScore } from './daily.js';
import {
  getVolume, isMuted, isSfxEnabled, isUiClicksEnabled, play, setMuted, setSfxEnabled, setUiClicksEnabled, setVolume,
} from './audio.js';
import { buyPerk, buySkill, legacyForRun, perkStatus, skillStatus, toRoman, xpNeeded } from './progression.js';
import { drawChart, drawSpark } from './chart.js';
import { bus, fmtMoney, fmtPct, fmtPrice, ppick } from './util.js';

const $ = sel => document.querySelector(sel);
const esc = str => String(str).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let hooks = {};           // provided by main: newRun(), endRun(reason)
let marketKey = '';
let positionsKey = '';
let newsKey = '';
let bossHudKey = '';
let lastTape = -99;
let tpPct = 0;
let slPct = 0;
let lastRunSpeed = 1;
let activeSourceTip = null; // { id, panelId, sym, anchorEl, anchorRect, pinned }
const newlyListed = new Set();

function paintMute() {
  const muteBtn = $('#btn-mute');
  if (!muteBtn) return;
  const silent = isMuted() || getVolume() <= 0;
  muteBtn.textContent = silent ? '🔇' : '🔊';
  muteBtn.title = silent ? 'Sound off' : `Sound on (${Math.round(getVolume() * 100)}%)`;
}

// =====================================================================
// init
// =====================================================================
export function initUI(h) {
  hooks = h;

  $('#speed').addEventListener('click', e => {
    const b = e.target.closest('button[data-speed]');
    if (b) setSpeed(Number(b.dataset.speed));
  });

  $('#menu').addEventListener('click', e => {
    const b = e.target.closest('button[data-modal]');
    if (b) openModal(b.dataset.modal);
  });
  $('#boss-hud')?.addEventListener('click', e => {
    const modalBtn = e.target.closest('button[data-modal]');
    if (modalBtn) { openModal(modalBtn.dataset.modal); return; }
    const stepEl = e.target.closest('[data-sym]');
    if (!stepEl || !G.s) return;
    G.s.selected = stepEl.dataset.sym;
    render();
  });
  const muteBtn = $('#btn-mute');
  muteBtn.addEventListener('click', () => {
    setMuted(!isMuted());
    paintMute();
    if (G.modal === 'pause') renderModal();
  });
  paintMute();

  $('#market-list').addEventListener('click', e => {
    const row = e.target.closest('.mrow');
    if (!row) return;
    G.s.selected = row.dataset.sym;
    render();
  });

  $('#pct').addEventListener('click', e => {
    const b = e.target.closest('button[data-pct]');
    if (!b) return;
    setMarginPct(Number(b.dataset.pct));
  });

  $('#leverage').addEventListener('click', e => {
    const b = e.target.closest('button[data-lev]');
    if (!b || b.disabled) return;
    G.lev = Number(b.dataset.lev);
    renderTrade();
  });

  $('#tp').addEventListener('click', e => {
    const b = e.target.closest('button[data-tp]');
    if (!b) return;
    tpPct = Number(b.dataset.tp);
    renderTrade();
  });

  $('#sl').addEventListener('click', e => {
    const b = e.target.closest('button[data-sl]');
    if (!b) return;
    slPct = Number(b.dataset.sl);
    renderTrade();
  });

  $('#amount').addEventListener('input', renderTrade);
  $('#btn-long').addEventListener('click', () => trade('long'));
  $('#btn-short').addEventListener('click', () => trade('short'));
  $('#btn-shill').addEventListener('click', () => { shill(G.s, G.s.selected); render(); });
  $('#btn-close-all').addEventListener('click', () => { closeAll(G.s); render(); });

  $('#positions').addEventListener('click', e => {
    const half = e.target.closest('button[data-half]');
    if (half) {
      if (!half.disabled) {
        const err = partialClosePosition(G.s, Number(half.dataset.half), 0.5);
        if (typeof err === 'string') showToast(err, 'bad');
        render();
      }
      return;
    }
    const flip = e.target.closest('button[data-flip]');
    if (flip) {
      if (!flip.disabled) {
        const err = flipPosition(G.s, Number(flip.dataset.flip));
        if (typeof err === 'string') showToast(err, 'bad');
        else if (!err) play('trade');
        render();
      }
      return;
    }
    const b = e.target.closest('button[data-close]');
    if (b) { if (!b.disabled) { closePosition(G.s, Number(b.dataset.close)); render(); } return; }
    const row = e.target.closest('.pos[data-sym]');
    if (row) { G.s.selected = row.dataset.sym; render(); }
  });

  $('#whispers').addEventListener('click', e => {
    const srcEl = e.target.closest('.src-badge[data-src]');
    if (srcEl) {
      e.stopPropagation();
      togglePinnedSourceTip(srcEl, '#whispers');
      return;
    }
    const peer = e.target.closest('.peer-chip[data-peer-sym]');
    if (peer) {
      e.stopPropagation();
      G.s.selected = peer.dataset.peerSym;
      render();
      return;
    }
    const w = e.target.closest('.whisper[data-sym]');
    if (!w) return;
    G.s.selected = w.dataset.sym;
    render();
    $('#amount').focus();
  });

  $('#news').addEventListener('click', e => {
    const srcEl = e.target.closest('.src-badge[data-src]');
    if (srcEl) {
      e.stopPropagation();
      togglePinnedSourceTip(srcEl, '#news');
      return;
    }
    const n = e.target.closest('.news[data-sym]');
    if (!n) return;
    G.s.selected = n.dataset.sym;
    render();
  });

  for (const panelId of ['#whispers', '#news']) {
    const el = $(panelId);
    el.addEventListener('mouseover', e => {
      const srcEl = e.target.closest('.src-badge[data-src]');
      if (srcEl) {
        if (!activeSourceTip || !activeSourceTip.pinned) showSourceTip(srcEl, false, panelId);
      } else if (activeSourceTip && !activeSourceTip.pinned) {
        hideSourceTip(false);
      }
    });
    el.addEventListener('mouseout', e => {
      const srcEl = e.target.closest('.src-badge[data-src]');
      if (srcEl && !srcEl.contains(e.relatedTarget)) hideSourceTip(false);
    });
    el.addEventListener('mouseleave', () => hideSourceTip(false));
    el.addEventListener('focusin', e => {
      const srcEl = e.target.closest('.src-badge[data-src]');
      if (srcEl && (!activeSourceTip || !activeSourceTip.pinned)) showSourceTip(srcEl, false, panelId);
    });
    el.addEventListener('focusout', e => {
      const srcEl = e.target.closest('.src-badge[data-src]');
      if (srcEl && !srcEl.contains(e.relatedTarget)) hideSourceTip(false);
    });
  }

  document.addEventListener('click', e => {
    if (activeSourceTip && !e.target.closest?.('#source-tip') && !e.target.closest?.('.src-badge[data-src]')) {
      hideSourceTip(true);
    }
  });

  const chartEl = $('#chart');
  const pinTip = $('#chart-pin-tip');
  chartEl.addEventListener('mousemove', e => {
    const hits = chartEl._pinHits;
    if (!hits?.length || !G.s) { pinTip.hidden = true; return; }
    const rect = chartEl.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let best = null, bestD2 = Infinity;
    for (const h of hits) {
      const dx = mx - h.x, dy = my - h.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= h.r * h.r && d2 < bestD2) { best = h; bestD2 = d2; }
    }
    if (!best) { pinTip.hidden = true; return; }
    const m = best.marker;
    const ago = Math.max(0, G.s.t - m.t);
    const mDay = Math.floor(m.t / TICKS_PER_DAY) + 1;
    pinTip.textContent = `${m.icon || ''} ${m.label || m.type} (Day ${mDay}, ${ago}t ago)`;
    pinTip.className = `chart-pin-tip ${m.tone === 'good' ? 'good' : m.tone === 'bad' ? 'bad' : ''}`;
    pinTip.hidden = false;
    const centerRect = $('#center').getBoundingClientRect();
    const tipW = pinTip.offsetWidth || 180;
    const tipH = pinTip.offsetHeight || 28;
    const left = Math.max(8, Math.min(centerRect.width - tipW - 8, (e.clientX - centerRect.left) + 12));
    const top = Math.max(8, Math.min(centerRect.height - tipH - 8, (e.clientY - centerRect.top) - tipH - 10));
    pinTip.style.left = `${left}px`;
    pinTip.style.top = `${top}px`;
  });
  chartEl.addEventListener('mouseleave', () => { pinTip.hidden = true; });

  $('#modal-root').addEventListener('click', onModalClick);
  $('#modal-root').addEventListener('input', e => {
    if (e.target.id === 'opt-volume') {
      const pct = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
      setVolume(pct / 100);
      if (pct > 0 && isMuted()) {
        setMuted(false);
        const toggleBtn = $('#modal button[data-act="toggle-mute"]');
        if (toggleBtn) {
          toggleBtn.textContent = '🔊 On';
          toggleBtn.classList.add('on');
          toggleBtn.classList.remove('off');
        }
      }
      const valEl = $('#opt-volume-val');
      if (valEl) valEl.textContent = `${pct}%`;
      paintMute();
      return;
    }
    if (e.target.id !== 'pay-custom') return;
    const hintEl = $('#shark-interest-hint');
    if (!hintEl || !G.s) return;
    const raw = Number(e.target.value);
    const due = dueRemaining(G.s);
    const amt = raw > 0 ? Math.min(raw, G.s.cash, G.s.debt) : (due > 0 ? due : Math.min(G.s.cash, G.s.debt));
    hintEl.innerHTML = sharkInterestHint(G.s, amt);
  });
  $('#modal-root').addEventListener('mousedown', e => {
    if (e.target.id === 'modal-root' && isClosable()) closeModal();
  });

  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && activeSourceTip) { hideSourceTip(true); return; }
    const target = e.target;
    if (target.matches?.('input, textarea, select') || target.isContentEditable) {
      if (target.id === 'amount' && e.key === 'Enter' && !G.modal && G.s && !G.s.over) {
        e.preventDefault();
        trade(e.shiftKey ? 'short' : 'long');
      } else if (e.key === 'Escape') {
        target.blur();
      }
      return;
    }
    if (G.modal) {
      if (e.key === 'Escape' && isClosable()) closeModal();
      return;
    }
    if (!G.s || G.s.over) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      openModal('pause');
      return;
    }

    const k = e.key.toLowerCase();
    if (e.repeat && !['arrowup', 'arrowdown', '[', ']'].includes(k)) return;

    if (e.code === 'Space') {
      e.preventDefault();
      setSpeed(G.speed ? 0 : lastRunSpeed);
    } else if (['1', '2', '4'].includes(e.key)) {
      setSpeed(Number(e.key));
    } else if (e.key === 'ArrowUp' || e.key === '[' || e.key === 'ArrowDown' || e.key === ']') {
      e.preventDefault();
      const len = G.s.assets.length;
      if (!len) return;
      const idx = Math.max(0, G.s.assets.findIndex(a => a.sym === G.s.selected));
      const step = (e.key === 'ArrowUp' || e.key === '[') ? -1 : 1;
      G.s.selected = G.s.assets[(idx + step + len) % len].sym;
      render();
      $('#market-list .mrow.sel')?.scrollIntoView({ block: 'nearest' });
    } else if (k === 'f') {
      e.preventDefault();
      const inp = $('#amount');
      inp.focus();
      inp.select();
    } else if (k === 'q') setMarginPct(0.1);
    else if (k === 'w') setMarginPct(0.25);
    else if (k === 'e') setMarginPct(0.5);
    else if (k === 'r') setMarginPct(1);
    else if (k === 'a' || k === 'd') {
      const opts = leverageOptions(G.s);
      const idx = Math.max(0, opts.indexOf(G.lev));
      const next = k === 'a' ? Math.max(0, idx - 1) : Math.min(opts.length - 1, idx + 1);
      if (opts[next] !== G.lev) { G.lev = opts[next]; renderTrade(); }
    } else if (k === 'b' || k === 'l') {
      if (Number($('#amount').value) > 0) trade('long');
    } else if (k === 's') {
      if (Number($('#amount').value) > 0 && canShort(G.s) && !shortBanned(G.s)) trade('short');
    } else if (k === 'x') {
      if (e.shiftKey) {
        if (G.s.positions.length) { closeAll(G.s); render(); }
      } else {
        const pos = G.s.positions.find(p => p.sym === G.s.selected);
        if (pos) { closePosition(G.s, pos.id); render(); }
      }
    }
  });

  window.addEventListener('resize', () => render());

  bus.on('toast', ({ msg, tone }) => showToast(msg, tone));
  bus.on('tradeClosed', showSynergyReceipt);
  bus.on('shake', () => pulseBody('shake', 450));
  bus.on('bigWin', () => pulseBody('flash', 800));
  bus.on('bigEvent', e => pulseBody(e.type === 'rug' ? 'flash-bad' : 'flash', 800));
  bus.on('strike', data => openModal('strike', data));
  bus.on('actCleared', data => {
    const old = marketKey.split(',');
    for (const a of G.s.assets) if (!old.includes(a.sym)) newlyListed.add(a.sym);
    openModal('actCleared', data);
  });
  bus.on('creditorSays', showComms);
  bus.on('bossStart', data => { pulseBody('flash-bad', 800); openModal('boss', data); });
  bus.on('bossBeaten', payload => {
    pulseBody('flash', 800);
    const def = payload?.def || payload;
    if (def?.name) {
      const actIdx = payload?.actIdx;
      const tail = actIdx != null && actIdx < ACTS.length - 1 ? ' Boss Boon unlocked!' : ' Capitalism falls!';
      showToast(`🏆 BOSS DEFEATED: ${def.name}!${tail}`, 'boss-win');
    }
  });
  bus.on('victory', () => openModal('victory'));
  bus.on('gameOver', () => openModal('gameOver'));
}

function setSpeed(n) {
  if (n > 0) lastRunSpeed = n;
  G.speed = n;
  document.querySelectorAll('#speed button').forEach(b => b.classList.toggle('on', Number(b.dataset.speed) === n));
  document.body.classList.toggle('paused', n === 0);
}

function setMarginPct(pct) {
  if (!G.s) return;
  const m = maxMargin(G.s, G.lev) * pct;
  $('#amount').value = (Math.floor(m * 100) / 100).toFixed(2);
  renderTrade();
}

function trade(side) {
  const amt = Number($('#amount').value);
  const err = openPosition(G.s, G.s.selected, side, amt, G.lev, { tpPct, slPct });
  if (err) showToast(err, 'bad');
  else { $('#amount').value = ''; play('trade'); }
  render();
}

export function resetUI() {
  clearCasinoTimers();
  hideSourceTip(true);
  const pinTip = $('#chart-pin-tip');
  if (pinTip) pinTip.hidden = true;
  abandonArmed = false;
  restartArmed = false;
  marketKey = positionsKey = newsKey = bossHudKey = chipsKey = '';
  lastTape = -99;
  tpPct = 0;
  slPct = 0;
  newlyListed.clear();
  G.lev = 1;
  $('#amount').value = '';
  setSpeed(1);
}

// =====================================================================
// main render
// =====================================================================
export function render() {
  const s = G.s;
  if (!s) return;
  renderTop(s);
  renderBossHud(s);
  renderMarket(s);
  renderChart(s);
  renderTrade();
  renderPositions(s);
  renderWhispers(s);
  renderNews(s);
  if (activeSourceTip) paintSourceTip(s);
  if (s.t - lastTape >= 10) { renderTape(s); lastTape = s.t; }
}

function renderTop(s) {
  const nw = netWorth(s);
  const cashEl = $('#st-cash');
  if (cashEl.dataset.lerpActive === '1' && (!Number.isFinite(Number(cashEl.dataset.lerpTarget)) || Math.abs(Number(cashEl.dataset.lerpTarget) - s.cash) > 1e-6)) {
    delete cashEl.dataset.lerpActive;
    delete cashEl.dataset.lerpTarget;
  }
  if (!cashEl.dataset.lerpActive) cashEl.textContent = fmtMoney(s.cash);
  const nwEl = $('#st-nw');
  nwEl.textContent = fmtMoney(nw);
  nwEl.className = nw >= 0 ? 'up' : 'down';
  $('#st-creditor').textContent = `Owed to ${act(s).creditor}`;
  const debtEl = $('#st-debt');
  if (debtEl.dataset.lerpActive === '1' && (!Number.isFinite(Number(debtEl.dataset.lerpTarget)) || Math.abs(Number(debtEl.dataset.lerpTarget) - s.debt) > 1e-6)) {
    delete debtEl.dataset.lerpActive;
    delete debtEl.dataset.lerpTarget;
  }
  if (!debtEl.dataset.lerpActive) debtEl.textContent = fmtMoney(s.debt);

  const due = dueRemaining(s);
  const left = daysUntilDeadline(s);
  $('#st-due').textContent = s.won ? 'FREE 🕊️' : due > 0 ? `${fmtMoney(due)} · ${left.toFixed(1)}d` : `PAID ✓ · ${left.toFixed(1)}d`;
  $('#st-due-bar').style.width = `${Math.min(100, (1 - left / weekDays(s)) * 100)}%`;
  const urgent = due > 0 && left < 1.5 && !s.won;
  $('.stat.due').classList.toggle('urgent', urgent);
  $('#btn-shark').classList.toggle('alert', urgent && due > s.cash);
  $('#btn-shark').firstChild.textContent = `${act(s).face} Loan Shark`;

  $('#st-strikes').textContent = '☠'.repeat(s.strikes) + '○'.repeat(Math.max(0, s.maxStrikes - s.strikes));
  $('#st-level').textContent = `LVL ${s.level}`;
  $('#st-xp-bar').style.width = `${(s.xp / xpNeeded(s.level)) * 100}%`;
  $('#st-day').textContent = `Day ${day(s)}`;
  $('#st-day-bar').style.width = `${dayProgress(s) * 100}%`;
  const badge = $('#sp-badge');
  badge.hidden = s.skillPoints <= 0;
  badge.textContent = s.skillPoints;
  $('#act-title').innerHTML = `Act ${s.actIdx + 1}/${ACTS.length} · <b>${esc(act(s).title)}</b>`;
  renderChips(s);
}

let chipsKey = '';
function renderChips(s) {
  const ar = archetype(s);
  const m = modifier(s);
  const boss = bossDef(s);
  const owned = BOONS.filter(b => boon(s, b.id) > 0);
  const total = owned.reduce((n, b) => n + boon(s, b.id), 0);
  const html = [
    s.dailyRun ? `<button class="chip-daily" data-modal="build" title="Daily run ${esc(s.dailyRun)}">📅 DAILY</button>` : '',
    ar?.id ? `<button class="chip-arch" data-modal="build" title="${esc(`${ar.name} — ${ar.startDesc} (+ ${ar.perkDesc} / − ${ar.flawDesc})`)}">${ar.icon} ${esc(ar.name.replace(/^The /, ''))}</button>` : '',
    m.id ? `<button class="chip-mod" data-modal="build" title="${esc(m.desc)}">${m.icon} ${esc(m.name)}</button>` : '',
    boss ? `<button class="chip-boss" data-modal="build" title="${esc(boss.blurb)}">⚠ BOSS: ${esc(boss.name)}</button>` : '',
    total ? `<button class="chip-boons" data-modal="build" title="Your boons">${owned.slice(0, 6).map(b => `<span class="ic">${b.icon}</span>`).join('')}${owned.length > 6 ? '…' : ''} ×${total}</button>` : '',
  ].join('');
  if (html !== chipsKey) { chipsKey = html; $('#hud-chips').innerHTML = html; }
}

function getBossSteps(s, def) {
  if (Array.isArray(s.boss?.steps)) return s.boss.steps;
  const startT = s.boss?.startT ?? s.t ?? 0;
  const days = bossStepDays(s, def);
  return def.script.map((st, i) => ({
    day: days[i],
    fireAt: startT + days[i] * TICKS_PER_DAY,
    hint: st.hint,
    sym: null,
    sector: st.sector ?? null,
    fired: !!(s.boss && startT + days[i] * TICKS_PER_DAY <= s.t),
  }));
}

function renderBossHud(s) {
  const hud = $('#boss-hud');
  if (!hud) return;
  const def = !s.over && !s.won ? bossDef(s) : null;
  if (!def) {
    if (bossHudKey !== 'hidden') {
      bossHudKey = 'hidden';
      hud.hidden = true;
      hud.innerHTML = '';
    }
    return;
  }
  const a = act(s);
  const rules = bossRuleLabels(def);
  const steps = getBossSteps(s, def);
  const nextIdx = steps.findIndex(st => !st.fired);
  const timelineHtml = steps.map((st, i) => {
    const remTicks = Math.max(0, st.fireAt - s.t);
    const remDays = (remTicks / TICKS_PER_DAY).toFixed(1);
    const cls = st.fired ? 'done' : i === nextIdx ? (remTicks <= TICKS_PER_DAY ? 'next imminent' : 'next') : 'pending';
    const marker = st.fired ? '✓' : i === nextIdx ? `▶ in ${remDays}d` : `○ D${st.day}`;
    const showSym = isBossStepSymVisible(s, st);
    const symPart = showSym ? ` <b class="sym-jump">$${esc(st.sym)}</b>` : '';
    const symAttr = showSym ? ` data-sym="${esc(st.sym)}" title="Click to view $${esc(st.sym)}"` : '';
    return `<span class="boss-step ${cls}${showSym ? ' clickable' : ''}"${symAttr}><span>${marker}</span> ${esc(st.hint)}${symPart}</span>`;
  }).join('');
  const due = dueRemaining(s);
  const left = Math.max(0, daysUntilDeadline(s)).toFixed(1);
  const goalText = due > 0
    ? `Pay <b>${fmtMoney(due)}</b> in <b>${left}d</b> (or clear ${fmtMoney(s.debt)})`
    : `Due PAID ✓ · Survive <b>${left}d</b> (or clear ${fmtMoney(s.debt)})`;
  const html = `
    <div class="boss-hud-id"><span class="face">${a.face}</span><span>⚠ BOSS WEEK · ${esc(def.name)}</span></div>
    ${rules.length ? `<div class="boss-rules">${rules.map(r => `<span class="boss-rule">${esc(r)}</span>`).join('')}</div>` : ''}
    <div class="boss-timeline">${timelineHtml}</div>
    <div class="boss-goal"><span>${goalText}</span><button class="btn primary boss-pay-btn" data-modal="shark">Pay</button></div>`;
  hud.hidden = false;
  if (html !== bossHudKey) {
    bossHudKey = html;
    hud.innerHTML = html;
  }
}

function renderBossTimelineList(s, def) {
  const steps = getBossSteps(s, def);
  const nextIdx = steps.findIndex(st => !st.fired);
  return `<ul class="boss-timeline-list">${steps.map((st, i) => {
    const remTicks = Math.max(0, st.fireAt - s.t);
    const remDays = (remTicks / TICKS_PER_DAY).toFixed(1);
    const cls = st.fired ? 'done' : i === nextIdx ? (remTicks <= TICKS_PER_DAY ? 'next imminent' : 'next') : 'pending';
    const tag = st.fired ? '✓ FIRED' : i === nextIdx ? `▶ IN ${remDays}d` : `○ DAY ${st.day}`;
    const showSym = isBossStepSymVisible(s, st);
    const symPart = showSym ? ` — <b class="sym-jump">$${esc(st.sym)}</b>` : '';
    return `<li class="${cls}"><span class="boss-step-tag">${tag}</span><span>${esc(st.hint)}${symPart}</span></li>`;
  }).join('')}</ul>`;
}

function renderMarket(s) {
  const key = s.assets.map(a => a.sym).join(',');
  const list = $('#market-list');
  if (key !== marketKey) {
    list.innerHTML = s.assets.map(a => `
      <div class="mrow${newlyListed.has(a.sym) ? ' new' : ''}" data-sym="${a.sym}">
        <div class="sym">${a.sym}<small>${a.kind}</small><span class="held"></span></div>
        <div class="px"></div>
        <div class="nm">${esc(a.name)}</div>
        <div class="chg"></div>
        <canvas></canvas>
      </div>`).join('');
    marketKey = key;
  }
  const moodEl = $('#mood');
  const mood = s.mood?.name || 'normal';
  moodEl.textContent = MOODS[mood].label.toUpperCase();
  moodEl.className = `mood ${mood}`;
  const chartist = skill(s, 'chartist');
  for (const row of list.children) {
    const a = asset(s, row.dataset.sym);
    const chg = a.price / a.dayOpen - 1;
    row.classList.toggle('sel', a.sym === s.selected);
    row.querySelector('.px').textContent = fmtPrice(a.price);
    let arrow = '';
    if (chartist) {
      const past = a.history[a.history.length - 11] ?? a.price;
      const mom = a.price / past - 1;
      arrow = mom > a.vol * 2 ? ' ▲▲' : mom > 0 ? ' ▲' : mom < -a.vol * 2 ? ' ▼▼' : ' ▼';
    }
    const chgEl = row.querySelector('.chg');
    chgEl.textContent = fmtPct(chg) + arrow;
    chgEl.className = 'chg ' + (chg >= 0 ? 'up' : 'down');
    const n = s.positions.filter(p => p.sym === a.sym).length;
    row.querySelector('.held').textContent = n ? ` ●${n > 1 ? n : ''}` : '';
    drawSpark(row.querySelector('canvas'), a);
  }
}

function renderChart(s) {
  const a = asset(s, s.selected) || s.assets[0];
  s.selected = a.sym;
  $('#chart-sym').textContent = '$' + a.sym;
  $('#chart-name').textContent = `${a.name} · ${a.kind} · ${SECTOR_NAMES[a.sector] || ''} sector`;
  $('#chart-price').textContent = fmtPrice(a.price);
  const chg = a.price / a.dayOpen - 1;
  const chgEl = $('#chart-chg');
  chgEl.textContent = `${fmtPct(chg)} today`;
  chgEl.className = chg >= 0 ? 'up' : 'down';
  const marks = [];
  for (const p of s.positions.filter(p => p.sym === a.sym)) {
    marks.push({ price: p.entry, color: '#ffcc33', dash: [2, 3], label: `${p.side === 'long' ? 'L' : 'S'} ${p.lev}x entry` });
    if (p.lev > 1) marks.push({ price: liquidationPrice(s, p), color: '#ff4d6d', dash: [2, 3], label: bailFloor(s) > 0 ? 'bail' : 'liq' });
    if (p.tpPrice > 0) marks.push({ price: p.tpPrice, color: '#3dff8b', dash: [6, 4], label: `TP ${fmtPrice(p.tpPrice)}` });
    if (p.slPrice > 0) marks.push({ price: p.slPrice, color: '#ff8c42', dash: [5, 4], label: `SL ${fmtPrice(p.slPrice)}` });
    const trail = trailingStopPrice(s, p);
    if (trail != null) marks.push({ price: trail, color: '#a78bfa', dash: [8, 3, 2, 3], label: `🛑 trail ${fmtPrice(trail)}` });
  }
  drawChart($('#chart'), a, { marks, showMA: !!skill(s, 'chartist'), tick: s.t });
  const regEl = $('#chart-regime');
  if (regEl) {
    const chartist = skill(s, 'chartist') > 0;
    const rugWhisperEv = a.kind === 'meme' ? visibleWhispers(s).find(e => e.sym === a.sym && e.type === 'rug') : null;
    const rugRegime = a.kind === 'meme' && !!(a.regime && a.regime.volMul >= 2 && a.regime.drift < 0);
    const rugRisk = !!(rugWhisperEv || rugRegime);
    let label = '';
    let cls = '';
    if (rugRisk) {
      label = '⚠️ MEME RUG RISK';
      cls = 'rug';
    } else if (a.regime) {
      label = a.regime.drift >= 0 ? '🔥 PUMPING' : '📉 SELL-OFF';
      cls = a.regime.drift >= 0 ? 'bull' : 'bear';
    }
    if (label) {
      if (chartist) {
        if (!rugRisk || rugRegime) {
          if (a.regime) label += ` · ${a.regime.ticks}t · ${a.regime.volMul.toFixed(1)}x vol`;
        } else if (rugWhisperEv) {
          label += ` · ${Math.max(0, rugWhisperEv.fireAt - s.t)}t`;
        }
      }
      regEl.textContent = label;
      regEl.className = `regime-badge ${cls}`;
      regEl.hidden = false;
    } else {
      regEl.hidden = true;
    }
  }
}

function renderTrade() {
  const s = G.s;
  const opts = leverageOptions(s);
  if (!opts.includes(G.lev)) G.lev = opts[opts.length - 1];
  const levEl = $('#leverage');
  const all = [1, 2, 5, 10, 25];
  const levHtml = all.map(l => {
    const ok = opts.includes(l);
    return `<button data-lev="${l}" class="${l === G.lev ? 'on' : ''} ${ok ? '' : 'locked'}" ${ok ? '' : 'disabled title="Locked: unlock it with the Leverage skill (or a boss week is capping it)"'}>${ok ? '' : '🔒'}${l}x</button>`;
  }).join('');
  if (levEl.dataset.html !== levHtml) { levEl.innerHTML = levHtml; levEl.dataset.html = levHtml; }

  document.querySelectorAll('#tp button').forEach(b => {
    const v = Number(b.dataset.tp);
    b.classList.toggle('on', v === 0 && tpPct === 0);
    b.classList.toggle('tp-on', v > 0 && v === tpPct);
  });
  document.querySelectorAll('#sl button').forEach(b => {
    const v = Number(b.dataset.sl);
    b.classList.toggle('on', v === 0 && slPct === 0);
    b.classList.toggle('sl-on', v > 0 && v === slPct);
  });

  const amt = Number($('#amount').value) || 0;
  const a = asset(s, s.selected);
  const fee = openFee(s, amt, G.lev, 'long');
  const sFee = openFee(s, amt, G.lev, 'short');
  const shortDiff = Math.abs(sFee - fee) > 1e-9 || Math.abs(feeRate(s, 'short') - feeRate(s, 'long')) > 1e-9;
  const eps = Math.max(1e-6, s.cash * 1e-12);
  const tooMuch = amt + Math.min(fee, sFee) > s.cash + eps;
  const canLong = amt > 0 && amt + fee <= s.cash + eps;
  const canDoShort = amt > 0 && amt + sFee <= s.cash + eps;
  const fmtRate = r => `${+((r * 100).toFixed(2))}%`;
  const tax = longProfitTax(s);
  let info = `Cash ${fmtMoney(s.cash)} · Fee ${fmtRate(feeRate(s, 'long'))}`;
  if (shortDiff) info += ` (short ${fmtRate(feeRate(s, 'short'))})`;
  if (tax > 0) info += ` · Long profit -${Math.round(tax * 100)}%`;
  if (s.casinoBoost > 0) info += ` · <span class="gold">🎲 +${Math.round(s.casinoBoost * 100)}% next win</span>`;
  const encBoost = activeWinBoost(s);
  if (encBoost > 0) info += ` · <span class="gold">⚡ +${Math.round(encBoost * 100)}% next win</span>`;
  if (amt > 0) {
    info = `Exposure ${fmtMoney(amt * G.lev)} · Fee ${fmtMoney(fee)}${shortDiff ? ` (short ${fmtMoney(sFee)})` : ''}`;
    if (G.lev > 1) {
      const allowed = lossAllowed(s);
      info += ` · Liq ≈ long ${fmtPrice(a.price * (1 - allowed / G.lev))} / short ${fmtPrice(a.price * (1 + allowed / G.lev))}`;
    }
    if (tpPct > 0) {
      const lTp = tpSlPrices(a.price, 'long', G.lev, tpPct, 0).tpPrice;
      const sTp = tpSlPrices(a.price, 'short', G.lev, tpPct, 0).tpPrice;
      info += ` · TP L ${fmtPrice(lTp)} / S ${sTp ? fmtPrice(sTp) : '—'}`;
    }
    if (slPct > 0) {
      const lSl = tpSlPrices(a.price, 'long', G.lev, 0, slPct).slPrice;
      const sSl = tpSlPrices(a.price, 'short', G.lev, 0, slPct).slPrice;
      info += ` · SL L ${lSl ? fmtPrice(lSl) : '—'} / S ${fmtPrice(sSl)}`;
    }
    if (tooMuch) info = `<span class="down">Not enough cash (max ${fmtMoney(maxMargin(s, G.lev, 'long'))})</span>`;
  }
  $('#trade-info').innerHTML = info;
  $('#btn-long').disabled = !canLong;
  const mayShort = canShort(s) && !shortBanned(s);
  const shortBtn = $('#btn-short');
  shortBtn.disabled = !canDoShort || !mayShort;
  shortBtn.textContent = shortBanned(s) ? '🚫 BANNED' : canShort(s) ? '▼ SHORT' : '🔒 SHORT';
  shortBtn.title = shortBanned(s) ? 'Short selling is banned this boss week' : canShort(s) ? 'Open Short (S)' : 'Unlock Short Selling in the skill tree';
  const shillBtn = $('#btn-shill');
  shillBtn.hidden = !shillCap(s);
  shillBtn.disabled = shillsLeft(s) <= 0;
  shillBtn.textContent = `📣 SHILL $${s.selected} (${shillsLeft(s)})`;
}

function renderPositions(s) {
  const el = $('#positions');
  const key = s.positions.map(p => p.id).join(',');
  if (key !== positionsKey) {
    positionsKey = key;
    el.innerHTML = s.positions.length
      ? s.positions.map(p => `
        <div class="pos clickable" data-id="${p.id}" data-sym="${p.sym}" title="Click to view $${p.sym}">
          <div class="ttl"><b>${p.sym}</b><span class="tag ${p.side}">${p.side.toUpperCase()} ${p.lev}x</span></div>
          <div class="pnl"></div>
          <div class="meta"></div>
          <div class="pos-acts">
            <button data-half="${p.id}" title="Close 50% of position">½</button>
            <button data-flip="${p.id}" title="Flip position to opposite side">⇄</button>
            <button data-close="${p.id}" title="Close position">Close</button>
          </div>
          <div class="pos-orders"></div>
        </div>`).join('')
      : '<div class="empty">No positions. Your money is doing nothing. Coward.</div>';
  }
  const floor = bailFloor(s);
  for (const row of el.querySelectorAll('.pos')) {
    const p = s.positions.find(x => x.id === Number(row.dataset.id));
    const price = asset(s, p.sym).price;
    const minFloor = p.margin * Math.min(0, floor);
    const v = Math.max(minFloor, posValue(p, price));
    const pnl = v - p.margin;
    const pnlEl = row.querySelector('.pnl');
    pnlEl.textContent = `${fmtMoney(pnl, { sign: true })} (${fmtPct(pnl / p.margin)})`;
    pnlEl.className = 'pnl ' + (pnl >= 0 ? 'up' : 'down');
    const liq = p.lev > 1 ? ` · liq ${fmtPrice(liquidationPrice(s, p))}` : '';
    row.querySelector('.meta').textContent = `${fmtMoney(p.margin)} @ ${fmtPrice(p.entry)} → ${fmtPrice(price)}${liq}`;
    const orders = [];
    if (p.tpPrice > 0) orders.push(`<span class="tp">TP ${fmtPrice(p.tpPrice)}</span>`);
    if (p.slPrice > 0) orders.push(`<span class="sl">SL ${fmtPrice(p.slPrice)}</span>`);
    const trail = trailingStopPrice(s, p);
    if (trail != null) orders.push(`<span class="trail">🛑 Trail ${fmtPrice(trail)}</span>`);
    const ordEl = row.querySelector('.pos-orders');
    const ordHtml = orders.join(' · ');
    if (ordEl.innerHTML !== ordHtml) ordEl.innerHTML = ordHtml;
    const lockTicks = diamondLockTicks(s, p);
    const halfBtn = row.querySelector('button[data-half]');
    if (halfBtn) {
      halfBtn.disabled = lockTicks > 0;
      halfBtn.classList.toggle('locked-dh', lockTicks > 0);
      halfBtn.title = lockTicks > 0 ? `Diamond Hands: locked for ${lockTicks} more tick${lockTicks === 1 ? '' : 's'}` : 'Close 50% of position';
    }
    const flipBtn = row.querySelector('button[data-flip]');
    const toShort = p.side === 'long';
    const estProceeds = Math.max(0, v - p.qty * price * feeRate(s, p.side));
    let flipErr = '';
    if (toShort && shortBanned(s)) flipErr = 'Short selling is banned this boss week';
    else if (toShort && !canShort(s)) flipErr = 'Unlock Short Selling in the skill tree';
    else if (!(estProceeds > 0)) flipErr = 'Not enough proceeds to flip';
    else if (lockTicks > 0) flipErr = `Diamond Hands: locked for ${lockTicks} more tick${lockTicks === 1 ? '' : 's'}`;
    flipBtn.disabled = !!flipErr;
    flipBtn.classList.toggle('locked-dh', lockTicks > 0);
    flipBtn.title = flipErr || `Flip to ${toShort ? 'SHORT' : 'LONG'}`;
    row.classList.toggle('danger', p.lev > 1 && v / p.margin < 0.6);
    const btn = row.querySelector('button[data-close]');
    if (btn) {
      btn.disabled = lockTicks > 0;
      btn.classList.toggle('locked-dh', lockTicks > 0);
      btn.textContent = lockTicks > 0 ? `💎 ${lockTicks}t` : 'Close';
      btn.title = lockTicks > 0 ? `Diamond Hands: cannot close a losing position for ${lockTicks} more tick${lockTicks === 1 ? '' : 's'}` : 'Close position';
    }
  }
}

function renderWhispers(s) {
  const panel = $('#whispers-panel');
  if (panel) panel.hidden = false;
  const insider = skill(s, 'insider');
  const rugdar = skill(s, 'rugdar');
  const hasTipster = boon(s, 'tipster') > 0;
  const hasWiretap = boon(s, 'wiretap') > 0;
  const hasIntel = insider > 0 || rugdar > 0 || hasTipster || hasWiretap;

  const tierEl = $('#whispers-tier');
  if (tierEl) {
    const parts = [];
    if (insider > 0) parts.push(`Insider ${toRoman(insider)}`);
    else if (hasWiretap || hasTipster) parts.push(hasWiretap ? 'Wiretap' : 'Tip Line');
    else parts.push(`Public (~${PUBLIC_LEAD}t)`);
    if (rugdar > 0) parts.push('📡 Rug-dar');
    tierEl.textContent = parts.join(' · ');
    tierEl.className = 'whispers-tier' + (rugdar > 0 ? ' rugdar' : (insider > 0 || hasTipster || hasWiretap) ? ' insider' : '');
  }

  const ws = visibleWhispers(s);
  $('#whispers').innerHTML = ws.length
    ? ws.map(e => {
      const left = Math.max(0, e.fireAt - s.t);
      const rawSecs = (left * TICK_MS) / Math.max(1, G.speed) / 1000;
      const secs = rawSecs < 2 ? rawSecs.toFixed(1) : rawSecs.toFixed(0);
      const tier = whisperTier(s, e);
      const dir = whisperDirection(e);
      const badges = [];
      if (tier === 'rugdar') badges.push('<span class="w-badge rugdar">📡 RUG-DAR</span>');
      else if (tier === 'public') badges.push('<span class="w-badge public">📢 CHATTER</span>');
      if (insider >= 2 || hasSourceIntel(s)) {
        const rel = confLabel(e.conf);
        badges.push(`<span class="w-badge ${rel}">${rel}</span>`);
        if (dir === 'bull') badges.push('<span class="w-badge bull">📈 BULL</span>');
        else if (dir === 'bear') badges.push('<span class="w-badge bear">📉 BEAR</span>');
        else if (dir === 'rug') badges.push('<span class="w-badge rug">💀 RUG?</span>');
      }
      if (insider >= 3) {
        badges.push(`<span class="w-badge">${Math.round(e.conf * 100)}% sure</span>`);
        badges.push(e.fake ? '<span class="w-badge tilt-fake">🎭 LIKELY FAKE</span>' : '<span class="w-badge tilt-real">✅ LIKELY REAL</span>');
      }
      const peers = insider >= 1 ? whisperSpilloverTargets(s, e) : [];
      const spilloverHtml = peers.length
        ? `<div class="spillover">Spillover:${peers.map(sym => `<span class="peer-chip" data-peer-sym="${esc(sym)}" title="Click to view $${esc(sym)}">$${esc(sym)}</span>`).join('')}</div>`
        : '';
      const tiltCls = insider >= 3 ? (e.fake ? ' tilt-fake' : ' tilt-real') : '';
      const rugCls = tier === 'rugdar' ? 'rug rugdar' : e.type === 'rug' ? 'rug' : '';
      const badgeRow = badges.length ? `<div class="whisper-tags">${badges.join('')}</div>` : '';
      return `<div class="whisper ${rugCls} ${tier}${tiltCls}${e.sym ? ' clickable' : ''}"${e.sym ? ` data-sym="${e.sym}" title="Click to trade $${e.sym}"` : ''}><b>in ~${secs}s:</b> ${esc(e.text)}${badgeRow}${spilloverHtml}<div class="who">${sourceLabel(s, e.src)}${e.sym ? ` · <span class="sym-jump">$${e.sym} ↗</span>` : ''}</div></div>`;
    }).join('')
    : `<div class="empty">${hasIntel ? 'Your sources are quiet…' : 'Listening for breaking chatter…'}</div>`;
  syncSourceTipAfterRender('#whispers', ws);
}

function renderNews(s) {
  const top = s.news[0];
  const recSum = Object.values(s.sources || {}).reduce((n, r) => n + (r.right || 0) + (r.wrong || 0), 0);
  const intelKey = `${hasSourceIntel(s) ? 1 : 0}|${fakeShift(s).toFixed(4)}`;
  const key = (top ? `${top.t}|${top.text}|${s.news.length}` : 'empty') + `|${recSum}|${intelKey}`;
  if (key === newsKey) return;
  const fresh = newsKey !== '';
  newsKey = key;
  const items = s.news.slice(0, 14);
  $('#news').innerHTML = items.map((n, i) => `
    <div class="news ${n.tone}${fresh && i === 0 ? ' fresh' : ''}${n.sym ? ' clickable' : ''}"${n.sym ? ` data-sym="${n.sym}" title="Click to view $${n.sym}"` : ''}>
      <div class="when">Day ${Math.floor(n.t / TICKS_PER_DAY) + 1}${n.sym ? ' · $' + n.sym : ''}${n.src ? ` · <span class="who">${sourceLabel(s, n.src)}</span>` : ''}</div>
      ${esc(n.text)}
    </div>`).join('') || '<div class="empty">Waiting for something stupid to happen…</div>';
  syncSourceTipAfterRender('#news', items);
}

// "🧐 Dr. Penelope Quant ~88% (4✓ 1✗)": who said it, accuracy when unlocked, and how often they've been right this run.
function sourceLabel(s, id) {
  const src = SOURCES[id];
  if (!src) return '';
  const { right, wrong } = sourceRecord(s, id);
  const rec = id !== 'boss' && right + wrong ? ` (${right}✓ ${wrong}✗)` : '';
  const acc = sourceAccuracy(s, id);
  const accTag = acc !== null ? ` ~${Math.round(acc * 100)}%` : '';
  return `<span class="src-badge" data-src="${esc(id)}" tabindex="0" role="button">${src.icon} ${esc(src.name)}${accTag}${rec}</span>`;
}

function syncSourceTipAfterRender(panelId, items) {
  if (!activeSourceTip || activeSourceTip.panelId !== panelId) return;
  const panel = $(panelId);
  const { id, sym, pinned, anchorEl } = activeSourceTip;
  const hasSrc = items.some(item => item.src === id && (!sym || item.sym === sym));
  if (!hasSrc) {
    if (!pinned) hideSourceTip(true);
    return;
  }
  if (anchorEl && anchorEl.isConnected) return;
  let hoveredEl = null;
  let hoverSupported = false;
  if (typeof panel?.querySelector === 'function') {
    try {
      hoveredEl = (sym && panel.querySelector(`[data-sym="${sym}"] .src-badge[data-src="${id}"]:hover`))
        || panel.querySelector(`.src-badge[data-src="${id}"]:hover`)
        || (sym && panel.querySelector(`[data-sym="${sym}"] .src-badge[data-src="${id}"]:focus`))
        || panel.querySelector(`.src-badge[data-src="${id}"]:focus`);
      hoverSupported = true;
    } catch {}
  }
  if (hoveredEl) {
    activeSourceTip.anchorEl = hoveredEl;
    activeSourceTip.anchorRect = hoveredEl.getBoundingClientRect();
    return;
  }
  if (!pinned && hoverSupported) {
    hideSourceTip(true);
    return;
  }
  let fallbackEl = null;
  try {
    fallbackEl = (sym && panel?.querySelector?.(`[data-sym="${sym}"] .src-badge[data-src="${id}"]`))
      || panel?.querySelector?.(`.src-badge[data-src="${id}"]`);
  } catch {}
  if (fallbackEl) {
    activeSourceTip.anchorEl = fallbackEl;
    activeSourceTip.anchorRect = fallbackEl.getBoundingClientRect();
  }
}

function paintSourceTip(s) {
  const tip = $('#source-tip');
  if (!tip || !activeSourceTip || !s) return;
  const src = SOURCES[activeSourceTip.id];
  if (!src) { hideSourceTip(true); return; }
  if (activeSourceTip.anchorEl?.isConnected) {
    activeSourceTip.anchorRect = activeSourceTip.anchorEl.getBoundingClientRect();
  }
  const { right, wrong } = sourceRecord(s, activeSourceTip.id);
  const total = right + wrong;
  const acc = sourceAccuracy(s, activeSourceTip.id);
  const runRate = total > 0 ? `${Math.round((right / total) * 100)}% (${right}✓ / ${wrong}✗)` : 'No resolved calls yet';
  const intelLine = acc !== null ? ` · Est. true rate ~${Math.round(acc * 100)}%` : '';
  tip.innerHTML = `
    <div class="src-tip-head"><b>${src.icon} ${esc(src.name)}</b></div>
    <div class="src-tip-bio">${esc(src.bio)}</div>
    <div class="src-tip-stats">This run: <b>${esc(runRate)}</b>${esc(intelLine)}</div>`;
  tip.classList.toggle('pinned', !!activeSourceTip.pinned);
  tip.hidden = false;
  const r = activeSourceTip.anchorRect;
  const tipW = tip.offsetWidth || 260;
  const tipH = tip.offsetHeight || 88;
  const left = Math.max(8, Math.min(window.innerWidth - tipW - 8, r.left));
  const top = r.top - tipH - 8 >= 8 ? r.top - tipH - 8 : Math.min(window.innerHeight - tipH - 8, r.bottom + 8);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function showSourceTip(el, pinned = false, panelId = null) {
  const id = el?.dataset?.src;
  if (!id || !SOURCES[id] || !G.s) return;
  const resolvedPanel = panelId || (el.closest?.('#whispers') ? '#whispers' : el.closest?.('#news') ? '#news' : null);
  const sym = el.closest?.('[data-sym]')?.dataset?.sym || '';
  activeSourceTip = { id, panelId: resolvedPanel, sym, anchorEl: el, anchorRect: el.getBoundingClientRect(), pinned };
  paintSourceTip(G.s);
}

function hideSourceTip(force = false) {
  if (!activeSourceTip) return;
  if (activeSourceTip.pinned && !force) return;
  activeSourceTip = null;
  const tip = $('#source-tip');
  if (tip) tip.hidden = true;
}

function togglePinnedSourceTip(el, panelId = null) {
  const id = el?.dataset?.src;
  if (!id) return;
  if (activeSourceTip?.pinned && activeSourceTip.id === id) hideSourceTip(true);
  else showSourceTip(el, true, panelId);
}

function renderTape(s) {
  $('#tape-inner').innerHTML = s.assets.map(a => {
    const c = a.price / a.dayOpen - 1;
    return `<span>$${a.sym} ${fmtPrice(a.price)} <span class="${c >= 0 ? 'up' : 'down'}">${fmtPct(c)}</span></span>`;
  }).join('') + `<span class="gold">★ STOCK SLOP — NOT FINANCIAL ADVICE — LITERALLY NONE OF THIS IS ADVICE ★</span>`;
}

// =====================================================================
// toasts & juice
// =====================================================================
function showToast(msg, tone) {
  const box = $('#toasts');
  const t = document.createElement('div');
  t.className = `toast ${tone}`;
  t.textContent = msg;
  box.appendChild(t);
  while (box.children.length > 6) box.firstChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 3800);
}

function showSynergyReceipt(summary) {
  if (!summary || !summary.items || summary.items.length === 0) return;
  const box = $('#toasts');
  if (!box) return;
  const finalPnl = summary.finalPnl ?? summary.net ?? 0;
  const sideLabel = String(summary.side || '').toUpperCase();
  const pills = summary.items.map(it => {
    const pctStr = Number.isFinite(it.pct) && it.pct !== 0 ? `${it.pct > 0 ? '+' : ''}${Math.round(it.pct * 100)}%` : '';
    const amtStr = Number.isFinite(it.amt) ? fmtMoney(it.amt, { sign: true }) : '';
    const cls = (it.amt ?? it.pct ?? 0) >= 0 ? 'pos' : 'neg';
    return `<span class="syn-pill ${cls}">${it.icon ? `${esc(it.icon)} ` : ''}${esc(it.name)} <b>${esc(pctStr || amtStr)}${pctStr && amtStr ? ` (${esc(amtStr)})` : ''}</b></span>`;
  }).join('');
  const t = document.createElement('div');
  t.className = `toast synergy ${finalPnl >= 0 ? 'good' : 'bad'}`;
  t.innerHTML = `
    <div class="syn-head">
      <b>⚡ ${esc(summary.sym)} ${esc(sideLabel)} ${Number(summary.lev) || 1}x</b>
      <span>Base ${esc(fmtMoney(summary.basePnl, { sign: true }))}</span>
    </div>
    <div class="syn-pills">${pills}</div>
    <div class="syn-total">
      <span>Final${summary.payout != null ? ` · Payout ${esc(fmtMoney(summary.payout))}` : ''}</span>
      <b class="${finalPnl >= 0 ? 'up' : 'down'}">${esc(fmtMoney(finalPnl, { sign: true }))}</b>
    </div>`;
  box.appendChild(t);
  while (box.children.length > 6) box.firstChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 5500);
}

function showComms({ face, name, text, key }) {
  const box = $('#comms');
  const el = document.createElement('div');
  el.className = `comm ${key === 'strike' ? 'strike' : key === 'paid' ? 'paid' : ''}`;
  el.innerHTML = `<div class="face">${face}</div><div><div class="who">${esc(name)}</div><div class="txt">${esc(text)}</div></div>`;
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 450); }, 7500);
}

function pulseBody(cls, ms) {
  try {
    const mm = (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia.bind(window))
      || (typeof globalThis !== 'undefined' && typeof globalThis.matchMedia === 'function' && globalThis.matchMedia.bind(globalThis));
    if (mm?.('(prefers-reduced-motion: reduce)')?.matches) return;
  } catch {}
  document.body.classList.remove(cls);
  void document.body.offsetWidth; // restart animation
  document.body.classList.add(cls);
  setTimeout(() => document.body.classList.remove(cls), ms);
}

// =====================================================================
// modals
// =====================================================================
let modalData = null;
const NON_CLOSABLE = new Set(['gameOver', 'victory', 'boon', 'encounter']);
const isClosable = () => !NON_CLOSABLE.has(G.modal) && !(G.modal === 'legacy' && G.s.over);

export function openModal(name, data = null) {
  clearCasinoTimers();
  hideSourceTip(true);
  const ptip = $('#chart-pin-tip');
  if (ptip) ptip.hidden = true;
  abandonArmed = false;
  restartArmed = false;
  G.modal = name;
  modalData = data;
  $('#modal-root').hidden = false;
  renderModal();
  if (name === 'daily') loadBoard(dailyDate());
  else if (name === 'gameOver' && G.s.dailyRun) loadBoard(G.s.dailyRun);
}

async function loadBoard(date) {
  const modal = G.modal;
  const data = (modalData ||= {});
  data.loading = true;
  try { data.board = await fetchBoard(date); data.err = null; } catch { data.err = 'Leaderboard unavailable right now.'; }
  data.loading = false;
  if (G.modal === modal && modalData === data) renderModal();
}

export function closeModal() {
  clearCasinoTimers();
  abandonArmed = false;
  restartArmed = false;
  G.modal = null;
  modalData = null;
  $('#modal-root').hidden = true;
  render();
}

function renderModal() {
  abandonArmed = false;
  restartArmed = false;
  const fn = MODALS[G.modal];
  if (!fn) return;
  const modalEl = $('#modal');
  modalEl.classList.toggle('compact', G.modal === 'pause');
  const closeBtn = isClosable() ? '<button class="x" data-act="close">✕</button>' : '';
  modalEl.innerHTML = closeBtn + fn(G.s, modalData);
}

const pips = (rank, max) => '●'.repeat(rank) + '○'.repeat(max - rank);

const MODALS = {
  pause(s) {
    const muted = isMuted();
    const volPct = Math.round(getVolume() * 100);
    const sfxOn = isSfxEnabled();
    const clicksOn = isUiClicksEnabled();
    const speeds = [
      { v: 0, label: '❚❚ Paused' },
      { v: 1, label: '1x' },
      { v: 2, label: '2x' },
      { v: 4, label: '4x' },
    ];
    return `
      <h1>⏸ Game Menu</h1>
      <div class="pause-status">Market paused · Day ${day(s)} · Act ${s.actIdx + 1}/${ACTS.length} · Cash <b class="up">${fmtMoney(s.cash)}</b> · Debt <b class="down">${fmtMoney(s.debt)}</b></div>

      <div class="pause-section">
        <h3>Playback</h3>
        <div class="pause-speed">
          ${speeds.map(sp => `<button class="btn${G.speed === sp.v ? ' on' : ''}" data-act="menu-speed" data-speed="${sp.v}">${sp.label}</button>`).join('')}
        </div>
        <button class="btn primary" data-act="resume">${G.speed === 0 ? '▶ Resume Market' : '▶ Resume Game'}</button>
      </div>

      <div class="pause-section">
        <h3>Sound Options</h3>
        <div class="opt-row">
          <div class="opt-label"><b>Master Sound</b><small>Mute or unmute all audio</small></div>
          <button class="btn opt-toggle ${muted ? 'off' : 'on'}" data-act="toggle-mute">${muted ? '🔇 Muted' : '🔊 On'}</button>
        </div>
        <div class="opt-row">
          <div class="opt-label"><b>Master Volume</b><small>Scales effects and UI clicks</small></div>
          <div class="opt-slider-wrap">
            <input type="range" id="opt-volume" min="0" max="100" step="5" value="${volPct}" aria-label="Master Volume" />
            <span class="opt-vol-val" id="opt-volume-val">${volPct}%</span>
          </div>
        </div>
        <div class="opt-row">
          <div class="opt-label"><b>Sound Effects</b><small>Trades, wins, rugs, boss cues</small></div>
          <button class="btn opt-toggle ${sfxOn ? 'on' : 'off'}" data-act="toggle-sfx">${sfxOn ? 'On' : 'Off'}</button>
        </div>
        <div class="opt-row">
          <div class="opt-label"><b>UI Clicks</b><small>Subtle button press ticks</small></div>
          <button class="btn opt-toggle ${clicksOn ? 'on' : 'off'}" data-act="toggle-clicks">${clicksOn ? 'On' : 'Off'}</button>
        </div>
        <div class="row">
          <button class="btn" data-act="test-sound">🔔 Test Sound</button>
        </div>
      </div>

      <div class="pause-section">
        <h3>Run</h3>
        <div class="pause-actions">
          <button class="btn danger" data-act="restart">↻ Restart Game</button>
          <div class="pause-actions-row">
            ${!s.over && s.t > 0 ? `<button class="btn" data-act="open" data-modal="legacy">👑 Legacy (+${legacyForRun(s)} ✦)</button>` : ''}
            <button class="btn" data-act="open" data-modal="help">❓ How to play</button>
          </div>
        </div>
      </div>`;
  },

  intro(s) {
    const a = act(s);
    const picker = !s.dailyRun && s.t === 0 ? `
      <h3>Choose your trader archetype</h3>
      <div class="arch-grid">
        ${ARCHETYPES.map(ar => {
          const active = ar.id === s.archetype;
          return `<button class="arch-card${active ? ' on' : ''}" data-act="archetype" data-id="${ar.id}" aria-pressed="${active}">
            <div class="arch-head"><span class="ic">${ar.icon}</span><span class="nm">${esc(ar.name)}</span></div>
            <div class="arch-kit">${esc(ar.startDesc)}</div>
            <div class="arch-perk up">+ ${esc(ar.perkDesc)}</div>
            <div class="arch-flaw down">− ${esc(ar.flawDesc)}</div>
          </button>`;
        }).join('')}
      </div>` : '';
    return `
      <div class="shark-head"><div class="shark-face">${a.face}</div>
      <div><h1>${esc(a.title)}</h1><p class="lead">${esc(a.intro)}</p></div></div>
      ${picker}
      ${runBanner(s)}
      <div class="kv intro-kv">
        <div><label>Starting cash</label><b class="up">${fmtMoney(s.cash)}</b></div>
        <div><label>Starting debt</label><b class="down">${fmtMoney(s.debt)}</b></div>
        <div><label>Weekly due (${weekDays(s)}d)</label><b class="gold">${fmtMoney(s.weeklyDue)}</b></div>
        <div><label>Max strikes</label><b>${s.maxStrikes} ☠</b></div>
      </div>
      <p>Every <b>${weekDays(s)} days</b> you owe a payment of <b class="gold">${fmtMoney(s.weeklyDue)}</b>. Interest grows the debt <b>daily</b>.
      Miss a payment and you get a strike (☠). <b>${s.maxStrikes} strikes</b> and it's over.</p>
      <p>Pay off the whole debt to reach the next act. Trade, level up, buy skills, and maybe sell an organ.</p>
      <div class="row"><button class="btn primary" data-act="close">LET'S GAMBLE 🎲</button>
      <button class="btn" data-act="open" data-modal="help">How to play</button>
      ${!s.dailyRun && s.t === 0 ? `<button class="btn" data-act="toggle-mods" data-on="${G.meta.modifiersOff ? 1 : 0}">${G.meta.modifiersOff ? '🎲 Roll a modifier' : 'Play without a modifier'}</button>` : ''}
      ${!s.dailyRun && s.t === 0 && !G.meta.dailies[dailyDate()] ? '<button class="btn" data-act="open" data-modal="daily">📅 Play today\'s Daily instead</button>' : ''}</div>`;
  },

  help() {
    return `
      <h1>How to (not) play</h1>
      <h3>The market</h3>
      <p>Prices move on every tick. One in-game day is ~24 seconds at 1x. Headlines in the <b>Newswire</b> start pumps, dumps, moonshots and,
      for memecoins, <b>rug pulls</b> (−90% instantly). Pick an asset, set your margin and leverage, then go <b class="up">LONG</b> (bet up) or
      <b class="down">SHORT</b> (bet down, unlock in skills).</p>
      <p>With leverage, a move against you of 1/leverage wipes your margin (<b>liquidation</b>). At 25x, that's a 4% move.</p>
      <p><b>Sectors move together.</b> Industrial, Tech, Finance, Crypto and Meme assets share part of their noise, and big news about one asset nudges its sector peers.
      The <b>mood</b> chip on the market panel (calm, euphoria, panic) changes volatility for everything at once.</p>
      <p><b>Public Chatter &amp; Insider Whispers:</b> Named-source asset rumors appear briefly in <b>Whispers</b> (~6 ticks / ~2.4s) for everyone before hitting the tape. <b>Insider Whispers</b> adds massive lead time (+10t / +18t / +26t) plus sector spillover targets, reliability &amp; direction badges, and exact confidence &amp; fake/real tilt. <b>Rug-dar</b> warns 25+ ticks before memecoin rugs. Open a trade on a visible rumor to earn <b>Source Read XP</b> for riding real calls or fading fake ones.</p>
      <p><b>Chart Pins &amp; Regime Badge:</b> Event pins along the price line mark real moves (🚀 moon, ▲ pump, ▼ dump, 💀 rug, 📣 shill, ⚠️ boss) — hover any pin for details. The chart header badge shows active momentum or rug risk (enhanced by <b>Chart Astrology</b>).</p>
      <h3>The debt</h3>
      <p>Your creditor adds interest every day and wants a weekly payment. You can pay early and in any amount from the <b>Loan Shark</b> screen.
      If you can't pay when the deadline hits, they take all your cash, add a penalty, and you get a strike.</p>
      <p>Pay off the whole debt to move to the next act. It has a bigger creditor, a bigger loan and wilder assets. There are 5 acts. Clear them all to win.</p>
      <h3>Progression</h3>
      <p>You earn <b>XP</b> from trades, profits, payments, and from getting liquidated (it teaches you a lot). Each level gives a <b>skill point</b>.
      When a run ends you earn <b>Legacy</b>, which buys permanent perks for future runs.</p>
      <h3>Boons, modifiers and boss weeks</h3>
      <p>Runs can roll one <b>modifier</b> (a twist like "Eternal Bull" or "Fake News Era"). It is optional: switch it off on the intro screen and the game remembers (the Daily always uses its modifier). Each time you make a payment you pick <b>1 of 3 boons</b>
      that last for the run. Clearing an act or beating a boss week offers better ones.</p>
      <p>Every Act has a mandatory <b>boss week</b> climax: it triggers automatically by Week 3, when you pay debt down to &le;30% of the Act's starting debt, or when you attempt a full payoff (Creditor Final Stand lock).
      The Boss Banner tracks the live script timeline (Insider II+ reveals exact asset targets early). Survive the Boss Week deadline or pay off the remaining debt during Boss Week to defeat the boss for bonus XP, a Trophy, and a better Boon draft.</p>
      <p>Rumors come from <b>named sources</b>. Each has a track record this run (✓ right / ✗ wrong). Hover or click any source name in Whispers or Newswire to see their bio and live accuracy. Some are reliable. Some are Chad.</p>
      <h3>Daily run</h3>
      <p>Everybody gets the same seed each day (UTC): same market, archetype, modifier, boss targets and boon offers. Legacy perks are disabled so everyone starts on equal footing. One attempt per day. Your score is your <b>peak net worth</b>, ranked on the daily leaderboard.</p>
      <h3>Active trading &amp; controls</h3>
      <p>Use <b>TP / SL</b> presets before opening a position to set automatic Take-Profit and Stop-Loss levels (shown on the chart alongside Entry, Liq/Bail, and any armed Trailing Stop).
      On open positions, click <b>½</b> to close 50% and lock in partial gains, or <b>⇄</b> to close and immediately flip to the opposite side at legal leverage.</p>
      <div class="help-keys">
        <span><kbd>↑</kbd> <kbd>↓</kbd> / <kbd>[</kbd> <kbd>]</kbd></span><span>Cycle market assets</span>
        <span><kbd>F</kbd></span><span>Focus margin amount box</span>
        <span><kbd>Q</kbd> <kbd>W</kbd> <kbd>E</kbd> <kbd>R</kbd></span><span>Set margin to 10% / 25% / 50% / MAX</span>
        <span><kbd>A</kbd> / <kbd>D</kbd></span><span>Step leverage down / up</span>
        <span><kbd>B</kbd> / <kbd>L</kbd></span><span>Open Long (<kbd>Enter</kbd> in amount box)</span>
        <span><kbd>S</kbd></span><span>Open Short (<kbd>Shift</kbd>+<kbd>Enter</kbd> in amount box)</span>
        <span><kbd>X</kbd> / <kbd>Shift</kbd>+<kbd>X</kbd></span><span>Close selected asset position / Close all</span>
        <span><kbd>Space</kbd> / <kbd>1</kbd> <kbd>2</kbd> <kbd>4</kbd></span><span>Pause &amp; game speed</span>
        <span><kbd>Esc</kbd></span><span>Open Game Menu / close modal / exit input</span>
      </div>
      <p class="muted">Click any whisper, news item, or position to jump to its chart. Opening any menu pauses the market.</p>
      <div class="row"><button class="btn primary" data-act="close">Got it</button></div>`;
  },

  skills(s) {
    const branches = ['Degen', 'Intel', 'Hustle'];
    return `
      <h1>Skill Tree</h1>
      <div class="sp-count">Skill points: <b>${s.skillPoints}</b> · <span class="muted">Act ${s.actIdx + 1} · Higher tiers unlock as you clear acts</span></div>
      <div class="branches">
        ${branches.map(br => `
          <div class="branch"><h3>${br}</h3>
            ${SKILLS.filter(sk => sk.branch === br).map(sk => {
              const st = skillStatus(s, sk);
              const now = st.rank ? `<div class="now">Now: ${esc(sk.ranks[st.rank - 1])}</div>` : '';
              const next = st.state === 'maxed' ? '' : `<div>Next: ${esc(sk.ranks[st.rank])}</div>`;
              const btn = st.state === 'maxed' ? '<button class="btn" disabled>MAXED</button>'
                : st.state === 'locked' ? `<button class="btn" disabled>🔒 ${esc(st.why)}</button>`
                : `<button class="btn ${st.state === 'buyable' ? 'primary' : ''}" data-act="skill" data-id="${sk.id}" ${st.state === 'buyable' ? '' : 'disabled'}>Buy ${toRoman(st.rank + 1)} · ${st.cost} SP</button>`;
              return `<div class="skill ${st.state}">
                <div class="name"><span>${sk.icon} ${esc(sk.name)}</span><span class="pips">${pips(st.rank, st.max)}</span></div>
                <div class="desc">${now}${next}</div>${btn}</div>`;
            }).join('')}
          </div>`).join('')}
      </div>`;
  },

  shark(s) {
    const a = act(s);
    const due = dueRemaining(s);
    const pay = Math.min(s.cash, s.debt);
    const pd = paydayAmount(s);
    const boss = bossDef(s);
    const floor = finalStandFloor(s);
    const climax = bossClimaxThreshold(s);
    const gateBox = boss
      ? `<div class="boss-gate-box active"><b>⚠ FINAL SHOWDOWN ACTIVE: ${esc(boss.name)}</b><div>Pay off your remaining <b>${fmtMoney(s.debt)}</b> debt now to defeat ${esc(a.creditor)} and claim Boss Victory rewards!</div></div>`
      : floor > 0
        ? `<div class="boss-gate-box"><b>⚠ Boss Showdown Gate</b><div>Pay down to <b>${fmtMoney(climax)}</b> (30% of act debt) to trigger <b>${esc(a.creditor)}'s Final Showdown</b>! Attempting a full payoff clamps debt at <b>${fmtMoney(floor)}</b> to start Boss Week.</div></div>`
        : '';
    const hitsFloor = floor > 0 && pay > 0 && s.debt - pay <= 0.01;
    const clampedPay = hitsFloor ? Math.max(0, s.debt - floor) : pay;
    const payAllLabel = hitsFloor
      ? (clampedPay > 0 ? `Pay ${fmtMoney(clampedPay)} → Trigger Boss` : 'Trigger Boss Showdown')
      : boss && pay >= s.debt - 0.01 && pay > 0
        ? `Pay ALL & Beat Boss (${fmtMoney(pay)})`
        : `Pay ALL cash (${fmtMoney(pay)})`;
    return `
      <div class="shark-head"><div class="shark-face">${a.face}</div>
        <div><h1>${esc(a.title)}</h1><p class="lead">"${esc(idleLine(s))}"</p></div></div>
      ${a.passive ? `<div class="passive-box"><b>Act ${s.actIdx + 1} Rule · ${esc(a.passive.name)}:</b> ${esc(a.passive.desc)}</div>` : ''}
      ${gateBox}
      <div class="kv">
        <div><label>Total debt</label><b class="down">${fmtMoney(s.debt)}</b></div>
        <div><label>Interest / day</label><b>${(interestRate(s) * 100).toFixed(2)}%</b></div>
        <div><label>Due this week</label><b class="${due > 0 ? 'gold' : 'up'}">${due > 0 ? fmtMoney(due) : 'PAID ✓'}</b></div>
        <div><label>Deadline</label><b>${daysUntilDeadline(s).toFixed(1)} days</b></div>
      </div>
      <h3>Make a payment · you have ${fmtMoney(s.cash)}</h3>
      <div class="row">
        <button class="btn primary" data-act="pay" data-amt="${due}" ${due > 0 && s.cash >= due ? '' : 'disabled'}>Pay weekly due</button>
        <button class="btn" data-act="pay" data-amt="${pay / 2}" ${pay > 0 ? '' : 'disabled'}>Pay 50% of cash</button>
        <button class="btn" data-act="pay" data-amt="${pay}" ${pay > 0 ? '' : 'disabled'}>${payAllLabel}</button>
        <input type="number" id="pay-custom" min="0" step="any" placeholder="custom $" />
        <button class="btn" data-act="pay-custom">Pay</button>
      </div>
      <div class="muted" id="shark-interest-hint" style="margin-top:6px">${sharkInterestHint(s, due > 0 ? due : pay)}</div>
      ${skill(s, 'extension') ? `<div class="row" style="margin-top:8px"><button class="btn" data-act="extend" ${s.extensionUsed ? 'disabled' : ''}>🗓️ "I get paid Friday" (+2 days${s.extensionUsed ? ', used this week' : ''})</button></div>` : ''}
      <h3>Desperate measures</h3>
      <div class="row"><button class="btn danger" data-act="payday" ${s.daily.payday ? 'disabled' : ''}>💸 Payday loan: +${fmtMoney(pd)} cash / +${fmtMoney(pd * paydayDebtMul(s))} debt${isShameless(s) ? ' (Shameless -10% vig)' : ''} ${s.daily.payday ? '(once per day)' : ''}</button></div>
      <h3>Pawn shop <span class="muted" style="font-weight:400;text-transform:none">(persists across acts · buy back at 1.5× current act value)</span></h3>
      <div class="pawn">
        ${PAWNABLES.map(p => {
          const isPawned = !!s.pawned?.[p.id];
          const val = p.value > 0 ? p.value * 1000 * scale(s) : 0;
          const bbCost = buyBackCost(s, p.id);
          return `<div class="pawn-card${isPawned ? ' pawned' : ''}">
            <div class="pawn-head"><b>${p.icon} ${esc(p.name)}</b><span class="pawn-val">${val > 0 ? fmtMoney(val) : '$0'}</span></div>
            <div class="pawn-flavor">${esc(p.flavor)}</div>
            ${p.curse ? `<div class="pawn-curse">⚠ ${esc(p.curse)}</div>` : ''}
            ${p.passive ? `<div class="pawn-passive">★ ${esc(p.passive)}</div>` : ''}
            ${!isPawned
              ? `<button class="btn" data-act="pawn" data-id="${p.id}">Pawn${val > 0 ? ` (+${fmtMoney(val)})` : ' (+60 XP)'}</button>`
              : p.value > 0
                ? `<button class="btn" data-act="pawn-buyback" data-id="${p.id}" ${s.cash >= bbCost ? '' : 'disabled'}>Buy back · ${fmtMoney(bbCost)}</button>`
                : '<div class="pawn-locked">✓ Shameless active (permanent)</div>'}
          </div>`;
        }).join('')}
      </div>`;
  },

  casino(s, d) {
    const stake = d?.stake ?? Math.min(Math.round(100 * scale(s)), Math.floor(s.cash));
    const reels = d?.reels ?? ['7️⃣', '7️⃣', '7️⃣'];
    const freeAmt = houseSpinStake(s);
    const boostLine = boon(s, 'highroller')
      ? `<p class="gold">🎲 Comp'd High Roller active · next winning trade boost: <b>+${Math.round((s.casinoBoost || 0) * 100)}%</b> (max +50%)</p>`
      : '';
    return `
      <h1>🎰 The Slop Machine</h1>
      <p class="muted">The market is too slow for you? Cash: <b class="gold">${fmtMoney(s.cash)}</b>${skill(s, 'luck') ? ` · 🧦 Lucky Socks ${toRoman(skill(s, 'luck'))} active` : ''}</p>
      ${boostLine}
      <div class="row"><label>Stake $</label><input type="number" id="stake" min="0" step="any" value="${stake}" />
        <button class="btn" data-act="stake" data-mul="0.5">½</button>
        <button class="btn" data-act="stake" data-mul="2">2×</button>
        <button class="btn" data-act="stake" data-mul="max">ALL IN</button></div>
      <div class="casino">
        <div>
          <div class="reels" id="reels">${reels.map(r => `<div class="reel">${r}</div>`).join('')}</div>
          <div class="result" id="slot-result">${d?.slotMsg ?? '&nbsp;'}</div>
          <div class="row" style="justify-content:center;margin-top:10px">
            <button class="btn primary" data-act="spin">PULL THE LEVER</button>
            ${freeAmt > 0 ? `<button class="btn" data-act="house-spin" ${canHouseSpin(s) ? '' : 'disabled'}>🎁 House Spin (${fmtMoney(freeAmt)}${canHouseSpin(s) ? '' : ', used'})</button>` : ''}
          </div>
          <p class="paytable">7️⃣7️⃣7️⃣ ×40 · 🚀🚀🚀 ×15 · 💎💎💎 ×8 · 🍒🍒🍒 ×5 · 🍋🍋🍋 ×4 · any pair ×${PAIR_PAY(s).toFixed(2)} · 💩💩💩 ×0 (and shame)<br />7️⃣7️⃣7️⃣ or 🚀🚀🚀 on a ≥${fmtMoney(strikeJackpotMin(s))} bet erases 1 strike.</p>
        </div>
        <div>
          <h3 style="margin-top:0">Double or nothing</h3>
          <div class="coin" id="coin">🪙</div>
          <div class="result" id="coin-result">${d?.coinMsg ?? '&nbsp;'}</div>
          <div class="row" style="justify-content:center"><button class="btn" data-act="flip" data-call="heads">Heads</button><button class="btn" data-act="flip" data-call="tails">Tails</button></div>
        </div>
      </div>`;
  },

  boon(s) {
    const offer = currentOffer(s);
    if (!offer) return '<h1>Nothing on offer</h1><div class="row"><button class="btn primary" data-act="close-force">OK</button></div>';
    const head = {
      week: ['💼 PAYMENT MADE', 'Pick one boon. It lasts for the whole run.'],
      boss: ['🏆 BOSS WEEK SURVIVED', 'The creditor is rattled. Pick a better boon.'],
      act: ['💰 DEBT CLEARED', 'A fresh start and a better boon. Pick one.'],
    }[offer.src];
    const ownedTags = ownedSynergyTags(s);
    const rr = rerollCost(s);
    const rerollBtn = rr.exhausted
      ? `<button class="btn" data-act="boon-reroll" disabled>🎲 Reroll Offer (${rr.max}/${rr.max} used)</button>`
      : rr.canCash
        ? `<button class="btn" data-act="boon-reroll">🎲 Reroll Offer · ${esc(fmtMoney(rr.cashCost))} <span class="muted">(${rr.max - rr.rerolls}/${rr.max} left)</span></button>`
        : `<button class="btn tab-btn" data-act="boon-reroll" title="Not enough cash — adds to debt">🎲 Put it on the tab (+${esc(fmtMoney(rr.tabCost))} debt) <span class="muted">(${rr.max - rr.rerolls}/${rr.max} left)</span></button>`;
    return `
      <h1>${head[0]}</h1>
      <p class="lead">${head[1]}${s.boonQueue.length > 1 ? ` <span class="muted">(${s.boonQueue.length - 1} more waiting)</span>` : ''}</p>
      <div class="boons">
        ${offer.ids.map(id => {
          const def = BOONS.find(b => b.id === id);
          const have = boon(s, id);
          const tags = def.tags || [];
          const matched = boonSynergies(s, def);
          const rarLabel = def.rarity === 'cursed' ? 'DARK POOL' : def.rarity;
          return `<button class="boon-card ${def.rarity}${matched.length ? ' has-synergy' : ''}" data-act="boon" data-id="${id}">
            <div class="boon-card-top">
              <span class="rar">${esc(rarLabel)}</span>
              ${matched.length ? '<span class="syn-badge">⚡ SYNERGY</span>' : ''}
            </div>
            <span class="ic">${def.icon}</span>
            <span class="nm">${esc(def.name)}</span>
            <span class="ds">${esc(def.desc)}</span>
            ${tags.length ? `<div class="boon-tags">${tags.map(t => `<span class="btag${ownedTags.has(t) ? ' match' : ''}">${esc(t)}</span>`).join('')}</div>` : ''}
            ${have ? `<span class="own">You have ×${have}</span>` : ''}</button>`;
        }).join('')}
      </div>
      <div class="row">${rerollBtn}<button class="btn" data-act="boon-skip">Pass (+75 XP)</button></div>`;
  },

  encounter(s) {
    const active = currentEncounter(s);
    if (!active) return '<h1>No encounter</h1><div class="row"><button class="btn primary" data-act="close-force">OK</button></div>';
    const def = ENCOUNTERS.find(e => e.id === active.id);
    const choices = encounterChoices(s, active);
    const prompt = typeof def.prompt === 'function' ? def.prompt(s, active) : def.prompt;
    return `
      <div class="shark-head"><div class="shark-face">${def.icon}</div>
        <div><div class="modal-tag">⚡ MID-WEEK DILEMMA</div>
        <h1>${esc(def.title)}</h1><p class="lead">${esc(prompt)}</p></div></div>
      ${s.encounterQueue.length > 1 ? `<p class="muted">${s.encounterQueue.length - 1} more dilemma waiting</p>` : ''}
      <div class="enc-choices">
        ${choices.map(c => `<button class="enc-choice${c.enabled ? '' : ' locked'}" data-act="enc-choose" data-id="${c.id}" ${c.enabled ? '' : 'disabled'}>
          <div class="enc-choice-head"><b>${esc(c.label)}</b>${c.enabled ? '' : `<span class="enc-req">🔒 ${esc(c.reason)}</span>`}</div>
          <div class="enc-good">+ ${esc(c.good)}</div>
          ${c.risk ? `<div class="enc-risk">− ${esc(c.risk)}</div>` : ''}
        </button>`).join('')}
      </div>`;
  },

  boss(s, d) {
    const def = d?.def || bossDef(s);
    if (!def) return '<h1>No boss</h1>';
    const rules = bossRuleLabels(def);
    const due = dueRemaining(s);
    const goalLine = due > 0
      ? `Make this week's payment (${fmtMoney(due)})`
      : `Weekly payment done ✓ — survive until Day ${s.deadlineDay}`;
    const tag = d?.fromPay ? '⚠ FINAL SHOWDOWN · TRIGGERED BY DEBT PAYDOWN' : '⚠ BOSS WEEK';
    return `
      <div class="shark-head"><div class="shark-face">${act(s).face}</div>
        <div><div class="modal-tag" style="border-color:var(--down);color:var(--down)">${tag}</div>
        <h1>${esc(def.name)}</h1><p class="lead">${esc(def.line)}</p></div></div>
      <div class="boss-banner">
        <b>${esc(def.blurb)}</b>
        ${rules.length ? `<div class="boss-rules" style="margin-top:8px">${rules.map(r => `<span class="boss-rule">${esc(r)}</span>`).join('')}</div>` : ''}
        <h3 style="margin-top:12px">Script timeline</h3>
        ${renderBossTimelineList(s, def)}
      </div>
      <p>${goalLine} OR pay off your remaining debt (${fmtMoney(s.debt)}) to beat it. You get bonus XP, a Trophy, and a better boon.</p>
      <div class="row"><button class="btn primary" data-act="close">Bring it on</button></div>`;
  },

  build(s) {
    const ar = archetype(s);
    const m = modifier(s);
    const passive = actPassive(s);
    const boss = bossDef(s);
    const bossRules = boss ? bossRuleLabels(boss) : [];
    const defeated = Array.isArray(s.stats?.bossesDefeated) ? s.stats.bossesDefeated : [];
    const owned = BOONS.filter(b => boon(s, b.id) > 0);
    const earnedMap = s.stats?.boonEarned || {};
    const maxEarned = Math.max(0, ...owned.map(b => earnedMap[b.id] || 0));
    return `
      <h1>🎒 This run</h1>
      ${s.dailyRun ? `<div class="modal-tag">📅 DAILY ${esc(s.dailyRun)}</div>` : ''}
      ${archBox(ar)}
      ${passive.name ? `<div class="passive-box"><b>${act(s).face} Act ${s.actIdx + 1} Rule · ${esc(passive.name)}</b><div class="muted">${esc(passive.desc)}</div></div>` : ''}
      ${m.id ? `<div class="modbox"><b>${m.icon} ${esc(m.name)}</b><div class="muted">${esc(m.desc)}</div></div>` : ''}
      ${boss ? `<div class="boss-banner">
        <b>⚠ BOSS WEEK: ${esc(boss.name)}</b>
        <div>${esc(boss.blurb)}</div>
        ${bossRules.length ? `<div class="boss-rules" style="margin-top:8px">${bossRules.map(r => `<span class="boss-rule">${esc(r)}</span>`).join('')}</div>` : ''}
        <h3 style="margin-top:10px">Live boss timeline</h3>
        ${renderBossTimelineList(s, boss)}
      </div>` : ''}
      <h3>Boss Trophies (${defeated.length}/${BOSSES.length})</h3>
      ${defeated.length
        ? `<div class="trophy-row">${defeated.map(i => `<span class="trophy-badge">${ACTS[i]?.face || '🏆'} Act ${i + 1}: ${esc(BOSSES[i]?.name || 'Boss')}</span>`).join('')}</div>`
        : '<p class="muted">None yet. Beat an Act\'s Boss Week to claim its trophy.</p>'}
      ${(() => {
        const pawnedList = PAWNABLES.filter(p => s.pawned?.[p.id]);
        const fxList = activeTempFx(s);
        if (!pawnedList.length && !fxList.length) return '';
        return `<h3>Active curses &amp; encounter effects</h3><div class="build-list">
          ${pawnedList.map(p => `<div class="build-item${p.curse ? ' cursed' : ''}">
            <div class="build-head"><b>${p.icon} ${esc(p.name)}</b></div>
            <small class="${p.curse ? 'down' : 'up'}">${esc(p.curse || p.passive || '')}</small>
          </div>`).join('')}
          ${fxList.map(fx => `<div class="build-item">
            <div class="build-head"><b>${fx.icon || '⚡'} ${esc(fx.label || fx.id)}</b></div>
            <small>${fx.daysLeft != null ? `${fx.daysLeft}d left` : fx.untilActClear ? 'Until act cleared' : fx.uses != null ? `${fx.uses} use left` : 'Rest of run'}</small>
          </div>`).join('')}
        </div>`;
      })()}
      <h3>Boons (${owned.reduce((n, b) => n + boon(s, b.id), 0)})</h3>
      ${owned.length ? `<div class="build-list">${owned.map(b => {
        const cnt = boon(s, b.id);
        const earned = earnedMap[b.id] || 0;
        const isTop = maxEarned > 0 && Math.abs(earned - maxEarned) < 1e-6;
        const cursed = b.rarity === 'cursed';
        return `<div class="build-item${cursed ? ' cursed' : ''}">
          <div class="build-head">
            <b>${b.icon} ${esc(b.name)}${cnt > 1 ? ` ×${cnt}` : ''}</b>
            <span class="build-badges">
              ${cursed ? '<span class="dark-pill">DARK POOL</span>' : ''}
              ${Math.abs(earned) >= 0.005 ? `<span class="boon-mvp ${earned >= 0 ? 'up' : 'down'}${isTop ? ' top' : ''}">${isTop ? '🏆 ' : ''}${esc(fmtMoney(earned, { sign: true }))}</span>` : ''}
            </span>
          </div>
          <small>${esc(b.desc)}</small>
        </div>`;
      }).join('')}</div>`
        : '<p class="muted">None yet. Make a payment to pick one.</p>'}
      <h3>Who to trust</h3>
      ${Object.entries(SOURCES).filter(([id]) => id !== 'boss').map(([id, src]) => {
        const r = sourceRecord(s, id);
        const acc = sourceAccuracy(s, id);
        const accBadge = acc !== null ? `<span class="gold">~${Math.round(acc * 100)}% acc</span> · ` : '';
        return `<div class="src-row"><span>${src.icon}</span><div><b>${esc(src.name)}</b><small>${esc(src.bio)}</small></div>
          <span class="rec">${accBadge}<span class="up">${r.right}✓</span> <span class="down">${r.wrong}✗</span></span></div>`;
      }).join('')}
      <div class="row" style="margin-top:14px"><button class="btn primary" data-act="close">Close</button></div>`;
  },

  daily(s, d) {
    const date = dailyDate();
    const rec = G.meta.dailies[date];
    const seed = dailySeed(date);
    const ar = ARCHETYPES.find(x => x.id === archetypeForSeed(seed));
    const m = MODIFIERS.find(x => x.id === modifierForSeed(seed));
    const busy = !s.over && s.t > 0 && !(s.dailyRun === date);
    let status;
    if (!rec) {
      status = busy
        ? '<p class="muted">You have a run in progress. Finish it or abandon it (👑 Legacy) before starting the Daily.</p>'
        : `<p>One attempt per day. Same seed for everyone: same market, same archetype, same modifier, same boss targets, same boon offers. <b>Legacy perks are disabled</b> so everyone starts on equal footing. Your score is your <b>peak net worth</b>.</p>
           <div class="row"><button class="btn primary" data-act="daily-start">START TODAY'S RUN</button></div>`;
    } else if (rec.status === 'active') {
      status = s.dailyRun === date && !s.over
        ? '<p class="gold">Your daily run is in progress. Close this window and keep trading.</p>'
        : '<p class="muted">Today\'s attempt was abandoned. Come back tomorrow.</p>';
    } else {
      status = dailyBlock(date, d);
    }
    return `
      <h1>📅 Daily Run</h1>
      <p class="muted">${esc(date)} (UTC) · resets in ${hoursToReset()}h</p>
      ${archBox(ar, "Today's archetype")}
      ${m ? `<div class="modbox"><b>Today's modifier: ${m.icon} ${esc(m.name)}</b><div class="muted">${esc(m.desc)}</div></div>` : ''}
      ${status}
      ${rec?.status === 'done' ? '' : `<h3>Today's leaderboard</h3>${boardHtml(d)}`}`;
  },

  legacy(s) {
    const m = G.meta;
    const over = s.over;
    return `
      <h1>👑 Legacy</h1>
      <p>Legacy points: <b class="gold" style="font-size:20px">${m.legacy}</b> · runs played: ${m.runs} · best net worth: ${fmtMoney(m.best.netWorth)} · furthest act: ${m.best.act}</p>
      <p class="muted">Perks are permanent and apply from your <b>next</b> run.</p>
      <div class="branches">
        ${PERKS.map(p => {
          const st = perkStatus(m, p);
          const rank = m.perks[p.id] || 0;
          return `<div class="skill ${st.state}">
            <div class="name"><span>${p.icon} ${esc(p.name)}</span><span class="pips">${pips(rank, p.max)}</span></div>
            <div class="desc">${esc(p.desc)}</div>
            ${st.state === 'maxed' ? '<button class="btn" disabled>MAXED</button>'
              : `<button class="btn ${st.state === 'buyable' ? 'primary' : ''}" data-act="perk" data-id="${p.id}" ${st.state === 'buyable' ? '' : 'disabled'}>Buy · ${st.cost} ✦</button>`}
          </div>`;
        }).join('')}
      </div>
      <h3>${over ? 'Ready?' : 'Danger zone'}</h3>
      <div class="row">
        ${over ? '<button class="btn primary" data-act="newrun">START NEW RUN</button>'
          : `<button class="btn danger" data-act="abandon">${s.won ? 'Retire a legend' : 'Abandon this run'} (earn ${legacyForRun(s)} ✦)</button>`}
      </div>`;
  },

  strike(s, d) {
    return `
      <h1>☠ STRIKE ${s.strikes}/${s.maxStrikes}</h1>
      <p class="lead">You missed the payment. ${esc(d.threat)}</p>
      ${d.line ? `<p class="muted">“${esc(d.line)}”</p>` : ''}
      <p>They took all your cash (${fmtMoney(d.taken)}) and added a <b class="down">${fmtMoney(d.penalty)}</b> late fee to your debt.</p>
      <p class="muted">New weekly payment: ${fmtMoney(s.weeklyDue)}. Maybe look at the pawn shop.</p>
      <div class="row"><button class="btn primary" data-act="close">I've learned nothing</button></div>`;
  },

  actCleared(s, d) {
    return `
      <h1>💰 DEBT CLEARED!</h1>
      <p class="lead">${esc(d.prev.creditor)} has been paid in full. For about five minutes you are free.</p>
      ${d?.bossDefeated ? `<div class="boss-banner" style="border-color:var(--gold);background:rgba(255,204,51,0.08)"><b>🏆 BOSS DEFEATED: ${esc(d.bossDefeated.name)}</b><div>You crushed ${esc(d.prev.creditor)}'s final stand. Bonus XP, a Boss Trophy, and a Boss Boon draft await!</div></div>` : ''}
      <div class="shark-head"><div class="shark-face">${d.next.face}</div>
        <div><h3 style="margin-top:0">Act ${s.actIdx + 1}: ${esc(d.next.title)}</h3><p>${esc(d.next.intro)}</p></div></div>
      ${d.next.passive ? `<div class="passive-box"><b>New Act Rule · ${esc(d.next.passive.name)}:</b> ${esc(d.next.passive.desc)}</div>` : ''}
      <p>New assets${s.actIdx <= 2 ? ', skill tiers, and boons' : ''} have unlocked. Weekly payment: <b class="gold">${fmtMoney(s.weeklyDue)}</b>. +${fmtMoney(d.next.loan)} cash.</p>
      <div class="row"><button class="btn primary" data-act="close">Here we go again</button></div>`;
  },

  victory(s) {
    return `
      <h1>🏆 YOU BEAT CAPITALISM</h1>
      <p class="lead">You paid off the Central Bank. Economists are baffled. Your mother still thinks you should get a real job.</p>
      ${statsBlock(s)}
      <div class="row">
        <button class="btn primary" data-act="retire">Retire (+${legacyForRun(s)} ✦ Legacy)</button>
        <button class="btn" data-act="close-force">Keep trading (endless)</button>
      </div>`;
  },

  gameOver(s, d) {
    return `
      <h1>GAME OVER</h1>
      <p class="lead">${esc(s.overReason || 'It is over.')}</p>
      ${statsBlock(s)}
      <p>Legacy earned: <span class="legacy-big">+${s.legacyEarned ?? 0} ✦</span></p>
      ${s.dailyRun ? dailyBlock(s.dailyRun, d) : ''}
      <div class="row">
        <button class="btn primary" data-act="newrun">NEW RUN</button>
        <button class="btn" data-act="open" data-modal="legacy">Spend Legacy (${G.meta.legacy} ✦)</button>
      </div>`;
  },
};


function sharkInterestHint(s, amt) {
  const due = dueRemaining(s);
  const earlyHint = due > 0 && !s.earlyPayClaimed && daysUntilDeadline(s) >= 2
    ? ' · ⚡ Pay weekly due ≥2d early for +15 XP'
    : '';
  if (!(amt > 0)) return earlyHint ? earlyHint.slice(3) : '';
  const floor = finalStandFloor(s);
  if (floor > 0 && s.debt - amt <= 0.01) {
    const clamped = Math.max(0, s.debt - floor);
    return clamped > 0
      ? `Paying ${fmtMoney(clamped)} (clamped to ${fmtMoney(floor)} Final Stand floor) triggers ${esc(act(s).creditor)}'s Boss Week and saves ~${fmtMoney(dailyInterestSaved(s, clamped))}/day${earlyHint}`
      : `Debt is at the Final Stand floor (${fmtMoney(floor)}) — paying triggers ${esc(act(s).creditor)}'s Boss Week!`;
  }
  const bossNote = floor > 0 && s.debt - amt <= bossClimaxThreshold(s)
    ? ` · ⚠ Triggers ${esc(act(s).creditor)}'s Boss Week!`
    : '';
  return `Paying ${fmtMoney(amt)} saves ~${fmtMoney(dailyInterestSaved(s, amt))}/day in interest${earlyHint}${bossNote}`;
}

function statsBlock(s) {
  const st = s.stats;
  const ar = archetype(s);
  const defeated = Array.isArray(st.bossesDefeated) ? st.bossesDefeated : [];
  const trophyIcons = defeated.length ? ` (${defeated.map(i => ACTS[i]?.face || '🏆').join('')})` : '';
  return `<div class="stats">
    <div class="wide"><label>Archetype</label><b>${ar?.id ? `${ar.icon} ${esc(ar.name)}` : '—'}</b></div>
    <div><label>Days survived</label><b>${day(s)}</b></div>
    <div><label>Acts cleared</label><b>${st.actsCleared}</b></div>
    <div><label>Level</label><b>${s.level}</b></div>
    <div><label>Peak net worth</label><b>${fmtMoney(st.peakNetWorth)}</b></div>
    <div><label>Realized P&amp;L</label><b class="${st.realized >= 0 ? 'up' : 'down'}">${fmtMoney(st.realized, { sign: true })}</b></div>
    <div><label>Biggest win</label><b class="up">${fmtMoney(st.biggestWin)}</b></div>
    <div><label>Trades (W/L)</label><b>${st.trades} (${st.wins}/${st.losses})</b></div>
    <div><label>Liquidations</label><b class="down">${st.liquidations}</b></div>
    <div><label>Casino net</label><b class="${st.casinoNet >= 0 ? 'up' : 'down'}">${fmtMoney(st.casinoNet, { sign: true })}</b></div>
    <div><label>Bosses beaten</label><b>${st.bossesBeaten || 0}${trophyIcons}</b></div>
    <div><label>Boons</label><b>${Object.values(s.boons || {}).reduce((x, y) => x + y, 0)}</b></div>
    <div><label>Modifier</label><b>${modifier(s).id ? modifier(s).icon + ' ' + esc(modifier(s).name) : '—'}</b></div>
  </div>`;
}


function hoursToReset() {
  const d = new Date();
  return Math.max(1, Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - d.getTime()) / 3_600_000));
}

function archBox(ar, label = '') {
  if (!ar?.id) return '';
  return `<div class="arch-box">
    <div class="arch-box-head"><b>${label ? `${label}: ` : ''}${ar.icon} ${esc(ar.name)}</b> <span class="muted">${esc(ar.tagline)} · ${esc(ar.startDesc)}</span></div>
    <div class="arch-box-fx"><span class="up">+ ${esc(ar.perkDesc)}</span> · <span class="down">− ${esc(ar.flawDesc)}</span></div>
  </div>`;
}

// Banner at the top of a run's intro: the archetype (if locked), the modifier it rolled, and whether it's the Daily.
function runBanner(s) {
  const m = modifier(s);
  const ar = archetype(s);
  return `${s.dailyRun ? `<div class="modal-tag">📅 DAILY RUN ${esc(s.dailyRun)}</div>` : ''}
    ${(s.dailyRun || s.t > 0) ? archBox(ar, 'Archetype') : ''}
    ${m.id ? `<div class="modbox"><b>This run: ${m.icon} ${esc(m.name)}</b><div class="muted">${esc(m.desc)}</div></div>` : ''}
    ${!s.dailyRun && !m.id && s.t === 0 ? '<p class="muted">Plain run: no modifier.</p>' : ''}`;
}

function boardHtml(d) {
  if (d?.err) return `<p class="muted">${esc(d.err)} Your run still counts locally.</p>`;
  if (!d?.board) return '<p class="muted">Loading the leaderboard…</p>';
  const rows = d.board.entries;
  if (!rows.length) return '<p class="muted">Nobody has posted a score yet. Be first.</p>';
  return `<table class="board"><thead><tr><th>#</th><th>Name</th><th class="r">Peak net worth</th><th class="r">Act</th><th class="r">Days</th><th></th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr class="${r.you ? 'you' : ''}"><td>${i + 1}</td><td>${esc(r.name)}</td><td class="r">${fmtMoney(r.score)}</td>
      <td class="r">${r.act}</td><td class="r">${r.days}</td><td>${(MODIFIERS.find(m => m.id === r.modifier) || {}).icon || ''}${r.won ? ' 🏆' : ''}</td></tr>`).join('')}
    </tbody></table><p class="muted">${d.board.total} player${d.board.total === 1 ? '' : 's'} today</p>`;
}

// Result + submit form for a finished Daily run, followed by the leaderboard.
function dailyBlock(date, d) {
  const rec = G.meta.dailies[date];
  if (!rec || rec.status !== 'done') return '';
  const form = rec.submitted
    ? `<p class="up">Score posted${rec.rank ? ` · you ranked #${rec.rank}` : ''}.</p>`
    : `<div class="row"><label class="muted">Name</label><input type="text" id="daily-name" maxlength="16" placeholder="Anonymous Degen" value="${esc(G.meta.name || '')}" />
        <button class="btn primary" data-act="daily-submit" data-date="${esc(date)}">Post score</button></div>`;
  return `<h3>📅 Daily ${esc(date)}</h3>
    <p>Peak net worth: <b class="gold">${fmtMoney(rec.score)}</b> · Act ${rec.act} · ${rec.days} days · level ${rec.level}</p>
    ${form}${boardHtml(d)}`;
}

// ---------------------------------------------------------------------
let spinning = false;
let spinTimer = null;
let flipTimer = null;
let abandonArmed = false;
let restartArmed = false;

function clearCasinoTimers() {
  if (spinTimer !== null) { clearInterval(spinTimer); spinTimer = null; }
  if (flipTimer !== null) { clearTimeout(flipTimer); flipTimer = null; }
  spinning = false;
}

function onModalClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const s = G.s;
  const act = b.dataset.act;
  switch (act) {
    case 'close': if (isClosable()) closeModal(); return;
    case 'close-force': closeModal(); return;
    case 'resume':
      if (G.speed === 0) setSpeed(lastRunSpeed || 1);
      closeModal();
      return;
    case 'menu-speed':
      setSpeed(Number(b.dataset.speed));
      renderModal();
      return;
    case 'toggle-mute':
      setMuted(!isMuted());
      paintMute();
      renderModal();
      return;
    case 'toggle-sfx':
      setSfxEnabled(!isSfxEnabled());
      renderModal();
      return;
    case 'toggle-clicks':
      setUiClicksEnabled(!isUiClicksEnabled());
      renderModal();
      return;
    case 'test-sound':
      if (isMuted() || getVolume() <= 0 || !isSfxEnabled()) {
        showToast('Sound is muted or SFX are off.', 'warn');
      } else {
        play('win', { force: true });
      }
      return;
    case 'restart':
      if (s && s.t > 0 && !s.over && !restartArmed) {
        restartArmed = true;
        b.textContent = s.dailyRun
          ? 'Click again — forfeits today\'s Daily run'
          : 'Click again to confirm restart';
        return;
      }
      restartArmed = false;
      hooks.newRun();
      return;
    case 'open': openModal(b.dataset.modal); return;
    case 'skill': buySkill(s, b.dataset.id); break;
    case 'perk': buyPerk(G.meta, b.dataset.id); hooks.saveMeta(); break;
    case 'pay': payDebt(s, Number(b.dataset.amt)); break;
    case 'pay-custom': payDebt(s, Number($('#pay-custom').value)); break;
    case 'extend': extendDeadline(s); break;
    case 'payday': paydayLoan(s); break;
    case 'pawn': pawn(s, b.dataset.id); break;
    case 'pawn-buyback': buyBackPawn(s, b.dataset.id); break;
    case 'newrun': hooks.newRun(); return;
    case 'boon': if (takeBoon(s, b.dataset.id)) closeModal(); return;
    case 'boon-reroll': if (rerollBoon(s).ok) { renderModal(); render(); } return;
    case 'boon-skip': skipBoon(s); closeModal(); return;
    case 'enc-choose': {
      const res = resolveEncounter(s, b.dataset.id);
      if (res?.ok) {
        if (!s.over && s.boonQueue.length) openModal('boon');
        else if (!s.over && s.encounterQueue.length) renderModal();
        else if (!s.over) closeModal();
        render();
      }
      return;
    }
    case 'daily-start': hooks.startDaily(); return;
    case 'toggle-mods': hooks.setModifiers(b.dataset.on === '1'); return;
    case 'archetype': hooks.setArchetype(b.dataset.id); break;
    case 'daily-submit': return submitDaily(b);
    case 'retire': hooks.endRun('You retired as a legend of degenerate finance.'); return;
    case 'abandon':
      if (!abandonArmed) { abandonArmed = true; b.textContent = 'Click again to confirm. No refunds.'; return; }
      abandonArmed = false;
      hooks.endRun(s.won ? 'You retired as a legend of degenerate finance.' : 'You walked away. The creditors are still looking for you.');
      return;
    case 'stake': {
      const inp = $('#stake');
      const v = b.dataset.mul === 'max' ? Math.floor(s.cash * 100) / 100 : Math.max(0, (Number(inp.value) || 0) * Number(b.dataset.mul));
      inp.value = Math.min(v, s.cash).toFixed(2);
      return;
    }
    case 'spin': return doSpin();
    case 'house-spin': return doSpin({ free: true });
    case 'flip': return doFlip(b.dataset.call);
  }
  // a payment may have cleared the act and opened another modal
  if (G.modal) renderModal();
  render();
}

function submitDaily(btn) {
  const date = btn.dataset.date;
  const rec = G.meta.dailies[date];
  const name = ($('#daily-name')?.value || '').trim();
  G.meta.name = name;
  btn.disabled = true;
  btn.textContent = 'Posting…';
  submitScore(G.meta, date, rec, name)
    .then(board => {
      rec.submitted = true;
      rec.rank = board.rank;
      hooks.saveMeta();
      modalData = { ...(modalData || {}), board, err: null };
      renderModal();
    })
    .catch(() => {
      modalData = { ...(modalData || {}), err: 'Could not reach the leaderboard. Try again in a moment.' };
      renderModal();
    });
}

function currentStake() {
  return Number($('#stake').value) || 0;
}

function doSpin({ free = false } = {}) {
  if (spinning || G.modal !== 'casino') return;
  const s = G.s;
  const stake = currentStake();
  const res = spinSlots(s, stake, { free });
  if (!res) { $('#slot-result').innerHTML = `<span class="down">${free ? 'House Spin already used today' : 'Not enough cash for that stake'}</span>`; return; }
  spinning = true;
  const reelsEl = $('#reels');
  reelsEl.classList.add('spinning');
  const cells = [...reelsEl.children];
  let n = 0;
  spinTimer = setInterval(() => {
    if (G.modal !== 'casino') { clearCasinoTimers(); return; }
    n++;
    cells.forEach((c, i) => { c.textContent = n > 6 + i * 3 ? res.reels[i] : ppick(REELS); });
    if (n > 13) {
      clearCasinoTimers();
      reelsEl.classList.remove('spinning');
      if (G.modal !== 'casino') return;
      const net = res.free ? res.payout : res.payout - res.stake;
      let msg;
      if (res.strikeCleared) msg = `<span class="gold">JACKPOT! +${fmtMoney(net)} · -1 STRIKE!</span>`;
      else if (res.mult >= 8) msg = `<span class="gold">JACKPOT! +${fmtMoney(net)}</span>`;
      else if (res.mult > 1) msg = `<span class="up">Won ${fmtMoney(res.payout)}</span>`;
      else if (res.reels.every(r => r === '💩')) msg = '<span class="down">💩💩💩 You are what you bet.</span>';
      else msg = res.free ? '<span class="muted">Free spin missed. House keeps the change.</span>' : `<span class="down">Lost ${fmtMoney(res.stake)}</span>`;
      if (res.mult >= 8) pulseBody('flash', 800);
      openModal('casino', { stake: Math.min(stake, s.cash), reels: res.reels, slotMsg: msg });
      render();
    }
  }, 70);
}

function doFlip(call) {
  if (spinning || G.modal !== 'casino') return;
  const s = G.s;
  const stake = currentStake();
  const res = coinFlip(s, stake, call);
  if (!res) { $('#coin-result').innerHTML = '<span class="down">Not enough cash for that stake</span>'; return; }
  spinning = true;
  const coin = $('#coin');
  coin.classList.add('flipping');
  flipTimer = setTimeout(() => {
    flipTimer = null;
    spinning = false;
    if (G.modal !== 'casino') return;
    const reelsEl = $('#reels');
    const reels = reelsEl ? [...reelsEl.children].map(c => c.textContent) : ['7️⃣', '7️⃣', '7️⃣'];
    const msg = res.win ? `<span class="up">${res.result.toUpperCase()}! +${fmtMoney(stake)}</span>` : `<span class="down">${res.result.toUpperCase()}. -${fmtMoney(stake)}</span>`;
    openModal('casino', { stake: Math.min(stake * (res.win ? 2 : 1), s.cash), reels, coinMsg: msg });
    render();
  }, 600);
}
