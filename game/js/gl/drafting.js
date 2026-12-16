// The chamber's line drawings, on 2D canvases: the paper's drafting grid and title block
// (baked, sits under the tracks), the experiment's hardware (baked per level) and the live
// parts on the overlay (detector meters, magnets, ghost, ripples, floating numbers).
import { RULES, SPECIES, THEME, LEVELS, WORLD } from '../data.js';

export const MONO = "'Plex Mono', 'IBM Plex Mono', ui-monospace, Menlo, Consolas, monospace";
export const STENCIL = "'Big Shoulders Stencil', 'Big Shoulders Stencil Display', 'Plex Mono', 'IBM Plex Mono', ui-monospace, monospace";
const INK = THEME.ink;
const TAU = Math.PI * 2;

export const worldT = (c, v) => c.setTransform(v.k, 0, 0, v.k, v.bx, v.by);
export const cssU = (v, n) => (n * v.dpr) / v.k;           // css px -> world units
const fsz = (v, units, minCss = 9) => Math.max(units, cssU(v, minCss));
const setFont = (c, v, units, { fam = MONO, weight = 500, minCss = 9 } = {}) => { c.font = `${weight} ${fsz(v, units, minCss)}px ${fam}`; };
const rgba = (hex, a) => {
  const h = hex.replace('#', '');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const INK_A = (a) => rgba(INK, a);

export function detSide(d) {
  if (d.w >= d.h) return d.y + d.h / 2 < WORLD.h / 2 ? 'top' : 'bottom';
  return d.x + d.w / 2 < WORLD.w / 2 ? 'left' : 'right';
}
export const SIDE_NORMAL = { top: [0, 1], bottom: [0, -1], left: [1, 0], right: [-1, 0] };

function hatch(c, x, y, w, h, gap, angle = Math.PI / 4) {
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.beginPath();
  const cx = x + w / 2; const cy = y + h / 2; const r = Math.hypot(w, h) / 2 + gap;
  const dx = Math.cos(angle); const dy = Math.sin(angle);
  for (let s = -r; s <= r; s += gap) {
    const px = cx - dy * s; const py = cy + dx * s;
    c.moveTo(px - dx * r, py - dy * r); c.lineTo(px + dx * r, py + dy * r);
  }
  c.stroke();
  c.restore();
}

function arrowHead(c, x, y, ang, len, wid) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x - Math.cos(ang) * len - Math.sin(ang) * wid, y - Math.sin(ang) * len + Math.cos(ang) * wid);
  c.lineTo(x - Math.cos(ang) * len + Math.sin(ang) * wid, y - Math.sin(ang) * len - Math.cos(ang) * wid);
  c.closePath();
  c.fill();
}

// Draws text made of coloured parts; returns its width. align: left | center | right.
function rich(c, parts, x, y, align = 'left') {
  const ws = parts.map((p) => c.measureText(p.t).width);
  const total = ws.reduce((a, b) => a + b, 0);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const prev = c.textAlign;
  c.textAlign = 'left';
  parts.forEach((p, i) => { c.fillStyle = p.c; c.fillText(p.t, cx, y); cx += ws[i]; });
  c.textAlign = prev;
  return total;
}

function plate(c, v, x, y, w, h, a = 0.78) {
  c.fillStyle = rgba(THEME.paperDeep, a);
  c.fillRect(x, y, w, h);
  c.strokeStyle = INK_A(0.45);
  c.lineWidth = cssU(v, 1);
  c.strokeRect(x, y, w, h);
}

// ---------------- paper layer: grid, ticks, coordinates, frame, title block ----------------
export function drawPaperLayer(c, v, levelIndex) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  worldT(c, v);
  const W = WORLD.w; const H = WORLD.h;
  const lw = cssU(v, 1);
  // fine 5-unit dotted lattice
  c.fillStyle = INK_A(0.07);
  const dot = cssU(v, 1);
  for (let x = 5; x < W; x += 10) for (let y = 5; y < H; y += 10) c.fillRect(x - dot / 2, y - dot / 2, dot, dot);
  // minor grid every 10
  c.strokeStyle = THEME.grid;
  c.lineWidth = lw;
  c.beginPath();
  for (let x = 10; x < W; x += 10) if ((x - 10) % 30) { c.moveTo(x, 0); c.lineTo(x, H); }
  for (let y = 10; y < H; y += 10) if (y % 30) { c.moveTo(0, y); c.lineTo(W, y); }
  c.stroke();
  // major grid every 30, centred on the beam axis (y 90) and x 160
  c.strokeStyle = THEME.gridMajor;
  c.lineWidth = cssU(v, 1.1);
  c.beginPath();
  for (let x = 10; x < W; x += 30) { c.moveTo(x, 0); c.lineTo(x, H); }
  for (let y = 30; y < H; y += 30) { c.moveTo(0, y); c.lineTo(W, y); }
  c.stroke();
  // registration crosses on major intersections
  c.strokeStyle = INK_A(0.34);
  c.lineWidth = cssU(v, 1);
  c.beginPath();
  for (let x = 10; x < W; x += 30) for (let y = 30; y < H; y += 30) { c.moveTo(x - 1.3, y); c.lineTo(x + 1.3, y); c.moveTo(x, y - 1.3); c.lineTo(x, y + 1.3); }
  c.stroke();
  // centre line of the chamber: dash-dot
  c.strokeStyle = INK_A(0.16);
  c.setLineDash([9, 2, 1.2, 2]);
  c.beginPath(); c.moveTo(0, H / 2); c.lineTo(W, H / 2); c.moveTo(W / 2, 0); c.lineTo(W / 2, H); c.stroke();
  c.setLineDash([]);
  // edge ticks
  c.strokeStyle = INK_A(0.4);
  c.beginPath();
  for (let x = 0; x <= W; x += 2) { const l = x % 10 === 0 ? 2.4 : x % 2 === 0 && x % 10 === 5 ? 1.6 : 1; c.moveTo(x, 0); c.lineTo(x, l); c.moveTo(x, H); c.lineTo(x, H - l); }
  for (let y = 0; y <= H; y += 2) { const l = y % 10 === 0 ? 2.4 : 1; c.moveTo(0, y); c.lineTo(l, y); c.moveTo(W, y); c.lineTo(W - l, y); }
  c.stroke();
  // frame: double rule
  c.strokeStyle = INK_A(0.55);
  c.lineWidth = cssU(v, 1.5);
  c.strokeRect(0.4, 0.4, W - 0.8, H - 0.8);
  c.strokeStyle = INK_A(0.22);
  c.lineWidth = cssU(v, 1);
  c.strokeRect(3.4, 3.4, W - 6.8, H - 6.8);
  // coordinates
  setFont(c, v, 2.1, { minCss: 8 });
  c.fillStyle = INK_A(0.36);
  c.textBaseline = 'top';
  c.textAlign = 'left';
  for (let x = 40; x < W - 20; x += 30) c.fillText(String(x), x + 0.8, 4.2);
  c.textBaseline = 'bottom';
  for (let y = 30; y < H; y += 30) c.fillText(String(y), 4.4, y - 0.6);
  c.setTransform(1, 0, 0, 1, 0, 0);
}

// Title block (bottom right). Lives on the crisp overlay with the level's hardware.
function drawTitleBlock(c, v, levelIndex) {
  worldT(c, v);
  c.textAlign = 'left';
  const lv = LEVELS[levelIndex] || LEVELS[0];
  const bx = 259; const by = 160; const bw = 54; const bh = 16;
  c.fillStyle = rgba(THEME.paperDeep, 0.35);
  c.fillRect(bx, by, bw, bh);
  c.strokeStyle = INK_A(0.42);
  c.lineWidth = cssU(v, 1);
  c.strokeRect(bx, by, bw, bh);
  c.beginPath();
  c.moveTo(bx, by + 5.6); c.lineTo(bx + bw, by + 5.6);
  c.moveTo(bx, by + 11); c.lineTo(bx + bw, by + 11);
  c.moveTo(bx + 38, by); c.lineTo(bx + 38, by + 5.6);
  c.moveTo(bx + 27, by + 11); c.lineTo(bx + 27, by + bh);
  c.stroke();
  c.textBaseline = 'middle';
  c.fillStyle = INK_A(0.6);
  setFont(c, v, 2.5, { fam: STENCIL, weight: 700, minCss: 8 });
  c.fillText('CLOUD CHAMBER', bx + 1.4, by + 2.9);
  setFont(c, v, 2.0, { minCss: 7 });
  c.fillStyle = INK_A(0.5);
  c.fillText(`SHEET ${levelIndex + 1}/${LEVELS.length}`, bx + 39.2, by + 2.9);
  setFont(c, v, 2.3, { weight: 600, minCss: 7.5 });
  c.fillStyle = INK_A(0.58);
  c.fillText(`EXP ${String(levelIndex + 1).padStart(2, '0')} · ${lv.name.toUpperCase()}`, bx + 1.4, by + 8.4);
  setFont(c, v, 1.9, { minCss: 7 });
  c.fillStyle = INK_A(0.45);
  c.fillText(`B ${RULES.field.toFixed(1)} · R ${RULES.magnetR}`, bx + 1.4, by + 13.6);
  c.fillText(`T ${lv.time}s · ×${lv.magnets}`, bx + 28.2, by + 13.6);
}

// ---------------- level layer: emitters, detector housings, lead ----------------
export function drawLevelLayer(c, v, level) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  worldT(c, v);
  const lw = cssU(v, 1);

  for (const r of level.lead) {
    c.fillStyle = rgba(THEME.lead, 0.93);
    c.fillRect(r.x, r.y, r.w, r.h);
    c.strokeStyle = INK_A(0.3);
    c.lineWidth = lw;
    hatch(c, r.x, r.y, r.w, r.h, 1.15, Math.PI / 4);
    hatch(c, r.x, r.y, r.w, r.h, 1.15, -Math.PI / 4);
    c.strokeStyle = INK_A(0.85);
    c.lineWidth = cssU(v, 1.5);
    c.strokeRect(r.x, r.y, r.w, r.h);
    c.strokeStyle = INK_A(0.35);
    c.lineWidth = lw;
    c.strokeRect(r.x + 0.9, r.y + 0.9, r.w - 1.8, r.h - 1.8);
    // label plate
    setFont(c, v, 2.8, { fam: STENCIL, weight: 700, minCss: 9 });
    const tw = c.measureText('Pb').width;
    const lx = r.x + r.w / 2; const ly = r.y + r.h / 2;
    plate(c, v, lx - tw / 2 - 1, ly - 2.2, tw + 2, 4.4, 0.95);
    c.fillStyle = INK;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('Pb', lx, ly + 0.1);
    // dimension along the long side
    const vert = r.h >= r.w;
    c.strokeStyle = INK_A(0.4);
    c.fillStyle = INK_A(0.4);
    c.lineWidth = lw;
    c.beginPath();
    if (vert) {
      const dx = r.x - 3 < 2 ? r.x + r.w + 3 : r.x - 3;
      c.moveTo(dx, r.y); c.lineTo(dx, r.y + r.h);
      c.moveTo(dx - 1.2, r.y); c.lineTo(dx + 1.2, r.y); c.moveTo(dx - 1.2, r.y + r.h); c.lineTo(dx + 1.2, r.y + r.h);
      c.stroke();
      arrowHead(c, dx, r.y, -Math.PI / 2, 1.6, 0.6); arrowHead(c, dx, r.y + r.h, Math.PI / 2, 1.6, 0.6);
      setFont(c, v, 1.9, { minCss: 7.5 });
      c.save(); c.translate(dx - 0.8, r.y + r.h / 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'center'; c.textBaseline = 'bottom';
      c.fillText(`${r.h}`, 0, 0);
      c.restore();
    } else {
      const dy = r.y - 3;
      c.moveTo(r.x, dy); c.lineTo(r.x + r.w, dy); c.stroke();
      arrowHead(c, r.x, dy, Math.PI, 1.6, 0.6); arrowHead(c, r.x + r.w, dy, 0, 1.6, 0.6);
      setFont(c, v, 1.9, { minCss: 7.5 });
      c.textAlign = 'center'; c.textBaseline = 'bottom';
      c.fillText(`${r.w}`, r.x + r.w / 2, dy - 0.4);
    }
  }

  level.detectors.forEach((d) => {
    const side = detSide(d);
    c.fillStyle = rgba(THEME.paperDeep, 0.8);
    c.fillRect(d.x, d.y, d.w, d.h);
    c.strokeStyle = INK_A(0.26);
    c.lineWidth = lw;
    hatch(c, d.x, d.y, d.w, d.h, 1.3, side === 'top' || side === 'bottom' ? Math.PI / 4 : -Math.PI / 4);
    c.strokeStyle = INK_A(0.85);
    c.lineWidth = cssU(v, 1.4);
    c.strokeRect(d.x, d.y, d.w, d.h);
    // extension lines at each end, pointing into the chamber
    const [nx, ny] = SIDE_NORMAL[side];
    c.strokeStyle = INK_A(0.55);
    c.lineWidth = lw;
    c.beginPath();
    const ends = d.w >= d.h ? [[d.x, side === 'top' ? d.y + d.h : d.y], [d.x + d.w, side === 'top' ? d.y + d.h : d.y]]
      : [[side === 'left' ? d.x + d.w : d.x, d.y], [side === 'left' ? d.x + d.w : d.x, d.y + d.h]];
    for (const [ex, ey] of ends) { c.moveTo(ex, ey); c.lineTo(ex + nx * 3.2, ey + ny * 3.2); }
    c.stroke();
    // need-ticks along the inner edge: one per 10 counts
    const steps = Math.min(16, Math.max(1, Math.round(d.need / 10)));
    c.beginPath();
    for (let k = 1; k < steps; k++) {
      const f = k / steps;
      if (d.w >= d.h) { const x = d.x + d.w * f; const y = side === 'top' ? d.y + d.h : d.y; c.moveTo(x, y); c.lineTo(x, y + ny * 1.3); }
      else { const y = d.y + d.h * (1 - f); const x = side === 'left' ? d.x + d.w : d.x; c.moveTo(x, y); c.lineTo(x + nx * 1.3, y); }
    }
    c.stroke();
  });

  level.emitters.forEach((e, i) => {
    c.save();
    c.translate(e.x, e.y);
    c.rotate(e.angle);
    // body (mostly inside the wall)
    c.fillStyle = rgba(THEME.paperDeep, 0.95);
    c.fillRect(-14, -6, 15, 12);
    c.strokeStyle = INK_A(0.3);
    c.lineWidth = lw;
    hatch(c, -14, -6, 15, 12, 1.2);
    c.strokeStyle = INK_A(0.9);
    c.lineWidth = cssU(v, 1.5);
    c.strokeRect(-14, -6, 15, 12);
    // collimator plates
    c.fillStyle = rgba(THEME.paperDeep, 0.95);
    c.fillRect(1, -4.4, 5.5, 2.4); c.fillRect(1, 2, 5.5, 2.4);
    c.strokeRect(1, -4.4, 5.5, 2.4); c.strokeRect(1, 2, 5.5, 2.4);
    // beam axis: dash-dot centre line
    c.strokeStyle = INK_A(0.35);
    c.lineWidth = lw;
    c.setLineDash([4, 1.2, 0.8, 1.2]);
    c.beginPath(); c.moveTo(-12, 0); c.lineTo(34, 0); c.stroke();
    c.setLineDash([]);
    // arrow
    c.strokeStyle = INK_A(0.95);
    c.fillStyle = INK_A(0.95);
    c.lineWidth = cssU(v, 1.6);
    c.beginPath(); c.moveTo(9, -8.5); c.lineTo(19, -8.5); c.stroke();
    arrowHead(c, 21, -8.5, 0, 2.6, 1.1);
    // angle mark
    if (Math.abs(e.angle) > 0.01) {
      c.restore(); c.save(); c.translate(e.x, e.y);
      c.strokeStyle = INK_A(0.45); c.lineWidth = lw;
      c.beginPath(); c.moveTo(0, 0); c.lineTo(28, 0); c.stroke();
      c.beginPath(); c.arc(0, 0, 25, Math.min(0, e.angle), Math.max(0, e.angle)); c.stroke();
      setFont(c, v, 1.9, { minCss: 7.5 });
      c.fillStyle = INK_A(0.6);
      c.textBaseline = e.angle > 0 ? 'bottom' : 'top';
      c.textAlign = 'left';
      c.fillText(`${Math.round(Math.abs(e.angle) * 180 / Math.PI)}°`, 27, e.angle > 0 ? -0.4 : 0.4);
    }
    c.restore();
    // labels (unrotated)
    worldT(c, v);
    const ids = Object.keys(e.mix);
    setFont(c, v, 3.6, { weight: 700, minCss: 11 });
    c.textBaseline = 'bottom';
    const lx = e.x + 6.5 + 3; const ly = e.y + Math.sin(e.angle) * 10 - 10.5;
    const parts = [];
    ids.forEach((s, k) => { if (k) parts.push({ t: ' ', c: INK }); parts.push({ t: SPECIES[s].sym, c: THEME.tracks[s] }); });
    rich(c, parts, lx, ly, 'left');
    setFont(c, v, 1.95, { minCss: 7.5 });
    c.fillStyle = INK_A(0.55);
    c.textBaseline = 'top';
    c.textAlign = 'left';
    c.fillText(`SRC ${String.fromCharCode(65 + i)} · ${e.rate}/s`, e.x + 1.5, e.y + Math.sin(e.angle) * 4 + 7.5);
  });
  drawTitleBlock(c, v, Math.max(0, LEVELS.indexOf(level)));
  c.setTransform(1, 0, 0, 1, 0, 0);
}

// ---------------- live layer ----------------
function detLabelAt(d, side) {
  const cx = d.x + d.w / 2; const cy = d.y + d.h / 2;
  if (side === 'top') return { x: cx, y: d.y + d.h + 4.6, align: 'center' };
  if (side === 'bottom') return { x: cx, y: d.y - 4.6, align: 'center' };
  if (side === 'left') return { x: d.x + d.w + 3, y: cy, align: 'left' };
  return { x: d.x - 3, y: cy, align: 'right' };
}
export { detLabelAt };

function drawDetectors(c, v, sc, game) {
  const lv = game.level;
  lv.detectors.forEach((d, i) => {
    const side = detSide(d);
    const st = sc.det[i] || { disp: 0, good: 0, bad: 0, bump: 0, full: 0 };
    const f = Math.max(0, Math.min(1, st.disp / d.need));
    const horiz = d.w >= d.h;
    const ins = 0.9;
    // fill bar
    const fx = d.x + ins; const fy = d.y + ins; const fw = d.w - ins * 2; const fh = d.h - ins * 2;
    c.fillStyle = INK_A(0.88);
    if (horiz) c.fillRect(fx, fy, fw * f, fh);
    else c.fillRect(fx, fy + fh * (1 - f), fw, fh * f);
    if (st.full > 0) {
      // full: a solid, steady green glow over the whole housing (a slow breath, no flicker)
      const breath = 0.5 + 0.5 * Math.sin(sc.time * 2.4);
      c.save();
      c.shadowColor = THEME.good;
      c.shadowBlur = (16 + 8 * breath) * v.dpr * st.full;
      c.fillStyle = rgba(THEME.good, (0.82 + 0.12 * breath) * st.full);
      c.fillRect(d.x, d.y, d.w, d.h);
      c.restore();
      // a bright sheen sweeping along it
      const sh = (sc.time * 0.7) % 1.6 - 0.3;
      c.save(); c.beginPath(); c.rect(d.x, d.y, d.w, d.h); c.clip();
      c.fillStyle = `rgba(255,255,255,${0.45 * st.full})`;
      if (horiz) c.fillRect(d.x + d.w * sh, d.y, Math.max(3, d.w * 0.08), d.h);
      else c.fillRect(d.x, d.y + d.h * (1 - sh), d.w, Math.max(3, d.h * 0.08));
      c.restore();
    }
    if (st.bad > 0.01) { c.fillStyle = rgba(THEME.bad, 0.65 * st.bad); c.fillRect(d.x, d.y, d.w, d.h); }
    if (st.good > 0.01 || st.full > 0) {
      c.save();
      c.shadowColor = THEME.good;
      c.shadowBlur = 14 * v.dpr * Math.max(st.good, st.full * 0.6);
      c.strokeStyle = rgba(THEME.good, Math.min(1, 0.4 + st.good + st.full * 0.4));
      c.lineWidth = cssU(v, 2);
      c.strokeRect(d.x, d.y, d.w, d.h);
      c.restore();
    }
    // label plate: species + count
    const L = detLabelAt(d, side);
    const n = Math.round(st.disp);
    const done = game.filled[i] >= d.need;
    setFont(c, v, 3.1, { weight: 700, minCss: 10.5 });
    const parts = [];
    d.accept.forEach((s, k) => { if (k) parts.push({ t: ' ', c: INK }); parts.push({ t: SPECIES[s].sym, c: THEME.tracks[s] }); });
    const symW = parts.reduce((a, p) => a + c.measureText(p.t).width, 0);
    setFont(c, v, 2.5, { weight: 600, minCss: 9 });
    const cnt = done ? ' FULL' : ` ${n}/${d.need}`;
    const cntW = c.measureText(cnt).width;
    const tw = symW + cntW; const ph = 4.8; const padX = 1.4;
    const sc2 = 1 + st.bump * 0.18;
    let x0 = L.align === 'center' ? L.x - tw / 2 : L.align === 'right' ? L.x - tw : L.x;
    c.save();
    c.translate(L.x, L.y); c.scale(sc2, sc2); c.translate(-L.x, -L.y);
    plate(c, v, x0 - padX, L.y - ph / 2, tw + padX * 2, ph, 0.82);
    if (done) { c.strokeStyle = rgba(THEME.good, 0.9); c.lineWidth = cssU(v, 1.2); c.strokeRect(x0 - padX, L.y - ph / 2, tw + padX * 2, ph); }
    c.textBaseline = 'middle';
    setFont(c, v, 3.1, { weight: 700, minCss: 10.5 });
    rich(c, parts, x0, L.y + 0.15, 'left');
    setFont(c, v, 2.5, { weight: 600, minCss: 9 });
    c.fillStyle = done ? THEME.good : INK_A(0.85);
    c.textAlign = 'left';
    c.fillText(cnt, x0 + symW, L.y + 0.15);
    c.restore();
    if (done && st.stamp >= 0) {
      // rubber stamp with a check mark, slammed down next to the label
      const right = L.align !== 'right';
      const sx = right ? x0 + tw + padX + 5.2 : x0 - padX - 5.2;
      drawStamp(c, v, sx, L.y, st.stamp);
    }
  });
}

function drawStamp(c, v, x, y, t) {
  // t: 0..1 animation. Drops from big and faint to its size with a small overshoot.
  const e = Math.min(1, t / 0.55);
  const s = e < 1 ? 2.4 - 1.5 * e * e : 0.9 + 0.1 * Math.min(1, (t - 0.55) / 0.45);
  const a = Math.min(1, e * 1.6);
  const r = 3.6;
  c.save();
  c.translate(x, y);
  c.rotate(-0.18);
  c.scale(s, s);
  c.globalAlpha = a;
  c.shadowColor = THEME.good;
  c.shadowBlur = 8 * v.dpr;
  c.fillStyle = rgba(THEME.paperDeep, 0.9);
  c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill();
  c.strokeStyle = THEME.good;
  c.lineWidth = cssU(v, 1.6);
  c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke();
  c.lineWidth = cssU(v, 0.8);
  c.beginPath(); c.arc(0, 0, r - 0.9, 0, TAU); c.stroke();
  c.lineWidth = cssU(v, 2.4);
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(-1.7, 0.1); c.lineTo(-0.5, 1.4); c.lineTo(1.9, -1.5); c.stroke();
  c.restore();
}

function curlArrows(c, v, x, y, r, sign, time, alpha, color) {
  const dir = sign > 0 ? 1 : -1; // +1: clockwise on screen (angle increasing, y down)
  const span = 0.95;
  const base = time * 0.55 * dir;
  c.strokeStyle = rgba(color, alpha);
  c.fillStyle = rgba(color, alpha);
  c.lineWidth = cssU(v, 1.4);
  for (let k = 0; k < 3; k++) {
    const a0 = base + k * TAU / 3;
    const a1 = a0 + span * dir;
    c.beginPath();
    c.arc(x, y, r, a0, a1, dir < 0);
    c.stroke();
    const hx = x + Math.cos(a1) * r; const hy = y + Math.sin(a1) * r;
    const tang = a1 + dir * Math.PI / 2;
    arrowHead(c, hx + Math.cos(tang) * 0.6, hy + Math.sin(tang) * 0.6, tang, 2.4, 1.05);
    // a tiny "+" at the tail: these arrows show positive charges
    const tx = x + Math.cos(a0) * (r - 2.4); const ty = y + Math.sin(a0) * (r - 2.4);
    c.beginPath();
    c.moveTo(tx - 0.8, ty); c.lineTo(tx + 0.8, ty); c.moveTo(tx, ty - 0.8); c.lineTo(tx, ty + 0.8);
    c.stroke();
  }
}

function centerSymbol(c, v, x, y, sign, alpha) {
  c.strokeStyle = INK_A(alpha);
  c.fillStyle = rgba(THEME.paperDeep, 0.85);
  c.lineWidth = cssU(v, 1.6);
  c.beginPath(); c.arc(x, y, 3.4, 0, TAU); c.fill(); c.stroke();
  if (sign > 0) {
    c.fillStyle = INK_A(alpha);
    c.beginPath(); c.arc(x, y, 1.15, 0, TAU); c.fill();
  } else {
    const q = 2.2;
    c.beginPath(); c.moveTo(x - q, y - q); c.lineTo(x + q, y + q); c.moveTo(x + q, y - q); c.lineTo(x - q, y + q); c.stroke();
  }
}

export function drawMagnet(c, v, m, { time, hover, drag, ghost = false, index = 0, pulse = 9 }) {
  const R = RULES.magnetR;
  const hi = hover || drag;
  const a = ghost ? 0.42 : hi ? 1 : 0.8;
  c.save();
  if (hi && !ghost) { c.shadowColor = 'rgba(200,225,255,0.8)'; c.shadowBlur = 10 * v.dpr; }
  if (ghost) c.setLineDash([2.2, 1.6]);
  c.strokeStyle = INK_A(a);
  c.lineWidth = cssU(v, hi ? 2.2 : 1.6);
  c.beginPath(); c.arc(m.x, m.y, R, 0, TAU); c.stroke();
  c.restore();
  if (!ghost) {
    c.strokeStyle = INK_A(a * 0.38);
    c.lineWidth = cssU(v, 1);
    c.beginPath(); c.arc(m.x, m.y, R + 1.4, 0, TAU); c.stroke();
    // graduations
    c.strokeStyle = INK_A(a * 0.6);
    c.beginPath();
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * TAU; const l = k % 6 === 0 ? 2.8 : 1.3;
      c.moveTo(m.x + Math.cos(ang) * R, m.y + Math.sin(ang) * R);
      c.lineTo(m.x + Math.cos(ang) * (R - l), m.y + Math.sin(ang) * (R - l));
    }
    c.stroke();
  }
  const arrowCol = m.sign > 0 ? THEME.tracks.ep : THEME.tracks.ep;
  curlArrows(c, v, m.x, m.y, R * 0.62, m.sign, time, ghost ? 0.4 : hi ? 1 : 0.85, arrowCol);
  centerSymbol(c, v, m.x, m.y, m.sign, a);
  // leader label
  if (!ghost) {
    const right = m.x < WORLD.w - 70; const up = m.y > 40;
    const ang = (right ? -1 : -1) * (Math.PI / 4) * (up ? 1 : -1) + (right ? 0 : Math.PI);
    const sx = m.x + Math.cos(ang) * (R + 1.4); const sy = m.y + Math.sin(ang) * (R + 1.4);
    const ex = sx + Math.cos(ang) * 4.5; const ey = sy + Math.sin(ang) * 4.5;
    const hx = ex + (right ? 7 : -7);
    c.strokeStyle = INK_A(a * 0.7);
    c.lineWidth = cssU(v, 1);
    c.beginPath(); c.moveTo(sx, sy); c.lineTo(ex, ey); c.lineTo(hx, ey); c.stroke();
    c.fillStyle = INK_A(a * 0.7);
    c.beginPath(); c.arc(sx, sy, 0.6, 0, TAU); c.fill();
    setFont(c, v, 2.4, { weight: 600, minCss: 8.5 });
    const label = `M${index + 1} ${m.sign > 0 ? '⊙ +B' : '⊗ −B'}`;
    const lx = hx + (right ? -6.5 : 6.5);
    const lw = c.measureText(label).width;
    // a dark plate so the label reads over a bright beam
    c.fillStyle = rgba(THEME.paperDeep, 0.72 * a);
    const fh = fsz(v, 2.4, 8.5);
    c.fillRect(right ? lx - 0.6 : lx - lw - 0.6, ey - 0.3 - fh * 1.05, lw + 1.2, fh * 1.05);
    c.fillStyle = INK_A(a);
    c.textAlign = right ? 'left' : 'right';
    c.textBaseline = 'bottom';
    c.fillText(label, lx, ey - 0.5);
  }
  // radius dimension on hover / drag / ghost
  if (hi || ghost) {
    const ang = Math.PI * 0.82;
    const ex = m.x + Math.cos(ang) * R; const ey = m.y + Math.sin(ang) * R;
    c.strokeStyle = INK_A(0.6); c.fillStyle = INK_A(0.6);
    c.lineWidth = cssU(v, 1);
    c.beginPath(); c.moveTo(m.x + Math.cos(ang) * 4, m.y + Math.sin(ang) * 4); c.lineTo(ex, ey); c.stroke();
    arrowHead(c, ex, ey, ang, 1.8, 0.7);
    setFont(c, v, 2.1, { minCss: 8 });
    c.save();
    c.translate(m.x + Math.cos(ang) * R * 0.55, m.y + Math.sin(ang) * R * 0.55);
    c.rotate(ang - Math.PI);
    c.textAlign = 'center'; c.textBaseline = 'bottom';
    c.fillText(`R${R}`, 0, -0.5);
    c.restore();
  }
  if (drag) {
    c.save();
    c.strokeStyle = INK_A(0.35);
    c.lineWidth = cssU(v, 1);
    c.setLineDash([1.5, 1.5]);
    c.beginPath();
    c.moveTo(0, m.y); c.lineTo(m.x - R - 2, m.y); c.moveTo(m.x + R + 2, m.y); c.lineTo(WORLD.w, m.y);
    c.moveTo(m.x, 0); c.lineTo(m.x, m.y - R - 2); c.moveTo(m.x, m.y + R + 2); c.lineTo(m.x, WORLD.h);
    c.stroke();
    c.restore();
    setFont(c, v, 2.2, { weight: 600, minCss: 8.5 });
    c.fillStyle = INK_A(0.85);
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillText(`x ${m.x.toFixed(0)}  y ${m.y.toFixed(0)}`, m.x + 4.5, m.y + 4.5);
  }
  if (pulse < 0.5 && !ghost) {
    // flash of the centre symbol after a flip
    c.strokeStyle = INK_A(1 - pulse * 2);
    c.lineWidth = cssU(v, 2);
    c.beginPath(); c.arc(m.x, m.y, 3.4 + pulse * 14, 0, TAU); c.stroke();
  }
}

export function drawLive(c, v, sc, game) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  // the experiment's hardware, drawn in with a sweeping pen when a level opens
  if (sc.levelCanvas) {
    const r = sc.reveal;
    if (r >= 1) c.drawImage(sc.levelCanvas, 0, 0);
    else {
      const e = 1 - (1 - r) ** 3;
      const w = Math.max(1, Math.round(c.canvas.width * e));
      c.drawImage(sc.levelCanvas, 0, 0, w, c.canvas.height, 0, 0, w, c.canvas.height);
      c.fillStyle = `rgba(232,241,255,${0.5 * (1 - r)})`;
      c.fillRect(w - 2 * v.dpr, 0, 2 * v.dpr, c.canvas.height);
    }
  }
  worldT(c, v);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  drawDetectors(c, v, sc, game);

  // ripples
  for (const rp of sc.ripples) {
    const e = rp.t / rp.life;
    const R = RULES.magnetR;
    const col = rp.sign > 0 ? THEME.tracks.ep : THEME.tracks.em;
    c.strokeStyle = rgba(rp.kind === 'remove' ? THEME.bad : col, (1 - e) ** 2 * 0.9);
    c.lineWidth = cssU(v, 2.5 * (1 - e) + 0.6);
    if (rp.kind === 'remove') { c.setLineDash([2, 2]); c.beginPath(); c.arc(rp.x, rp.y, R * (1 - e * 0.8), 0, TAU); c.stroke(); c.setLineDash([]); }
    else {
      const ee = 1 - (1 - e) ** 3;
      c.beginPath(); c.arc(rp.x, rp.y, R * (0.25 + 1.05 * ee), 0, TAU); c.stroke();
      if (rp.kind === 'flip') { c.beginPath(); c.arc(rp.x, rp.y, R * (0.1 + 0.8 * ee), 0, TAU); c.stroke(); }
    }
  }

  game.magnets.forEach((m, i) => drawMagnet(c, v, m, {
    time: sc.time, index: i, hover: sc.hoverId === m.id, drag: sc.dragId === m.id, pulse: sc.pulse.get(m.id) ?? 9,
  }));

  // ghost preview
  const g = sc.hoverPoint;
  if (g && game.phase === 'run' && game.magnetsLeft > 0 && sc.dragId == null && sc.hoverId == null) {
    drawMagnet(c, v, { x: g.x, y: g.y, sign: 1 }, { time: sc.time, ghost: true });
    c.strokeStyle = INK_A(0.55);
    c.lineWidth = cssU(v, 1);
    c.beginPath(); c.moveTo(g.x - 5, g.y); c.lineTo(g.x + 5, g.y); c.moveTo(g.x, g.y - 5); c.lineTo(g.x, g.y + 5); c.stroke();
  }
  // hovered magnet hint: only while hovering, and only for the first few interactions (scene.hintA)
  if (sc.hoverId != null && sc.dragId == null && sc.hintA > 0.01 && game.phase === 'run') {
    const m = game.magnets.find((k) => k.id === sc.hoverId);
    if (m) {
      c.save();
      c.globalAlpha = sc.hintA;
      setFont(c, v, 2.1, { minCss: 9 });
      const t = 'CLICK flip · DRAG move · RIGHT-CLICK remove';
      const tw = c.measureText(t).width;
      const below = m.y + RULES.magnetR + 8 < WORLD.h;
      const y = below ? m.y + RULES.magnetR + 4.5 : m.y - RULES.magnetR - 4.5;
      const x = Math.max(tw / 2 + 2, Math.min(WORLD.w - tw / 2 - 2, m.x));
      plate(c, v, x - tw / 2 - 1.2, y - 2.3, tw + 2.4, 4.6, 0.85);
      c.fillStyle = INK_A(0.9);
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(t, x, y + 0.1);
      c.restore();
    }
  }

  // floating numbers and pair notes
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const fl of sc.floaters) {
    const e = fl.t / fl.life;
    const a = e < 0.15 ? e / 0.15 : (1 - e) ** 1.5;
    const x = fl.x + fl.dx * (1 - (1 - e) ** 2);
    const y = fl.y + fl.dy * (1 - (1 - e) ** 2);
    setFont(c, v, fl.size, { weight: 700, minCss: fl.minCss || 10 });
    c.lineWidth = cssU(v, 3);
    c.strokeStyle = rgba(THEME.paperDeep, 0.85 * a);
    c.strokeText(fl.text, x, y);
    c.fillStyle = rgba(fl.color, a);
    c.fillText(fl.text, x, y);
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
}
