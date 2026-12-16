// The page around the chamber: top bar, side panel, toolbar, brief card, banners,
// floaters, toasts, tooltips and modals. Pure DOM, no game rules.
import { LEVELS, SPECIES, THEME, WORLD, RULES } from './data.js';

export const $ = (id) => document.getElementById(id);
const pad2 = (n) => String(n).padStart(2, '0');

// How each species looks in the chamber (field guide).
const LOOK = {
  em: 'tight spiral',
  ep: 'tight spiral',
  p: 'wide arc',
  a: 'thick, stiff',
  g: 'no track',
};
const CHARGE = (q) => (q > 0 ? `+${q}` : q < 0 ? `−${-q}` : '0');

export function speciesIn(level) {
  const set = new Set();
  for (const e of level.emitters) for (const s of Object.keys(e.mix)) set.add(s);
  if (set.has('g')) { set.add('em'); set.add('ep'); }
  return ['em', 'ep', 'p', 'a', 'g'].filter((s) => set.has(s));
}

// A small drawing of the species' track in a ⊙ field: positives curl clockwise (down),
// negatives the other way; curl radius grows with m/|q|; light ones spiral in as they slow.
export function trackSvg(s, w = 84, h = 30) {
  const sp = SPECIES[s];
  const col = THEME.tracks[s];
  if (!sp.q) {
    return `<svg viewBox="0 0 ${w} ${h}" class="trk"><path d="M3 ${h / 2} H${w - 6}" stroke="${col}" stroke-width="1.2" stroke-dasharray="1.5 3.5" fill="none" opacity=".75"/><path d="M${w - 9} ${h / 2 - 3}l4 3-4 3" stroke="${col}" stroke-width="1.2" fill="none"/></svg>`;
  }
  const dir = Math.sign(sp.q);
  let r = 7 * sp.m / Math.abs(sp.q);
  let x = 2; let y = h / 2 - dir * Math.min(r, 10); let a = 0; let inField = false;
  const pts = [[x, y]];
  for (let i = 0; i < 600; i++) {
    inField = inField || x > 22;
    if (inField) a += dir * 0.6 / r;
    x += Math.cos(a) * 0.6; y += Math.sin(a) * 0.6;
    if (sp.drag > 0.08 && inField) r *= 0.995;
    if (Math.abs(a) > 3.6 * Math.PI) break;
    if (x < 0 || x > w - 1 || y < 0 || y > h || r < 1.6) break;
    pts.push([x, y]);
  }
  const d = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
  const sw = s === 'a' ? 3.4 : s === 'p' ? 1.9 : 1;
  return `<svg viewBox="0 0 ${w} ${h}" class="trk"><path d="${d}" stroke="${col}" stroke-width="${sw}" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function where(d) {
  if (d.y <= 0) return 'top wall';
  if (d.y + d.h >= WORLD.h) return 'bottom wall';
  if (d.x + d.w >= WORLD.w) return 'right wall';
  if (d.x <= 0) return 'left wall';
  return 'chamber';
}
const sym = (s) => `<span class="sym" style="--c:${THEME.tracks[s]}">${SPECIES[s].sym}</span>`;

// ---------- per-level panels ----------
export function buildLevel(game) {
  const lv = game.level;
  const n = game.levelIndex + 1;
  $('sideN').textContent = pad2(n);
  $('sideName').textContent = lv.name;
  $('sideBrief').textContent = lv.brief;
  $('expName').textContent = lv.name;
  $('meters').innerHTML = lv.detectors.map((d, i) => `
    <div class="meter" id="m${i}" data-tip="<h4>${d.accept.map((s) => SPECIES[s].name).join(' / ')} detector</h4>On the ${where(d)}. Wants ${d.need} ${d.accept.map((s) => SPECIES[s].sym).join(' or ')}. A wrong particle knocks it back ${RULES.wrongPenalty}.">
      <div class="m-sym">${d.accept.map(sym).join('')}</div>
      <div class="m-body">
        <div class="m-top"><span>${where(d)}</span><b><i id="mv${i}">0</i>/${d.need}</b></div>
        <div class="m-bar"><i id="mf${i}"></i><span class="ticks"></span></div>
      </div>
    </div>`).join('');
  $('guide').innerHTML = speciesIn(lv).map((s) => {
    const sp = SPECIES[s];
    return `<div class="g-row" data-tip="<h4>${sp.name} ${sp.sym}</h4>${sp.tip}<br>Track: ${LOOK[s]}.<br><em>${sp.points ? `${sp.points} pt each` : 'scores nothing itself'}</em>">
      ${sym(s)}<div class="g-txt"><b>${sp.name}</b><span>charge ${CHARGE(sp.q)} · mass ${sp.m || '0'}</span></div>${trackSvg(s)}
    </div>`;
  }).join('');
  lastFill = [];
  lastTokens = '';
}

// ---------- per-frame numbers ----------
let lastFill = [];
let lastTokens = '';
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };

export function render(game, best, phase) {
  const lv = game.level;
  setText($('expN'), `${game.levelIndex + 1}/${LEVELS.length}`);
  setText($('score'), String(game.score));
  setText($('best'), String(best));
  const t = Math.max(0, game.timeLeft);
  setText($('time'), phase === 'title' ? '—' : t.toFixed(1));
  $('timeBar').style.transform = `scaleX(${phase === 'title' ? 1 : t / lv.time})`;
  $('chipTime').classList.toggle('low', phase === 'play' && game.phase === 'run' && t < 8);
  lv.detectors.forEach((d, i) => {
    const f = game.filled[i];
    if (lastFill[i] === f) return;
    lastFill[i] = f;
    const fill = $(`mf${i}`); if (!fill) return;
    fill.style.transform = `scaleX(${f / d.need})`;
    $(`mv${i}`).textContent = String(f);
    $(`m${i}`).classList.toggle('full', f >= d.need);
  });
  const left = phase === 'title' ? lv.magnets : game.magnetsLeft;
  const tk = `${left}/${lv.magnets}`;
  if (tk !== lastTokens) {
    lastTokens = tk;
    let h = '';
    for (let i = 0; i < lv.magnets; i++) h += `<i class="tok ${i < left ? '' : 'used'}">⊙</i>`;
    $('tokens').innerHTML = h;
  }
}

export function bump(id) { const el = $(id); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }

const flashAt = [];
export function meterHit(det, good) {
  const el = $(`m${det}`); if (!el) return;
  const now = performance.now();
  if (good) {
    if (now - (flashAt[det] || 0) < 90) return;
    flashAt[det] = now;
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  } else {
    el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
  }
}

// ---------- floating text over the chamber (CSS px inside the stage box) ----------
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

export function banner(text, kind = '', sub = '') {
  const el = $('banner');
  el.className = `banner ${kind}`;
  el.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
  void el.offsetWidth;
  el.classList.add('show');
}

export function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = text;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 2700);
}

// ---------- brief card (inside the chamber; clicks pass through) ----------
export function showBrief(game, secs) {
  const lv = game.level;
  const el = $('briefCard');
  el.style.setProperty('--secs', `${secs}s`);
  el.innerHTML = `<div class="bc-inner">
    <div class="bc-eyebrow">EXPERIMENT ${pad2(game.levelIndex + 1)} / ${pad2(LEVELS.length)}</div>
    <h2>${lv.name}</h2>
    <p>${lv.brief}</p>
    <div class="bc-row">${lv.detectors.map((d) => `<span>${d.accept.map(sym).join('')} <small>×${d.need}</small></span>`).join('')}
      <span class="bc-mag">⊙ <small>×${lv.magnets}</small></span><span class="bc-time">${lv.time}s</span></div>
    <div class="bc-go">click or <kbd>Space</kbd> to begin</div>
    <i class="bc-timer"></i></div>`;
  el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
}
export function hideBrief() { $('briefCard').classList.remove('on'); }

// ---------- modals ----------
export function modal(html, kind = '') {
  $('modalCard').className = `modal-card${kind ? ` m-${kind}` : ''}`;
  $('modalCard').innerHTML = html;
  $('modal').classList.add('on');
  $('tip').classList.remove('on');
}
export function closeModal() { $('modal').classList.remove('on'); }
export const modalOpen = () => $('modal').classList.contains('on');

const DIAGRAM = (() => {
  // ⊙ (sign +1): positives curl clockwise on screen, so a rightward + bends down, a − bends up.
  const arc = (cx, down, col, dash = '') => `<path d="M${cx - 92} 70 Q${cx - 18} 70 ${cx + 6} ${down ? 112 : 28}" stroke="${col}" ${dash} stroke-width="2.4" fill="none" stroke-linecap="round" marker-end="url(#ah)"/>`;
  const mag = (cx, s) => `<circle cx="${cx}" cy="70" r="40" class="dg-disk"/><circle cx="${cx}" cy="70" r="11" class="dg-core"/>${s > 0 ? `<circle cx="${cx}" cy="70" r="3.4" fill="currentColor"/>` : `<path d="M${cx - 6} 64l12 12M${cx + 6} 64l-12 12" stroke="currentColor" stroke-width="2.2"/>`}`;
  return `<svg class="diagram" viewBox="0 0 440 150" aria-label="Diagram: a positive and a negative particle bend opposite ways, and flip when the magnet flips">
    <defs><marker id="ah" viewBox="0 0 8 8" refX="5" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z" fill="context-stroke"/></marker></defs>
    ${mag(112, 1)}${arc(112, true, THEME.tracks.ep)}${arc(112, false, THEME.tracks.em, 'stroke-dasharray="5 3"')}
    ${mag(328, -1)}${arc(328, false, THEME.tracks.ep)}${arc(328, true, THEME.tracks.em, 'stroke-dasharray="5 3"')}
    <text x="112" y="140" class="dg-lbl">⊙ CLICK TO PLACE</text><text x="328" y="140" class="dg-lbl">⊗ CLICK AGAIN TO FLIP</text>
    <text x="150" y="122" class="dg-q" fill="${THEME.tracks.ep}">+</text><text x="150" y="28" class="dg-q" fill="${THEME.tracks.em}">−</text>
    <text x="366" y="28" class="dg-q" fill="${THEME.tracks.ep}">+</text><text x="366" y="122" class="dg-q" fill="${THEME.tracks.em}">−</text>
  </svg>`;
})();

export function titleHtml(best) {
  return `<div class="eyebrow">LAB NOTEBOOK · RUN SHEET Nº 1</div>
    <h1 class="title">CLOUD<span>CHAMBER</span></h1>
    <p class="pitch">Beams of electrons, positrons, protons and alphas pour through a chamber of vapour.
    Drop <b>magnets</b> into the stream and bend every particle into its detector before the clock runs out.
    Charge sets the turn, mass sets the radius.</p>
    ${DIAGRAM}
    <ul class="how"><li><kbd>click</kbd> place a magnet</li><li><kbd>click</kbd> it again to flip ⊙/⊗</li><li><kbd>drag</kbd> move</li><li><kbd>right-click</kbd> remove</li></ul>
    <button class="btn primary big" data-act="start">PLAY <small>Space</small></button>
    <div class="best-line">BEST ${best} · 5 EXPERIMENTS · ABOUT 3 MINUTES</div>`;
}

export function endHtml({ won, score, best, newBest, cleared, run, levelName }) {
  return `<div class="eyebrow">${won ? 'RUN COMPLETE' : `EXPERIMENT ${pad2(cleared + 1)} · ${levelName.toUpperCase()}`}</div>
    <h1 class="title ${won ? 'won' : 'lost'}">${won ? 'ALL FIVE<span>CLEARED</span>' : 'OUT OF<span>TIME</span>'}</h1>
    <p class="pitch">${won ? 'Every beam sorted. The chamber notebook is complete.' : 'The clock ran out before every detector filled. The tracks fade; the notes remain.'}</p>
    <div class="stats-grid">
      <div class="hero"><span>SCORE</span><b>${score}</b>${newBest ? '<em>NEW BEST</em>' : ''}</div>
      <div><span>CLEARED</span><b>${cleared}/${LEVELS.length}</b></div>
      <div><span>BEST</span><b>${best}</b></div>
      <div><span>SORTED</span><b>${run.good}</b></div>
      <div><span>WRONG</span><b>${run.wrong}</b></div>
      <div><span>PAIRS</span><b>${run.pairs}</b></div>
    </div>
    <button class="btn primary big" data-act="start">PLAY AGAIN <small>Space</small></button>`;
}

export function pauseHtml() {
  return `<div class="eyebrow">CHAMBER SEALED</div><h1 class="title small">PAUSED</h1>
    <p class="pitch">The beam is held. Nothing moves until you resume.</p>
    <div class="btn-row"><button class="btn primary" data-act="resume">RESUME <small>Esc</small></button><button class="btn" data-act="start">RESTART</button></div>`;
}

// ---------- tooltips: any element with data-tip (HTML allowed) ----------
export function initTips() {
  const tip = $('tip');
  let cur = null;
  document.addEventListener('pointermove', (ev) => {
    if (ev.pointerType !== 'mouse') return;
    const el = ev.target.closest?.('[data-tip]');
    if (!el) { tip.classList.remove('on'); cur = null; return; }
    if (el !== cur) { tip.innerHTML = el.dataset.tip; cur = el; }
    tip.classList.add('on');
    tip.style.left = `${Math.min(window.innerWidth - tip.offsetWidth - 10, ev.clientX + 16)}px`;
    tip.style.top = `${Math.min(window.innerHeight - tip.offsetHeight - 10, ev.clientY + 18)}px`;
  });
  document.addEventListener('pointerdown', () => tip.classList.remove('on'));
}

// ---------- layout: the 16:9 chamber fills the space it can ----------
export function fit(scene) {
  const W = window.innerWidth; const H = window.innerHeight;
  const wide = W >= 900;
  const top = document.querySelector('.topbar').offsetHeight;
  const tool = document.querySelector('.toolbar').offsetHeight;
  const side = wide ? Math.min(340, Math.max(290, W * 0.24)) : 0;
  document.documentElement.style.setProperty('--side', `${side}px`);
  const availW = wide ? W - side - 14 * 3 - 12 : W - 16 - 12;
  const availH = wide ? H - top - 14 * 3 - tool - 12 : Infinity;
  let w = Math.min(1100, availW, availH * 16 / 9);
  w = Math.max(240, Math.floor(w));
  const h = Math.round(w * 9 / 16);
  const wrap = $('stageWrap');
  wrap.style.width = `${w}px`; wrap.style.height = `${h}px`;
  document.documentElement.style.setProperty('--stage-h', `${h}px`);
  document.documentElement.style.setProperty('--fs', `${Math.max(0.7, Math.min(1.25, w / 880))}`);
  scene.resize(w, h, Math.min(2.5, window.devicePixelRatio || 1));
}
