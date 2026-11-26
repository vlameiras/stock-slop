import { fmtPrice } from './util.js';

const COLORS = {
  up: '#3dff8b', down: '#ff4d6d', grid: 'rgba(255,255,255,0.06)', text: 'rgba(255,255,255,0.45)',
  ma: '#ffb020', open: 'rgba(255,255,255,0.25)',
};

function fitCanvas(canvas) {
  const dpr = globalThis.window?.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function movingAverage(data, n) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i];
    if (i >= n) sum -= data[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}

export function markerPlotPoints(dataLen, tick, markers) {
  if (!(dataLen >= 2) || !Number.isFinite(tick) || !Array.isArray(markers) || !markers.length) return [];
  const out = [];
  for (const m of markers) {
    if (!m || !Number.isFinite(m.t)) continue;
    const idx = (dataLen - 1) - (tick - m.t);
    if (idx < 0 || idx >= dataLen) continue;
    out.push({ idx, marker: m });
  }
  out.sort((a, b) => a.idx - b.idx);
  return out;
}

// Main price chart. `marks` are horizontal lines: { price, color, label, dash? }.
export function drawChart(canvas, asset, { marks = [], showMA = false, tick = null } = {}) {
  canvas._pinHits = [];
  const { ctx, w, h } = fitCanvas(canvas);
  const data = asset.history;
  if (data.length < 2) return;
  const padR = 64, padT = 18, padB = 18;
  const plotW = w - padR;
  let min = Math.min(...data), max = Math.max(...data);
  for (const m of marks) {
    // include marks only if they're not absurdly far from the action
    if (m.price > min * 0.7 && m.price < max * 1.3) { min = Math.min(min, m.price); max = Math.max(max, m.price); }
  }
  const pad = (max - min) * 0.08 || max * 0.01;
  min -= pad; max += pad;
  const x = i => (i / (data.length - 1)) * plotW;
  const y = p => padT + (1 - (p - min) / (max - min)) * (h - padT - padB);

  // grid + labels
  ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const p = min + ((max - min) * i) / 4;
    const yy = y(p);
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(plotW, yy); ctx.stroke();
    ctx.fillStyle = COLORS.text;
    ctx.fillText(fmtPrice(p), plotW + 8, yy);
  }

  // day open
  if (asset.dayOpen > min && asset.dayOpen < max) {
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = COLORS.open;
    ctx.beginPath(); ctx.moveTo(0, y(asset.dayOpen)); ctx.lineTo(plotW, y(asset.dayOpen)); ctx.stroke();
    ctx.setLineDash([]);
  }

  const last = data[data.length - 1];
  const color = last >= asset.dayOpen ? COLORS.up : COLORS.down;

  // area fill
  const grad = ctx.createLinearGradient(0, padT, 0, h);
  grad.addColorStop(0, color + '33');
  grad.addColorStop(1, color + '00');
  ctx.beginPath();
  data.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p)) : ctx.moveTo(x(i), y(p))));
  ctx.lineTo(plotW, h); ctx.lineTo(0, h); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();

  // line
  ctx.beginPath();
  data.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p)) : ctx.moveTo(x(i), y(p))));
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke(); ctx.lineWidth = 1;

  if (showMA) {
    const ma = movingAverage(data, 20);
    ctx.beginPath();
    let started = false;
    ma.forEach((p, i) => {
      if (p == null) return;
      started ? ctx.lineTo(x(i), y(p)) : ctx.moveTo(x(i), y(p));
      started = true;
    });
    ctx.strokeStyle = COLORS.ma; ctx.globalAlpha = 0.8; ctx.stroke(); ctx.globalAlpha = 1;
  }

  const visible = [];
  for (const m of marks) {
    if (!(m.price >= min && m.price <= max)) continue;
    const yy = y(m.price);
    visible.push({ ...m, yy });
    ctx.setLineDash(m.dash || [2, 3]);
    ctx.strokeStyle = m.color;
    ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(plotW, yy); ctx.stroke();
  }
  ctx.setLineDash([]);

  if (visible.length) {
    visible.sort((a, b) => a.yy - b.yy);
    const MIN_GAP = 13;
    const minY = padT + 6;
    const maxY = h - padB - 6;
    const lys = visible.map(m => (m.yy - 8 < minY ? Math.min(maxY, m.yy + 8) : Math.min(maxY, m.yy - 8)));
    for (let i = 1; i < lys.length; i++) {
      if (lys[i] - lys[i - 1] < MIN_GAP) lys[i] = lys[i - 1] + MIN_GAP;
    }
    if (lys[lys.length - 1] > maxY) {
      lys[lys.length - 1] = maxY;
      for (let i = lys.length - 2; i >= 0; i--) {
        lys[i] = Math.min(lys[i], lys[i + 1] - MIN_GAP);
      }
    }
    if (lys[0] < minY) {
      lys[0] = minY;
      for (let i = 1; i < lys.length; i++) {
        lys[i] = Math.min(maxY, Math.max(lys[i], lys[i - 1] + MIN_GAP));
      }
    }
    for (let i = 0; i < visible.length; i++) {
      const m = visible[i];
      const ly = lys[i];
      const tw = ctx.measureText(m.label).width;
      ctx.fillStyle = 'rgba(10, 10, 15, 0.72)';
      ctx.fillRect(4, ly - 7, tw + 6, 14);
      ctx.fillStyle = m.color;
      ctx.fillText(m.label, 6, ly);
    }
  }

  // event pins along the price curve
  const points = markerPlotPoints(data.length, tick, asset?.markers);
  if (points.length) {
    const placed = [];
    const pinMinY = padT + 8;
    const pinMaxY = h - padB - 8;
    for (const { idx, marker: m } of points) {
      const px = x(idx);
      const bx = Math.max(10, Math.min(plotW - 10, px));
      const curveY = y(data[idx]);
      const dir = m.tone === 'good' ? -1 : 1;
      const collides = candY => placed.some(p => Math.abs(p.bx - bx) < 18 && Math.abs(p.py - candY) < 18);
      const candidates = [Math.max(pinMinY, Math.min(pinMaxY, curveY + dir * 16))];
      for (let d = 16; ; d += 18) {
        const cy = curveY + dir * d;
        if ((dir < 0 && cy < pinMinY) || (dir > 0 && cy > pinMaxY)) break;
        if (cy >= pinMinY && cy <= pinMaxY) candidates.push(cy);
      }
      for (let d = 16; ; d += 18) {
        const cy = curveY - dir * d;
        if ((dir > 0 && cy < pinMinY) || (dir < 0 && cy > pinMaxY)) break;
        if (cy >= pinMinY && cy <= pinMaxY) candidates.push(cy);
      }
      for (let cy = pinMinY; cy <= pinMaxY; cy += 18) candidates.push(cy);
      for (let cy = pinMinY; cy <= pinMaxY; cy += 9) candidates.push(cy);

      let py = candidates.find(cy => !collides(cy));
      if (py === undefined) {
        const near = placed.filter(p => Math.abs(p.bx - bx) < 18);
        py = candidates[0];
        let bestMinD = -1;
        for (const cy of candidates) {
          const minD = near.length ? Math.min(...near.map(p => Math.hypot(p.bx - bx, p.py - cy))) : Infinity;
          if (minD > bestMinD) { bestMinD = minD; py = cy; }
        }
      }
      placed.push({ px, bx, py, curveY, m });
    }
    for (const p of placed) {
      const toneColor = p.m.tone === 'good' ? COLORS.up : p.m.tone === 'bad' ? COLORS.down : '#ffcc33';
      ctx.strokeStyle = toneColor;
      ctx.globalAlpha = 0.65;
      ctx.beginPath();
      ctx.moveTo(p.px, p.curveY);
      ctx.lineTo(p.bx, p.py);
      ctx.stroke();
      ctx.globalAlpha = 1;

      ctx.fillStyle = toneColor;
      ctx.beginPath();
      ctx.arc(p.px, p.curveY, 2.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(15, 15, 23, 0.9)';
      ctx.strokeStyle = toneColor;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(p.bx, p.py, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.lineWidth = 1;

      ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = toneColor;
      ctx.fillText(p.m.icon || '•', p.bx, p.py + 0.5);
    }
    ctx.textAlign = 'left';
    canvas._pinHits = placed.map(p => ({ x: p.bx, y: p.py, curveY: p.curveY, r: 12, marker: p.m }));
  }

  // last price tag
  const ly = y(last);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(plotW, ly, 3.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(plotW + 2, ly - 9, padR - 4, 18);
  ctx.fillStyle = '#0a0a0f';
  ctx.fillText(fmtPrice(last), plotW + 6, ly);
}

export function drawSpark(canvas, asset) {
  const { ctx, w, h } = fitCanvas(canvas);
  const data = asset.history.slice(-80);
  const min = Math.min(...data), max = Math.max(...data);
  const range = max - min || 1;
  ctx.beginPath();
  data.forEach((p, i) => {
    const xx = (i / (data.length - 1)) * w;
    const yy = 2 + (1 - (p - min) / range) * (h - 4);
    i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy);
  });
  ctx.strokeStyle = asset.price >= asset.dayOpen ? COLORS.up : COLORS.down;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
