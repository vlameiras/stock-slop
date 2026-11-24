import { G } from './ctx.js';
import { ACTS, PAWNABLES, PERKS, SECTOR_NAMES, SKILLS } from './data.js';
import {
  act, asset, day, dayProgress, daysUntilDeadline, dueRemaining, netWorth, posValue, scale, skill,
} from './state.js';
import { confLabel, MOODS, visibleWhispers } from './market.js';
import { closeAll, closePosition, feeRate, leverageOptions, liquidationPrice, maxMargin, openPosition } from './trading.js';
import {
  coinFlip, extendDeadline, interestRate, pawn, payDebt, paydayAmount, paydayLoan, PAIR_PAY, REELS, shill, shillsLeft, spinSlots,
} from './economy.js';
import { buyPerk, buySkill, legacyForRun, perkStatus, skillStatus, toRoman, xpNeeded } from './progression.js';
import { drawChart, drawSpark } from './chart.js';
import { bus, fmtMoney, fmtPct, fmtPrice, pick } from './util.js';

const $ = sel => document.querySelector(sel);
const esc = str => String(str).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let hooks = {};           // provided by main: newRun(), endRun(reason)
let marketKey = '';
let positionsKey = '';
let newsKey = '';
let lastTape = -99;
const newlyListed = new Set();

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

  $('#market-list').addEventListener('click', e => {
    const row = e.target.closest('.mrow');
    if (!row) return;
    G.s.selected = row.dataset.sym;
    render();
  });

  $('#pct').addEventListener('click', e => {
    const b = e.target.closest('button[data-pct]');
    if (!b) return;
    const m = maxMargin(G.s, G.lev) * Number(b.dataset.pct);
    $('#amount').value = (Math.floor(m * 100) / 100).toFixed(2);
    renderTrade();
  });

  $('#leverage').addEventListener('click', e => {
    const b = e.target.closest('button[data-lev]');
    if (!b || b.disabled) return;
    G.lev = Number(b.dataset.lev);
    renderTrade();
  });

  $('#amount').addEventListener('input', renderTrade);
  $('#btn-long').addEventListener('click', () => trade('long'));
  $('#btn-short').addEventListener('click', () => trade('short'));
  $('#btn-shill').addEventListener('click', () => { shill(G.s, G.s.selected); render(); });
  $('#btn-close-all').addEventListener('click', () => { closeAll(G.s); render(); });

  $('#positions').addEventListener('click', e => {
    const b = e.target.closest('button[data-close]');
    if (b) { closePosition(G.s, Number(b.dataset.close)); render(); }
  });

  $('#modal-root').addEventListener('click', onModalClick);
  $('#modal-root').addEventListener('mousedown', e => {
    if (e.target.id === 'modal-root' && isClosable()) closeModal();
  });

  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') {
      if (e.key === 'Enter' && e.target.id === 'amount') trade('long');
      return;
    }
    if (e.key === 'Escape' && G.modal && isClosable()) closeModal();
    else if (e.code === 'Space' && !G.modal) { e.preventDefault(); setSpeed(G.speed ? 0 : 1); }
    else if (['1', '2', '4'].includes(e.key) && !G.modal) setSpeed(Number(e.key));
  });

  window.addEventListener('resize', () => render());

  bus.on('toast', ({ msg, tone }) => showToast(msg, tone));
  bus.on('shake', () => pulseBody('shake', 450));
  bus.on('bigWin', () => pulseBody('flash', 800));
  bus.on('bigEvent', e => pulseBody(e.type === 'rug' ? 'flash-bad' : 'flash', 800));
  bus.on('strike', data => openModal('strike', data));
  bus.on('actCleared', data => {
    const old = marketKey.split(',');
    for (const a of G.s.assets) if (!old.includes(a.sym)) newlyListed.add(a.sym);
    openModal('actCleared', data);
  });
  bus.on('victory', () => openModal('victory'));
  bus.on('gameOver', () => openModal('gameOver'));
}

function setSpeed(n) {
  G.speed = n;
  document.querySelectorAll('#speed button').forEach(b => b.classList.toggle('on', Number(b.dataset.speed) === n));
  document.body.classList.toggle('paused', n === 0);
}

function trade(side) {
  const amt = Number($('#amount').value);
  const err = openPosition(G.s, G.s.selected, side, amt, G.lev);
  if (err) showToast(err, 'bad');
  else $('#amount').value = '';
  render();
}

export function resetUI() {
  marketKey = positionsKey = newsKey = '';
  lastTape = -99;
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
  renderMarket(s);
  renderChart(s);
  renderTrade();
  renderPositions(s);
  renderWhispers(s);
  renderNews(s);
  if (s.t - lastTape >= 10) { renderTape(s); lastTape = s.t; }
}

function renderTop(s) {
  const nw = netWorth(s);
  $('#st-cash').textContent = fmtMoney(s.cash);
  const nwEl = $('#st-nw');
  nwEl.textContent = fmtMoney(nw);
  nwEl.className = nw >= 0 ? 'up' : 'down';
  $('#st-creditor').textContent = `Owed to ${act(s).creditor}`;
  $('#st-debt').textContent = fmtMoney(s.debt);

  const due = dueRemaining(s);
  const left = daysUntilDeadline(s);
  $('#st-due').textContent = s.won ? 'FREE 🕊️' : due > 0 ? `${fmtMoney(due)} · ${left.toFixed(1)}d` : `PAID ✓ · ${left.toFixed(1)}d`;
  $('#st-due-bar').style.width = `${Math.min(100, (1 - left / 7) * 100)}%`;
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
    marks.push({ price: p.entry, color: '#ffcc33', label: `${p.side === 'long' ? 'L' : 'S'} ${p.lev}x entry` });
    if (p.lev > 1) marks.push({ price: liquidationPrice(s, p), color: '#ff4d6d', label: skill(s, 'seatbelt') ? 'bail' : 'liq' });
  }
  drawChart($('#chart'), a, { marks, showMA: !!skill(s, 'chartist') });
}

function renderTrade() {
  const s = G.s;
  const opts = leverageOptions(s);
  if (!opts.includes(G.lev)) G.lev = opts[opts.length - 1];
  const levEl = $('#leverage');
  const all = [1, 2, 5, 10, 25];
  const levHtml = all.map(l => {
    const ok = opts.includes(l);
    return `<button data-lev="${l}" class="${l === G.lev ? 'on' : ''} ${ok ? '' : 'locked'}" ${ok ? '' : 'disabled title="Unlock with the Leverage skill"'}>${ok ? '' : '🔒'}${l}x</button>`;
  }).join('');
  if (levEl.dataset.html !== levHtml) { levEl.innerHTML = levHtml; levEl.dataset.html = levHtml; }

  const amt = Number($('#amount').value) || 0;
  const a = asset(s, s.selected);
  const fee = amt * G.lev * feeRate(s);
  const tooMuch = amt + fee > s.cash + 1e-6;
  const valid = amt > 0 && !tooMuch;
  let info = `Cash ${fmtMoney(s.cash)} · Fee ${(feeRate(s) * 100).toFixed(1)}%`;
  if (amt > 0) {
    info = `Exposure ${fmtMoney(amt * G.lev)} · Fee ${fmtMoney(fee)}`;
    if (G.lev > 1) {
      const lossAllowed = skill(s, 'seatbelt') ? 0.6 : 1;
      info += ` · Liq ≈ long ${fmtPrice(a.price * (1 - lossAllowed / G.lev))} / short ${fmtPrice(a.price * (1 + lossAllowed / G.lev))}`;
    }
    if (tooMuch) info = `<span class="down">Not enough cash (max ${fmtMoney(maxMargin(s, G.lev))})</span>`;
  }
  $('#trade-info').innerHTML = info;
  $('#btn-long').disabled = !valid;
  const canShort = !!skill(s, 'short');
  const shortBtn = $('#btn-short');
  shortBtn.disabled = !valid || !canShort;
  shortBtn.textContent = canShort ? '▼ SHORT' : '🔒 SHORT';
  shortBtn.title = canShort ? '' : 'Unlock Short Selling in the skill tree';
  const shillBtn = $('#btn-shill');
  shillBtn.hidden = !skill(s, 'shill');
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
        <div class="pos" data-id="${p.id}">
          <div class="ttl"><b>${p.sym}</b><span class="tag ${p.side}">${p.side.toUpperCase()} ${p.lev}x</span></div>
          <div class="pnl"></div>
          <div class="meta"></div>
          <div><button data-close="${p.id}">Close</button></div>
        </div>`).join('')
      : '<div class="empty">No positions. Your money is doing nothing. Coward.</div>';
  }
  for (const row of el.querySelectorAll('.pos')) {
    const p = s.positions.find(x => x.id === Number(row.dataset.id));
    const price = asset(s, p.sym).price;
    const v = Math.max(0, posValue(p, price));
    const pnl = v - p.margin;
    const pnlEl = row.querySelector('.pnl');
    pnlEl.textContent = `${fmtMoney(pnl, { sign: true })} (${fmtPct(pnl / p.margin)})`;
    pnlEl.className = 'pnl ' + (pnl >= 0 ? 'up' : 'down');
    const liq = p.lev > 1 ? ` · liq ${fmtPrice(liquidationPrice(s, p))}` : '';
    row.querySelector('.meta').textContent = `${fmtMoney(p.margin)} @ ${fmtPrice(p.entry)} → ${fmtPrice(price)}${liq}`;
    row.classList.toggle('danger', p.lev > 1 && v / p.margin < 0.6);
  }
}

function renderWhispers(s) {
  const has = skill(s, 'insider') || skill(s, 'rugdar');
  $('#whispers-panel').hidden = !has;
  if (!has) return;
  const ws = visibleWhispers(s);
  $('#whispers').innerHTML = ws.length
    ? ws.map(e => {
      const secs = (((e.fireAt - s.t) * 400) / Math.max(1, G.speed) / 1000).toFixed(0);
      const insider = skill(s, 'insider');
      const tag = insider >= 3 ? ` (${Math.round(e.conf * 100)}% sure)` : insider >= 2 ? ` [${confLabel(e.conf)}]` : '';
      return `<div class="whisper ${e.type === 'rug' ? 'rug' : ''}"><b>in ~${secs}s:</b> ${esc(e.text)}<span class="conf">${tag}</span></div>`;
    }).join('')
    : '<div class="empty">Your sources are quiet…</div>';
}

function renderNews(s) {
  const top = s.news[0];
  const key = top ? `${top.t}|${top.text}|${s.news.length}` : '';
  if (key === newsKey) return;
  const fresh = newsKey !== '';
  newsKey = key;
  $('#news').innerHTML = s.news.slice(0, 14).map((n, i) => `
    <div class="news ${n.tone}${fresh && i === 0 ? ' fresh' : ''}">
      <div class="when">Day ${Math.floor(n.t / 60) + 1}${n.sym ? ' · $' + n.sym : ''}</div>
      ${esc(n.text)}
    </div>`).join('') || '<div class="empty">Waiting for something stupid to happen…</div>';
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

function pulseBody(cls, ms) {
  document.body.classList.remove(cls);
  void document.body.offsetWidth; // restart animation
  document.body.classList.add(cls);
  setTimeout(() => document.body.classList.remove(cls), ms);
}

// =====================================================================
// modals
// =====================================================================
let modalData = null;
const NON_CLOSABLE = new Set(['gameOver', 'victory']);
const isClosable = () => !NON_CLOSABLE.has(G.modal) && !(G.modal === 'legacy' && G.s.over);

export function openModal(name, data = null) {
  G.modal = name;
  modalData = data;
  $('#modal-root').hidden = false;
  renderModal();
}

export function closeModal() {
  G.modal = null;
  modalData = null;
  $('#modal-root').hidden = true;
  render();
}

function renderModal() {
  const fn = MODALS[G.modal];
  if (!fn) return;
  const closeBtn = isClosable() ? '<button class="x" data-act="close">✕</button>' : '';
  $('#modal').innerHTML = closeBtn + fn(G.s, modalData);
}

const pips = (rank, max) => '●'.repeat(rank) + '○'.repeat(max - rank);

const MODALS = {
  intro(s) {
    const a = act(s);
    return `
      <div class="shark-head"><div class="shark-face">${a.face}</div>
      <div><h1>${esc(a.title)}</h1><p class="lead">${esc(a.intro)}</p></div></div>
      <p>Every <b>7 days</b> you owe a payment of <b class="gold">${fmtMoney(s.weeklyDue)}</b>. Interest grows the debt <b>daily</b>.
      Miss a payment and you get a strike (☠). <b>${s.maxStrikes} strikes</b> and it's over.</p>
      <p>Pay off the whole debt to reach the next act. Trade, level up, buy skills, and maybe sell an organ.</p>
      <div class="row"><button class="btn primary" data-act="close">LET'S GAMBLE 🎲</button>
      <button class="btn" data-act="open" data-modal="help">How to play</button></div>`;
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
      <p><b>Rumors lie.</b> Insider Whispers shows headlines before they happen, but about 3 in 10 asset rumors never come true. Higher ranks tell you how much to trust each one.</p>
      <h3>The debt</h3>
      <p>Your creditor adds interest every day and wants a weekly payment. You can pay early and in any amount from the <b>Loan Shark</b> screen.
      If you can't pay when the deadline hits, they take all your cash, add a penalty, and you get a strike.</p>
      <p>Pay off the whole debt to move to the next act. It has a bigger creditor, a bigger loan and wilder assets. There are 5 acts. Clear them all to win.</p>
      <h3>Progression</h3>
      <p>You earn <b>XP</b> from trades, profits, payments, and from getting liquidated (it teaches you a lot). Each level gives a <b>skill point</b>.
      When a run ends you earn <b>Legacy</b>, which buys permanent perks for future runs.</p>
      <h3>Controls</h3>
      <p><b>Space</b> pause · <b>1/2/4</b> speed · <b>Enter</b> in the amount box = long · <b>Esc</b> close. Opening any menu pauses the market.</p>
      <div class="row"><button class="btn primary" data-act="close">Got it</button></div>`;
  },

  skills(s) {
    const branches = ['Degen', 'Intel', 'Hustle'];
    return `
      <h1>Skill Tree</h1>
      <div class="sp-count">Skill points: <b>${s.skillPoints}</b> · <span class="muted">Each level gives 1 point</span></div>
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
    return `
      <div class="shark-head"><div class="shark-face">${a.face}</div>
        <div><h1>${esc(a.title)}</h1><p class="lead">"${esc(pick(SHARK_LINES))}"</p></div></div>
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
        <button class="btn" data-act="pay" data-amt="${pay}" ${pay > 0 ? '' : 'disabled'}>Pay ALL cash (${fmtMoney(pay)})</button>
        <input type="number" id="pay-custom" min="0" step="any" placeholder="custom $" />
        <button class="btn" data-act="pay-custom">Pay</button>
      </div>
      ${skill(s, 'extension') ? `<div class="row" style="margin-top:8px"><button class="btn" data-act="extend" ${s.extensionUsed ? 'disabled' : ''}>🗓️ "I get paid Friday" (+2 days${s.extensionUsed ? ', used this week' : ''})</button></div>` : ''}
      <h3>Desperate measures</h3>
      <div class="row"><button class="btn danger" data-act="payday" ${s.daily.payday ? 'disabled' : ''}>💸 Payday loan: +${fmtMoney(pd)} cash / +${fmtMoney(pd * 1.6)} debt ${s.daily.payday ? '(once per day)' : ''}</button></div>
      <h3>Pawn shop</h3>
      <div class="pawn">
        ${PAWNABLES.map(p => `<button class="btn" data-act="pawn" data-id="${p.id}" ${s.pawned[p.id] ? 'disabled' : ''}>
          ${p.icon} ${esc(p.name)} · ${p.value ? fmtMoney(p.value * 1000 * scale(s)) : '$0'}
          <small>${s.pawned[p.id] ? 'Already pawned' : esc(p.flavor)}</small></button>`).join('')}
      </div>`;
  },

  casino(s, d) {
    const stake = d?.stake ?? Math.min(Math.round(100 * scale(s)), Math.floor(s.cash));
    const reels = d?.reels ?? ['7️⃣', '7️⃣', '7️⃣'];
    return `
      <h1>🎰 The Slop Machine</h1>
      <p class="muted">The market is too slow for you? Cash: <b class="gold">${fmtMoney(s.cash)}</b>${skill(s, 'luck') ? ` · 🧦 Lucky Socks ${toRoman(skill(s, 'luck'))} active` : ''}</p>
      <div class="row"><label>Stake $</label><input type="number" id="stake" min="0" step="any" value="${stake}" />
        <button class="btn" data-act="stake" data-mul="0.5">½</button>
        <button class="btn" data-act="stake" data-mul="2">2×</button>
        <button class="btn" data-act="stake" data-mul="max">ALL IN</button></div>
      <div class="casino">
        <div>
          <div class="reels" id="reels">${reels.map(r => `<div class="reel">${r}</div>`).join('')}</div>
          <div class="result" id="slot-result">${d?.slotMsg ?? '&nbsp;'}</div>
          <div class="row" style="justify-content:center;margin-top:10px"><button class="btn primary" data-act="spin">PULL THE LEVER</button></div>
          <p class="paytable">7️⃣7️⃣7️⃣ ×40 · 🚀🚀🚀 ×15 · 💎💎💎 ×8 · 🍒🍒🍒 ×5 · 🍋🍋🍋 ×4 · any pair ×${PAIR_PAY(s).toFixed(2)} · 💩💩💩 ×0 (and shame)</p>
        </div>
        <div>
          <h3 style="margin-top:0">Double or nothing</h3>
          <div class="coin" id="coin">🪙</div>
          <div class="result" id="coin-result">${d?.coinMsg ?? '&nbsp;'}</div>
          <div class="row" style="justify-content:center"><button class="btn" data-act="flip" data-call="heads">Heads</button><button class="btn" data-act="flip" data-call="tails">Tails</button></div>
        </div>
      </div>`;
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
      <p>They took all your cash (${fmtMoney(d.taken)}) and added a <b class="down">${fmtMoney(d.penalty)}</b> late fee to your debt.</p>
      <p class="muted">New weekly payment: ${fmtMoney(s.weeklyDue)}. Maybe look at the pawn shop.</p>
      <div class="row"><button class="btn primary" data-act="close">I've learned nothing</button></div>`;
  },

  actCleared(s, d) {
    return `
      <h1>💰 DEBT CLEARED!</h1>
      <p class="lead">${esc(d.prev.creditor)} has been paid in full. For about five minutes you are free.</p>
      <div class="shark-head"><div class="shark-face">${d.next.face}</div>
        <div><h3 style="margin-top:0">Act ${s.actIdx + 1}: ${esc(d.next.title)}</h3><p>${esc(d.next.intro)}</p></div></div>
      <p>New assets have been listed. Weekly payment: <b class="gold">${fmtMoney(s.weeklyDue)}</b>. +${fmtMoney(d.next.loan)} cash.</p>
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

  gameOver(s) {
    return `
      <h1>GAME OVER</h1>
      <p class="lead">${esc(s.overReason || 'It is over.')}</p>
      ${statsBlock(s)}
      <p>Legacy earned: <span class="legacy-big">+${s.legacyEarned ?? 0} ✦</span></p>
      <div class="row">
        <button class="btn primary" data-act="newrun">NEW RUN</button>
        <button class="btn" data-act="open" data-modal="legacy">Spend Legacy (${G.meta.legacy} ✦)</button>
      </div>`;
  },
};

const SHARK_LINES = [
  'Nice place you got here. Be a shame if it got foreclosed.',
  'I believe in you. Financially. Conditionally.',
  'Interest is just love with a percentage.',
  'You look like a guy who pays on time. Prove me right.',
  'My guy says you were at the casino again. Explain.',
];

function statsBlock(s) {
  const st = s.stats;
  return `<div class="stats">
    <div><label>Days survived</label><b>${day(s)}</b></div>
    <div><label>Acts cleared</label><b>${st.actsCleared}</b></div>
    <div><label>Level</label><b>${s.level}</b></div>
    <div><label>Peak net worth</label><b>${fmtMoney(st.peakNetWorth)}</b></div>
    <div><label>Realized P&amp;L</label><b class="${st.realized >= 0 ? 'up' : 'down'}">${fmtMoney(st.realized, { sign: true })}</b></div>
    <div><label>Biggest win</label><b class="up">${fmtMoney(st.biggestWin)}</b></div>
    <div><label>Trades (W/L)</label><b>${st.trades} (${st.wins}/${st.losses})</b></div>
    <div><label>Liquidations</label><b class="down">${st.liquidations}</b></div>
    <div><label>Casino net</label><b class="${st.casinoNet >= 0 ? 'up' : 'down'}">${fmtMoney(st.casinoNet, { sign: true })}</b></div>
  </div>`;
}

// ---------------------------------------------------------------------
let spinning = false;
let abandonArmed = false;

function onModalClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const s = G.s;
  const act = b.dataset.act;
  switch (act) {
    case 'close': if (isClosable()) closeModal(); return;
    case 'close-force': closeModal(); return;
    case 'open': openModal(b.dataset.modal); return;
    case 'skill': buySkill(s, b.dataset.id); break;
    case 'perk': buyPerk(G.meta, b.dataset.id); hooks.saveMeta(); break;
    case 'pay': payDebt(s, Number(b.dataset.amt)); break;
    case 'pay-custom': payDebt(s, Number($('#pay-custom').value)); break;
    case 'extend': extendDeadline(s); break;
    case 'payday': paydayLoan(s); break;
    case 'pawn': pawn(s, b.dataset.id); break;
    case 'newrun': hooks.newRun(); return;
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
    case 'flip': return doFlip(b.dataset.call);
  }
  // a payment may have cleared the act and opened another modal
  if (G.modal) renderModal();
  render();
}

function currentStake() {
  return Number($('#stake').value) || 0;
}

function doSpin() {
  if (spinning) return;
  const s = G.s;
  const stake = currentStake();
  const res = spinSlots(s, stake);
  if (!res) { $('#slot-result').innerHTML = '<span class="down">Not enough cash for that stake</span>'; return; }
  spinning = true;
  const reelsEl = $('#reels');
  reelsEl.classList.add('spinning');
  const cells = [...reelsEl.children];
  let n = 0;
  const iv = setInterval(() => {
    n++;
    cells.forEach((c, i) => { c.textContent = n > 6 + i * 3 ? res.reels[i] : pick(REELS); });
    if (n > 13) {
      clearInterval(iv);
      reelsEl.classList.remove('spinning');
      spinning = false;
      let msg;
      if (res.mult >= 8) msg = `<span class="gold">JACKPOT! +${fmtMoney(res.payout - stake)}</span>`;
      else if (res.mult > 1) msg = `<span class="up">Won ${fmtMoney(res.payout)}</span>`;
      else if (res.reels.every(r => r === '💩')) msg = '<span class="down">💩💩💩 You are what you bet.</span>';
      else msg = `<span class="down">Lost ${fmtMoney(stake)}</span>`;
      if (res.mult >= 8) pulseBody('flash', 800);
      openModal('casino', { stake: Math.min(stake, s.cash), reels: res.reels, slotMsg: msg });
      render();
    }
  }, 70);
}

function doFlip(call) {
  if (spinning) return;
  const s = G.s;
  const stake = currentStake();
  const res = coinFlip(s, stake, call);
  if (!res) { $('#coin-result').innerHTML = '<span class="down">Not enough cash for that stake</span>'; return; }
  spinning = true;
  const coin = $('#coin');
  coin.classList.add('flipping');
  setTimeout(() => {
    spinning = false;
    const msg = res.win ? `<span class="up">${res.result.toUpperCase()}! +${fmtMoney(stake)}</span>` : `<span class="down">${res.result.toUpperCase()}. -${fmtMoney(stake)}</span>`;
    openModal('casino', { stake: Math.min(stake * (res.win ? 2 : 1), s.cash), reels: [...$('#reels').children].map(c => c.textContent), coinMsg: msg });
    render();
  }, 600);
}
