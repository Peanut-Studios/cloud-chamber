// Wires the rules (logic.js), the chamber renderer (scene.js), the sound (audio.js)
// and the page (ui.js). Fixed-step simulation, pointer input on the overlay canvas.
import { RULES, LEVELS, SPECIES } from './data.js';
import { Game } from './logic.js';
import { Scene } from './scene.js';
import { audio } from './audio.js';
import * as ui from './ui.js';

const { $ } = ui;
const STEP = RULES.dt;
const BRIEF_SECS = 2.2;
const BEST_KEY = 'cloud-chamber.best';
const params = new URLSearchParams(location.search);

const state = { phase: 'title', game: null, paused: false, brief: 0, run: null }; // phase: title | play | over
const bestScore = () => Number(localStorage.getItem(BEST_KEY) || 0);

const overlay = $('overlay');
const scene = new Scene($('gl'), overlay);

// ---------- events from the rules ----------
let agg = []; let aggT = 0;
function dispatch(events) {
  if (!events.length) return;
  const g = state.game;
  scene.handle(events, g);
  if (state.phase !== 'play') {
    for (const e of events) if (e.type === 'level') ui.buildLevel(g);
    return;
  }
  audio.handle(events, g);
  for (const e of events) {
    switch (e.type) {
      case 'level':
        ui.buildLevel(g);
        state.brief = BRIEF_SECS;
        ui.showBrief(g, BRIEF_SECS);
        audio.ui('open');
        break;
      case 'hit': {
        if (g.phase !== 'run') break;
        ui.meterHit(e.det, e.good);
        const a = agg[e.det] || (agg[e.det] = { pts: 0, bad: 0, x: 0, y: 0 });
        if (e.good) { a.pts += SPECIES[e.s].points || 1; state.run.good++; } else { a.bad++; state.run.wrong++; }
        a.x = e.x; a.y = e.y;
        break;
      }
      case 'pair': state.run.pairs++; break;
      case 'clear':
        state.run.cleared++;
        ui.banner('CLEARED', 'win', `+${e.bonus} time bonus`);
        ui.toast(`Experiment ${e.level + 1} cleared · <b>+${e.bonus}</b>`, 'good');
        ui.bump('chipScore');
        break;
      case 'over': endRun(false); break;
      case 'won': endRun(true); break;
      default: break;
    }
  }
}

function flushFloaters(dt) {
  aggT -= dt;
  if (aggT > 0) return;
  aggT = 0.28;
  agg.forEach((a, i) => {
    if (!a) return;
    const c = scene.toCss(a.x, a.y);
    const box = $('stageWrap');
    const x = Math.max(18, Math.min(box.clientWidth - 18, c.x));
    const y = Math.max(16, Math.min(box.clientHeight - 16, c.y));
    if (a.pts) ui.floater(x, y, `+${a.pts}`, 'good');
    if (a.bad) ui.floater(x, y + (a.pts ? 16 : 0), `−${a.bad}`, 'bad');
    agg[i] = null;
  });
}

// Verbs push their events into game.events between steps: hand on only the new ones.
function act(fn) {
  const g = state.game;
  const n = g.events.length;
  const out = fn(g);
  dispatch(g.events.slice(n));
  return out;
}

// ---------- run flow ----------
function newSeed() { return params.has('seed') ? Number(params.get('seed')) : Math.floor(Math.random() * 1e9); }

function start() {
  audio.init();
  audio.ui('start');
  state.game = new Game(newSeed(), Math.min(LEVELS.length - 1, Number(params.get('level') || 0)));
  state.phase = 'play';
  state.paused = false;
  state.run = { good: 0, wrong: 0, pairs: 0, cleared: 0 };
  document.body.classList.remove('paused');
  document.body.dataset.phase = 'play';
  agg = [];
  ui.closeModal();
  scene.setHover(null); scene.setDrag(null);
  dispatch(state.game.events.splice(0)); // the opening 'level' event
}

function endRun(won) {
  const g = state.game;
  state.phase = 'over';
  document.body.dataset.phase = 'over';
  ui.hideBrief();
  scene.setHover(null); scene.setDrag(null); drag = null;
  const prev = bestScore();
  const newBest = g.score > prev;
  if (newBest) localStorage.setItem(BEST_KEY, String(g.score));
  ui.banner(won ? 'RUN COMPLETE' : 'TIME', won ? 'win' : 'lose');
  setTimeout(() => {
    if (state.phase !== 'over' || state.game !== g) return;
    ui.modal(ui.endHtml({ won, score: g.score, best: bestScore(), newBest, cleared: state.run.cleared, run: state.run, levelName: g.level.name }), won ? 'won' : 'lost');
    audio.ui('open');
    if (newBest) ui.toast(`New best: <b>${g.score}</b>`, 'gold');
  }, 900);
}

function setPaused(on) {
  if (state.phase !== 'play' || state.paused === on) return;
  state.paused = on;
  document.body.classList.toggle('paused', on);
  if (on) { ui.modal(ui.pauseHtml(), 'pause'); audio.ui('open'); } else ui.closeModal();
}

function resetMagnets() {
  if (state.phase !== 'play' || state.paused) return;
  const ids = state.game.magnets.map((m) => m.id);
  if (!ids.length) return;
  act((g) => ids.forEach((id) => g.remove(id)));
  ui.toast('Magnets returned to the tray');
}

function dismissBrief() { state.brief = 0; ui.hideBrief(); }
const canAct = () => state.phase === 'play' && !state.paused && state.game.phase === 'run';

// ---------- attract mode behind the title: a live demo beam ----------
function demoGame() {
  const g = new Game(7, 0);
  g.place(118, 92, 1);
  g.events.length = 0;
  return g;
}

// ---------- pointer input on the overlay ----------
let drag = null; // {id, sx, sy, moved, fresh, pointer, hold}
let lastNoMag = 0;
function worldAt(ev) {
  const r = overlay.getBoundingClientRect();
  return scene.toWorld(ev.clientX - r.left, ev.clientY - r.top);
}
const HIT_R = 12;

overlay.addEventListener('contextmenu', (ev) => ev.preventDefault());
overlay.addEventListener('pointerdown', (ev) => {
  audio.init();
  if (state.brief > 0) { dismissBrief(); return; } // the click that dismisses the brief does nothing else
  if (!canAct()) return;
  ev.preventDefault();
  const p = worldAt(ev);
  const g = state.game;
  const m = g.magnetAt(p.x, p.y, HIT_R);
  if (ev.button === 2) { if (m) act((gg) => gg.remove(m.id)); return; }
  if (ev.button !== 0) return;
  overlay.setPointerCapture?.(ev.pointerId);
  if (m) {
    drag = { id: m.id, sx: ev.clientX, sy: ev.clientY, ox: m.x - p.x, oy: m.y - p.y, moved: false, fresh: false, pointer: ev.pointerId };
    if (ev.pointerType !== 'mouse') {
      drag.hold = setTimeout(() => { if (drag && !drag.moved) { act((gg) => gg.remove(drag.id)); drag = null; scene.setDrag(null); } }, 520);
    }
    return;
  }
  if (g.magnetsLeft <= 0) {
    if (performance.now() - lastNoMag > 1500) { lastNoMag = performance.now(); ui.toast('No magnets left · drag or right-click one to reuse it', 'bad'); ui.bump('tokens'); }
    return;
  }
  const placed = act((gg) => gg.place(p.x, p.y, 1));
  if (placed) {
    drag = { id: placed.id, sx: ev.clientX, sy: ev.clientY, ox: 0, oy: 0, moved: false, fresh: true, pointer: ev.pointerId };
    ui.bump('tokens');
  }
});

overlay.addEventListener('pointermove', (ev) => {
  if (!canAct()) { overlay.style.cursor = 'default'; scene.setHover(null); return; }
  const p = worldAt(ev);
  const g = state.game;
  if (drag && ev.pointerId === drag.pointer) {
    if (!drag.moved && Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) > 5) {
      drag.moved = true; clearTimeout(drag.hold); scene.setDrag(drag.id);
    }
    if (drag.moved) { g.move(drag.id, p.x + drag.ox, p.y + drag.oy); overlay.style.cursor = 'grabbing'; }
    return;
  }
  const m = g.magnetAt(p.x, p.y, HIT_R);
  if (m) { scene.setHover({ id: m.id }); overlay.style.cursor = 'grab'; } else if (g.magnetsLeft > 0) { scene.setHover({ x: p.x, y: p.y }); overlay.style.cursor = 'crosshair'; } else { scene.setHover(null); overlay.style.cursor = 'not-allowed'; }
});

function endDrag(ev, cancelled) {
  if (!drag || ev.pointerId !== drag.pointer) return;
  clearTimeout(drag.hold);
  const d = drag; drag = null;
  scene.setDrag(null);
  if (!cancelled && !d.moved && !d.fresh && canAct()) act((g) => g.flip(d.id));
}
overlay.addEventListener('pointerup', (ev) => endDrag(ev, false));
overlay.addEventListener('pointercancel', (ev) => endDrag(ev, true));
overlay.addEventListener('pointerleave', () => { if (!drag) scene.setHover(null); });

// ---------- buttons and keys ----------
function setMuted(on) { // audio.js keeps the setting in localStorage
  audio.setMuted(on);
  document.body.classList.toggle('muted', audio.muted);
}
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-act]');
  if (!t) return;
  audio.init();
  audio.ui('click');
  const a = t.dataset.act;
  if (a === 'start') start();
  else if (a === 'mute') setMuted(!audio.muted);
  else if (a === 'reset') resetMagnets();
  else if (a === 'pause') setPaused(!state.paused);
  else if (a === 'resume') setPaused(false);
});
let lastHover = null;
document.addEventListener('pointerover', (ev) => {
  const b = ev.target.closest?.('.btn');
  if (b && b !== lastHover && ev.pointerType === 'mouse') audio.ui('hover');
  lastHover = b;
});
document.addEventListener('keydown', (ev) => {
  if (ev.repeat) return;
  audio.init();
  if (ev.code === 'Space' || ev.code === 'Enter') {
    ev.preventDefault();
    if (state.phase !== 'play' && (state.phase === 'title' || ui.modalOpen())) start();
    else if (state.brief > 0) dismissBrief();
    else if (state.paused) setPaused(false);
  } else if (ev.code === 'Escape' || ev.code === 'KeyP') setPaused(!state.paused);
  else if (ev.code === 'KeyR') resetMagnets();
  else if (ev.code === 'KeyM') setMuted(!audio.muted);
});

// ---------- the loop ----------
let last = performance.now();
let acc = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const g = state.game;
  let running = false;
  if (state.phase === 'title') {
    running = true;
    if (g.phase !== 'run' || g.timeLeft < 4) { state.game = demoGame(); ui.buildLevel(state.game); }
  } else if (state.phase === 'play' && !state.paused) {
    if (state.brief > 0) { state.brief -= dt; if (state.brief <= 0) dismissBrief(); } else running = true;
  } else if (state.phase === 'over') running = true; // let the last tracks fly out
  if (running) {
    acc += dt;
    let n = 0;
    while (acc >= STEP && n++ < 8) {
      acc -= STEP;
      if (state.phase === 'over' && state.game.over) break;
      state.game.step(STEP);
      dispatch(state.game.events);
    }
    if (acc > STEP) acc = 0;
  } else acc = 0;
  flushFloaters(dt);
  audio.update(state.phase === 'play' && !state.paused ? dt : 0, state.game);
  scene.update(state.paused ? 0 : dt, state.game);
  scene.draw(state.game);
  ui.render(state.game, bestScore(), state.phase);
  requestAnimationFrame(frame);
}

// ---------- boot ----------
ui.initTips();
state.game = demoGame();
ui.buildLevel(state.game);
document.body.classList.toggle('muted', audio.muted);
await document.fonts.ready;
ui.fit(scene);
window.addEventListener('resize', () => ui.fit(scene));
new ResizeObserver(() => ui.fit(scene)).observe(document.querySelector('.topbar'));
ui.modal(ui.titleHtml(bestScore()), 'title');
document.body.dataset.phase = 'title';
requestAnimationFrame(frame);

// Hooks for the browser smoke test (tests/smoke.mjs). Keep these.
window.__pw = {
  state, scene, start,
  place: (x, y) => (canAct() ? act((g) => g.place(x, y, 1)) : null),
  flip: (id) => (canAct() ? act((g) => g.flip(id)) : false),
  remove: (id) => (canAct() ? act((g) => g.remove(id)) : false),
  toClient(x, y) {
    const r = overlay.getBoundingClientRect();
    const c = scene.toCss(x, y);
    return { x: r.left + c.x, y: r.top + c.y };
  },
};
document.body.dataset.ready = '1';
