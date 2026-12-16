// The DOM layer over the chamber: per-detector "+n" floaters, the first-magnet hint and the
// banners. Positions come from the scene (world -> CSS px inside the stage box).
import { WORLD, RULES } from './data.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function sideOf(d) {
  if (d.y <= 0) return 'top';
  if (d.y + d.h >= WORLD.h) return 'bottom';
  if (d.x + d.w >= WORLD.w) return 'right';
  if (d.x <= 0) return 'left';
  return 'top';
}

// CSS px per world unit, and the stage font scale.
function metrics(scene) {
  const a = scene.toCss(0, 0); const b = scene.toCss(100, 0);
  const fs = Number(getComputedStyle(document.documentElement).getPropertyValue('--fs')) || 1;
  const H = $('stageWrap').clientHeight;
  return { k: (b.x - a.x) / 100, fs: Math.min(fs, H / 420) }; // small stages get smaller type
}

// Where a detector's floaters start (just past its label plate, inside the chamber) and the
// unit direction they rise in (into the chamber, away from the wall).
function anchor(scene, d, digits) {
  const { k, fs } = metrics(scene);
  const side = sideOf(d);
  const half = 13 * fs;                             // half the floater's height
  const plate = Math.max(2.4 * k, 7.5);              // half the label plate's height (it has a min font size)
  const cx = d.x + d.w / 2; const cy = d.y + d.h / 2;
  if (side === 'top' || side === 'bottom') {
    const ly = scene.toCss(0, side === 'top' ? d.y + d.h + 4.6 : d.y - 4.6).y;
    const s = side === 'top' ? 1 : -1;
    return { x: scene.toCss(cx, 0).x, y: ly + s * (plate + 6 + half), ux: 0, uy: s, fs };
  }
  const lx = scene.toCss(side === 'right' ? d.x - 3 : d.x + d.w + 3, 0).x;
  const s = side === 'right' ? -1 : 1;
  const f1 = Math.max(3.1 * k, 10.5); const f2 = Math.max(2.5 * k, 9);
  const labelW = 2.2 * 0.62 * f1 + (digits * 2 + 2) * 0.62 * f2 + 2.8 * k;
  return { x: lx + s * (labelW + 8 + 24 * fs), y: scene.toCss(0, cy).y, ux: s, uy: 0, fs };
}

// ---------- floaters: one number per detector, merged over a short window ----------
// Each detector keeps a short stack of numbers. The newest sits at the anchor and soaks up
// hits for WINDOW ms, then rises into the chamber; older ones are pushed ahead so they never
// overlap. Positions are set every frame (update) so the spacing is exact.
const WINDOW = 250;
const LIFE = 1100;
let live = []; // det -> [{el, b, s, born, pts, bad, a}] newest first

export function clearFloaters() { live = []; $('floaters').textContent = ''; }

// pts = points scored on this detector since the last call, bad = wrong particles.
export function detFloat(scene, det, d, hx, hy, pts, bad) {
  const now = performance.now();
  const list = live[det] || (live[det] = []);
  let f = list[0];
  if (!f || now - f.born > WINDOW) {
    const el = document.createElement('div');
    el.className = 'floater det';
    el.innerHTML = '<b></b><s></s>';
    $('floaters').appendChild(el);
    f = { el, b: el.children[0], s: el.children[1], born: now, pts: 0, bad: 0, a: anchor(scene, d, String(d.need).length), size: 0 };
    list.unshift(f);
    if (list.length > 6) list.pop().el.remove();
  }
  f.pts += pts; f.bad += bad;
  f.b.textContent = f.pts ? `+${f.pts}` : '';
  f.s.textContent = f.bad ? `−${f.bad}` : '';
  f.el.classList.toggle('only-bad', !f.pts);
  // bigger merges read bigger (up to +45%)
  f.el.style.fontSize = `${(22 * f.a.fs * (1 + Math.min(0.45, Math.log10(1 + f.pts) * 0.28))).toFixed(1)}px`;
  f.b.classList.remove('pop'); void f.b.offsetWidth; f.b.classList.add('pop');
  f.size = f.a.ux ? f.el.offsetWidth : f.el.offsetHeight;
}

// An experiment cleared: let the numbers still in the air fade out quickly.
export function retireFloaters() {
  const now = performance.now();
  for (const list of live) if (list) for (const f of list) f.born = Math.min(f.born, now - LIFE * 0.8);
}

const ease = (u) => 1 - (1 - u) ** 3;
// Call every frame: rise, keep the gaps, fade, retire.
export function updateFloaters() {
  const now = performance.now();
  const box = $('stageWrap');
  const W = box.clientWidth; const H = box.clientHeight;
  live.forEach((list, det) => {
    if (!list) return;
    let prev = null;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      const age = (now - f.born) / LIFE;
      if (age >= 1) { f.el.remove(); list.length = i; break; }
      const drift = 70 * f.a.fs;
      let off = ease(age) * drift;
      if (prev) off = Math.max(off, prev.off + (prev.size + f.size) / 2 + 4 * f.a.fs);
      f.off = off;
      // never reach the middle of the chamber (top and bottom stacks must not meet)
      const room = f.a.ux ? W * 0.17 : H * 0.3;
      if (off > room && age < 0.9) f.born = Math.min(f.born, now - LIFE * 0.9);
      const x = clamp(f.a.x + f.a.ux * off, 20, W - 20); const y = clamp(f.a.y + f.a.uy * off, 12, H - 12);
      const fade = age < 0.72 ? 1 : 1 - (age - 0.72) / 0.28;
      const grow = age < 0.08 ? 0.6 + age / 0.08 * 0.4 : 1;
      f.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${grow.toFixed(3)})`;
      f.el.style.opacity = (fade * Math.min(1, age / 0.06 + 0.3)).toFixed(3);
      prev = f;
    }
    if (!list.length) live[det] = null;
  });
}

// Free-floating text (CSS px inside the stage box), for one-off notes.
export function floater(x, y, text, kind = '') {
  const box = $('floaters');
  if (box.childElementCount > 40) return;
  const el = document.createElement('div');
  el.className = `floater ${kind}`;
  el.textContent = text;
  el.style.left = `${x}px`; el.style.top = `${y}px`;
  box.appendChild(el);
  setTimeout(() => el.remove(), 1000);
}

// ---------- first-magnet hint (experiment 1, until the first placement) ----------
export const HINT_AT = { x: 200, y: 90 };
let hintOn = false;
export function hint(scene, on) {
  const el = $('hint');
  if (on) {
    const c = scene.toCss(HINT_AT.x, HINT_AT.y);
    const r = metrics(scene).k * RULES.magnetR;
    el.style.left = `${c.x}px`; el.style.top = `${c.y}px`;
    el.style.setProperty('--r', `${r}px`);
    const box = $('stageWrap');
    el.classList.toggle('left', c.x + r * 0.55 + 250 > box.clientWidth);
    el.classList.toggle('below', c.y - r - 70 < 0);
  }
  if (on !== hintOn) {
    hintOn = on;
    el.classList.toggle('on', on);
    if (on) el.querySelector('b').textContent = matchMedia('(pointer: coarse)').matches ? 'TAP HERE' : 'CLICK HERE';
  }
}

// ---------- banners ----------
export function banner(text, kind = '', sub = '') {
  const el = $('banner');
  el.className = `banner ${kind}`;
  el.innerHTML = `<div class="bn-t">${text}</div>${sub ? `<small>${sub}</small>` : ''}`;
  void el.offsetWidth;
  el.classList.add('show');
}

// Experiment cleared: the time bonus counts up under the word.
export function clearedBanner(bonus, secs) {
  const el = $('banner');
  el.className = 'banner win long';
  el.innerHTML = `<div class="bn-t">CLEARED</div>
    <div class="bn-bonus"><span>TIME BONUS</span><b>+0</b><i>${secs} s × ${RULES.bonusPerSecond}</i></div>`;
  void el.offsetWidth;
  el.classList.add('show');
  const b = el.querySelector('b');
  const t0 = performance.now();
  const tick = (now) => {
    if (!b.isConnected) return;
    const u = Math.min(1, (now - t0 - 250) / 700);
    b.textContent = `+${Math.round(bonus * Math.max(0, 1 - (1 - u) ** 3))}`;
    if (u < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
export function hideBanner() { $('banner').classList.remove('show'); }
