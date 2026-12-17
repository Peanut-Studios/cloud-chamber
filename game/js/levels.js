// The level-select sheet ("RUN SHEETS"): experiment cards grouped by chapter, each with a
// small drafted plate of its geometry drawn from LEVELS, best score and stars. Pure strings.
import { LEVELS, SPECIES, THEME, WORLD, RULES } from './data.js';
import * as pr from './progress.js';

const pad2 = (n) => String(n).padStart(2, '0');
const f1 = (n) => Math.round(n * 10) / 10;

export const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.9l-6.4 3.5 1.4-7.1-5.3-5 7.2-.9z"/></svg>';
export function starRow(n, cls = 'stars') {
  let h = '';
  for (let k = 0; k < 3; k++) h += `<i class="${k < n ? 'on' : ''}">${STAR}</i>`;
  return `<span class="${cls}" aria-label="${n} of 3 stars">${h}</span>`;
}
const LOCK = '<svg class="lc-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10.5" rx="1.5"/><path d="M8 10.5V7.4a4 4 0 0 1 8 0v3.1"/><circle cx="12" cy="15.2" r="1.4"/><path d="M12 16.4v2"/></svg>';

// Blend the track tints of a mix (weights) into one beam colour.
function mixColor(mix) {
  let r = 0; let g = 0; let b = 0; let w = 0;
  for (const [s, k] of Object.entries(mix)) {
    const c = (THEME.tracks[s] || '#ffffff').replace('#', '');
    r += parseInt(c.slice(0, 2), 16) * k; g += parseInt(c.slice(2, 4), 16) * k; b += parseInt(c.slice(4, 6), 16) * k; w += k;
  }
  w = w || 1;
  return `rgb(${Math.round(r / w)},${Math.round(g / w)},${Math.round(b / w)})`;
}

// How far a straight ray from (x, y) at angle a travels before it leaves the chamber.
function rayLen(x, y, a) {
  const dx = Math.cos(a); const dy = Math.sin(a);
  let t = 400;
  if (dx > 1e-6) t = Math.min(t, (WORLD.w - x) / dx); else if (dx < -1e-6) t = Math.min(t, -x / dx);
  if (dy > 1e-6) t = Math.min(t, (WORLD.h - y) / dy); else if (dy < -1e-6) t = Math.min(t, -y / dy);
  return Math.max(0, t);
}

// A drafted plate of one experiment: grid, lead, detectors in their species tints, emitters
// with a dashed sight line of the unbent beam.
export function thumbSvg(lv) {
  const W = WORLD.w; const H = WORLD.h;
  let s = `<svg class="lc-thumb" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">`;
  s += `<rect width="${W}" height="${H}" class="th-paper"/>`;
  let grid = '';
  for (let x = 40; x < W; x += 40) grid += `M${x} 0V${H}`;
  for (let y = 45; y < H; y += 45) grid += `M0 ${y}H${W}`;
  s += `<path d="${grid}" class="th-grid"/>`;
  for (const l of lv.lead || []) s += `<rect x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" class="th-lead"/>`;
  for (const d of lv.detectors) {
    const col = d.accept.length === 1 ? THEME.tracks[d.accept[0]] : mixColor(Object.fromEntries(d.accept.map((k) => [k, 1])));
    // make wall strips thick enough to read at thumbnail size
    const th = 9;
    let { x, y, w, h } = d;
    if (w < th) { if (x + w >= W) x = W - th; w = th; }
    if (h < th) { if (y + h >= H) y = H - th; h = th; }
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${col}" class="th-det"/>`;
  }
  for (const e of lv.emitters) {
    const col = mixColor(e.mix);
    const len = rayLen(e.x, e.y, e.angle);
    const ex = e.x + Math.cos(e.angle) * len; const ey = e.y + Math.sin(e.angle) * len;
    s += `<path d="M${f1(e.x)} ${f1(e.y)}L${f1(ex)} ${f1(ey)}" stroke="${col}" class="th-beam"/>`;
    const deg = f1(e.angle * 180 / Math.PI);
    s += `<g transform="translate(${f1(e.x)} ${f1(e.y)}) rotate(${deg})"><rect x="-6" y="-9" width="20" height="18" class="th-gun"/><path d="M14 -5L24 0L14 5" fill="${col}"/></g>`;
  }
  return `${s}</svg>`;
}

// Group consecutive levels by chapter (a level with no chapter joins the one before it).
export function chapters() {
  const out = [];
  LEVELS.forEach((lv, i) => {
    const name = lv.chapter || (out.length ? out[out.length - 1].name : 'Experiments');
    if (!out.length || out[out.length - 1].name !== name) out.push({ name, levels: [] });
    out[out.length - 1].levels.push(i);
  });
  return out;
}

function speciesList(lv) {
  const set = new Set();
  for (const e of lv.emitters) for (const k of Object.keys(e.mix)) set.add(k);
  return ['em', 'ep', 'p', 'a', 'g'].filter((k) => set.has(k));
}

function card(i, next) {
  const lv = LEVELS[i];
  const open = pr.isUnlocked(i);
  const stars = pr.starsOf(i);
  const best = pr.bestOf(i);
  const state = !open ? 'locked' : stars ? 'done' : 'new';
  const kinds = speciesList(lv).map((k) => `<b style="--c:${THEME.tracks[k]}">${SPECIES[k].sym}</b>`).join('');
  const tip = open
    ? `<h4>${pad2(i + 1)} · ${lv.name}</h4>${lv.brief}<br><em>${lv.magnets} magnet${lv.magnets > 1 ? 's' : ''} · ${lv.time} s</em>`
    : `<h4>Locked</h4>Clear experiment ${pad2(i)} to open this sheet.`;
  return `<button class="ls-card ${state}${i === next ? ' next' : ''}" data-act="level" data-level="${i}" ${open ? '' : 'aria-disabled="true" data-locked="1"'} data-tip="${tip.replace(/"/g, '&quot;')}" style="--d:${i}">
    <span class="lc-top"><b class="lc-n">${pad2(i + 1)}</b>${open ? starRow(stars) : '<span class="lc-lk">LOCKED</span>'}</span>
    <span class="lc-plate">${thumbSvg(lv)}${open ? '' : LOCK}${state === 'new' ? '<span class="lc-new">NEW</span>' : ''}</span>
    <span class="lc-name">${open ? lv.name : '· · · · ·'}</span>
    <span class="lc-meta"><span class="lc-kinds">${kinds}</span><span>${open && best ? `BEST <b>${best}</b>` : `⊙${lv.magnets} · ${lv.time}s`}</span></span>
  </button>`;
}

export function sheetHtml() {
  const t = pr.totals();
  const next = pr.nextUp();
  const groups = chapters().map((c, k) => {
    const got = c.levels.reduce((a, i) => a + pr.starsOf(i), 0);
    return `<section class="ls-ch" style="--n:${c.levels.length}">
      <header><span>CH. ${k + 1}</span><b>${c.name}</b><i>${STAR}${got}/${c.levels.length * 3}</i></header>
      <div class="ls-cards">${c.levels.map((i) => card(i, next)).join('')}</div>
    </section>`;
  }).join('');
  return `<div class="ls-head">
      <div class="ls-titles"><div class="eyebrow">LAB NOTEBOOK · ${t.n} EXPERIMENTS</div><h1 class="title small">RUN SHEETS</h1></div>
      <div class="ls-total" data-tip="<h4>Stars</h4>One for a clear, two with ${Math.round(RULES.star2 * 100)}% of the clock left, three with ${Math.round(RULES.star3 * 100)}% left.">
        <span class="ls-tstar">${STAR}<b id="lsStars">${t.stars}</b><small>/${t.max}</small></span>
        <span class="ls-tdone">${t.done}/${t.n} CLEARED</span>
      </div>
    </div>
    <div class="ls-body" id="lsBody">${groups}</div>
    <div class="ls-foot">
      <button class="btn" data-act="title">‹ BACK</button>
      <span class="ls-hint"><kbd>Enter</kbd> plays experiment ${pad2(next + 1)}</span>
      <button class="btn primary" data-act="continue">PLAY ${pad2(next + 1)} <small>Enter</small></button>
    </div>`;
}
