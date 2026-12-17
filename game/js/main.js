// Wires the rules (logic.js), the chamber renderer (scene.js), the sound (audio.js) and the
// page (ui.js, screens.js, levels.js). Level mode: the title opens the run sheets, each card
// plays one experiment (new Game(seed, i, { single: true })), clears unlock the next one.
import { RULES, LEVELS, SPECIES } from './data.js';
import { Game } from './logic.js';
import { Scene } from './scene.js';
import { audio } from './audio.js';
import * as ui from './ui.js';
import * as fx from './stagefx.js';
import * as scr from './screens.js';
import * as pr from './progress.js';
import { sheetHtml } from './levels.js';
import { Attract } from './attract.js';
import { initInput, cancelDrag } from './input.js';

const { $ } = ui;
const STEP = RULES.dt;
const params = new URLSearchParams(location.search);
const pad2 = (n) => String(n).padStart(2, '0');

// phase: title | levels | play | over (play covers the game's run phase)
const state = { phase: 'title', game: null, paused: false, brief: 0, run: null, placedOnce: false, level: 0, result: null };

const overlay = $('overlay');
const scene = new Scene($('gl'), overlay);
const isLast = (i) => i >= LEVELS.length - 1;

function setPhase(p) { state.phase = p; document.body.dataset.phase = p; }

// ---------- events from the rules ----------
let agg = [];
function dispatch(events) {
  if (!events.length) return;
  const g = state.game;
  // a single experiment ends in 'won': only the last one gets the full win show
  const shown = g.single && !isLast(g.levelIndex) ? events.filter((e) => e.type !== 'won') : events;
  scene.handle(shown, g);
  if (state.phase !== 'play') {
    for (const e of events) if (e.type === 'level') ui.buildLevel(g);
    return;
  }
  audio.handle(shown, g);
  for (const e of events) {
    switch (e.type) {
      case 'level': {
        ui.buildLevel(g);
        fx.clearFloaters(); fx.hideBanner(); agg = [];
        const secs = state.retries ? 1.6 : g.levelIndex === 0 ? 2.6 : 2.1;
        state.brief = secs;
        ui.showBrief(g, secs);
        audio.ui('open');
        break;
      }
      case 'place': state.placedOnce = true; break;
      case 'hit': {
        if (g.phase !== 'run') break;
        ui.meterHit(e.det, e.good);
        const a = agg[e.det] || (agg[e.det] = { pts: 0, bad: 0, x: e.x, y: e.y });
        if (e.good) { a.pts += SPECIES[e.s].points || 1; state.run.good++; } else { a.bad++; state.run.wrong++; }
        if (!e.good && g.levelIndex === 0 && !state.flipTip && state.run.wrong > 12) {
          state.flipTip = true;
          ui.toast('Wrong way round? <b>Click the magnet</b> to flip it ⊙/⊗');
        }
        break;
      }
      case 'pair': state.run.pairs++; break;
      case 'clear':
        state.result = { stars: e.stars || 1, bonus: e.bonus, timeLeft: g.timeLeft, rec: pr.record(g.levelIndex, g.score, e.stars || 1) };
        fx.retireFloaters();
        fx.clearedBanner(e.bonus, Math.round(e.bonus / RULES.bonusPerSecond));
        ui.bump('chipScore');
        break;
      case 'over': endLevel(false); break;
      case 'won': endLevel(true); break;
      default: break;
    }
  }
}

// Hits are summed per detector each frame; stagefx merges them into one rising number.
function flushFloaters() {
  if (state.phase !== 'play') { agg = []; return; }
  const dets = state.game.level.detectors;
  agg.forEach((a, i) => { if (a && dets[i]) fx.detFloat(scene, i, dets[i], a.x, a.y, a.pts, a.bad); });
  agg = [];
}

// Verbs push their events into game.events between steps: hand on only the new ones.
function act(fn) {
  const g = state.game;
  const n = g.events.length;
  const out = fn(g);
  dispatch(g.events.slice(n));
  return out;
}

// ---------- flow: title -> run sheets -> experiment -> cleared / out of time ----------
function newSeed() { return params.has('seed') ? Number(params.get('seed')) : Math.floor(Math.random() * 1e9); }

function leavePlay() {
  cancelDrag(scene);
  ui.hideBrief(); fx.hideBanner(); fx.clearFloaters(); fx.hint(scene, false);
  state.brief = 0; state.paused = false; agg = [];
  document.body.classList.remove('paused');
}

function showTitle() {
  if (state.phase === 'play' || state.phase === 'over') { leavePlay(); attract = null; }
  setPhase('title');
  ui.modal(scr.titleHtml(), 'title');
}

function openLevels() {
  audio.init();
  if (state.phase === 'play' || state.phase === 'over') { leavePlay(); attract = null; }
  setPhase('levels');
  ui.modal(sheetHtml(), 'levels');
  audio.ui('open');
  const next = document.querySelector('.ls-card.next');
  if (next) { next.scrollIntoView({ block: 'nearest' }); next.focus({ preventScroll: true }); }
}

function playLevel(i) {
  i = Math.max(0, Math.min(LEVELS.length - 1, Math.floor(Number(i) || 0)));
  audio.init();
  audio.ui('start');
  state.retries = state.phase !== 'levels' && state.level === i && state.game?.single ? (state.retries || 0) + 1 : 0;
  leavePlay();
  state.level = i;
  state.result = null;
  state.game = new Game(newSeed(), i, { single: true });
  setPhase('play');
  state.run = { good: 0, wrong: 0, pairs: 0 };
  state.placedOnce = false; state.flipTip = false;
  attract = null;
  ui.closeModal();
  dispatch(state.game.events.splice(0)); // the opening 'level' event
}

function tryLevel(i, card) {
  if (pr.isUnlocked(i)) { playLevel(i); return; }
  if (card) { card.classList.remove('nope'); void card.offsetWidth; card.classList.add('nope'); }
  ui.toast(`Locked · clear experiment <b>${pad2(i)}</b> to open it`, 'bad');
}

function endLevel(won) {
  const g = state.game;
  setPhase('over');
  ui.hideBrief();
  cancelDrag(scene);
  const i = g.levelIndex;
  if (!won) fx.banner('OUT OF TIME', 'lose');
  setTimeout(() => {
    if (state.phase !== 'over' || state.game !== g) return;
    if (won) {
      const r = state.result || { stars: g.stars || 1, bonus: 0, timeLeft: g.timeLeft, rec: { newBest: false } };
      ui.modal(scr.clearHtml({ i, score: g.score, bonus: r.bonus, timeLeft: r.timeLeft, stars: r.stars, rec: r.rec, last: isLast(i) }), isLast(i) ? 'won' : 'clear');
      for (let k = 0; k < r.stars; k++) setTimeout(() => audio.ui('click'), 380 + k * 260);
      if (r.rec.newBest && r.rec.prevBest) ui.toast(`New best on ${pad2(i + 1)}: <b>${g.score}</b>`, 'gold');
      $('modalCard').querySelector('[data-act="next"], [data-act="retry"]')?.focus({ preventScroll: true });
    } else {
      ui.modal(scr.failHtml({ i, score: g.score, game: g }), 'lost');
    }
    audio.ui('open');
  }, won ? (isLast(i) ? 3400 : 1900) : 900);
}

function setPaused(on) {
  if (state.phase !== 'play' || state.paused === on) return;
  state.paused = on;
  document.body.classList.toggle('paused', on);
  if (on) { ui.modal(scr.pauseHtml(state.level), 'pause'); audio.ui('open'); } else ui.closeModal();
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
const nextAfter = () => (state.game?.won && !isLast(state.level) ? state.level + 1 : null);

// ---------- attract mode behind the title and the run sheets: the bot plays a live demo ----------
let attract = null;
function startAttract() {
  attract = new Attract();
  state.game = attract.game;
  ui.buildLevel(state.game);
}

initInput({ overlay, scene, state, act, canAct, dismissBrief });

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
  if (a === 'start' || a === 'levels') openLevels();
  else if (a === 'title') showTitle();
  else if (a === 'level') tryLevel(Number(t.dataset.level), t);
  else if (a === 'continue') playLevel(pr.nextUp());
  else if (a === 'next') { if (nextAfter() != null) playLevel(nextAfter()); }
  else if (a === 'retry') playLevel(state.level);
  else if (a === 'mute') setMuted(!audio.muted);
  else if (a === 'reset') resetMagnets();
  else if (a === 'pause') setPaused(!state.paused);
  else if (a === 'resume') setPaused(false);
});
let lastHover = null;
document.addEventListener('pointerover', (ev) => {
  const b = ev.target.closest?.('.btn, .ls-card');
  if (b && b !== lastHover && ev.pointerType === 'mouse') audio.ui('hover');
  lastHover = b;
});
// Arrow keys walk the run-sheet cards.
function moveFocus(d) {
  const cards = [...document.querySelectorAll('.ls-card')];
  const k = cards.indexOf(document.activeElement);
  const c = cards[Math.max(0, Math.min(cards.length - 1, k < 0 ? 0 : k + d))];
  if (c) { c.focus(); c.scrollIntoView({ block: 'nearest' }); }
}
document.addEventListener('keydown', (ev) => {
  if (ev.repeat) return;
  audio.init();
  const onButton = ev.target.closest?.('button');
  const modalUp = ui.modalOpen();
  if (ev.code === 'Space' || ev.code === 'Enter') {
    if (onButton && modalUp) return; // the focused button clicks itself
    ev.preventDefault();
    if (state.phase === 'title') openLevels();
    else if (state.phase === 'levels') playLevel(pr.nextUp());
    else if (state.phase === 'over' && modalUp) playLevel(nextAfter() ?? state.level);
    else if (state.brief > 0) dismissBrief();
    else if (state.paused) setPaused(false);
  } else if (ev.code === 'Escape' || ev.code === 'KeyP') {
    if (state.phase === 'levels') showTitle();
    else setPaused(!state.paused);
  } else if (ev.code === 'KeyR') {
    if (state.phase === 'over' && modalUp) playLevel(state.level); else resetMagnets();
  } else if (ev.code === 'KeyL' && state.phase !== 'title') openLevels();
  else if (ev.code === 'KeyM') setMuted(!audio.muted);
  else if (state.phase === 'levels' && /^Arrow/.test(ev.code)) {
    ev.preventDefault();
    moveFocus(ev.code === 'ArrowLeft' || ev.code === 'ArrowUp' ? -1 : 1);
  }
});

// ---------- the loop ----------
let last = performance.now();
let acc = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const menu = state.phase === 'title' || state.phase === 'levels';
  let running = false;
  if (menu) {
    running = true;
    if (!attract || attract.stale) startAttract();
  } else if (state.phase === 'play' && !state.paused) {
    if (state.brief > 0) { state.brief -= dt; if (state.brief <= 0) dismissBrief(); } else running = true;
  } else if (state.phase === 'over') running = true; // let the last tracks fly out
  if (running) {
    acc += dt;
    let n = 0;
    while (acc >= STEP && n++ < 8) {
      acc -= STEP;
      if (state.phase === 'over' && state.game.over) break;
      if (menu && attract) attract.step(STEP, act);
      state.game.step(STEP);
      dispatch(state.game.events);
    }
    if (acc > STEP) acc = 0;
  } else acc = 0;
  flushFloaters();
  fx.updateFloaters();
  const gg = state.game;
  fx.hint(scene, state.phase === 'play' && !state.paused && state.brief <= 0 && !state.placedOnce
    && gg.levelIndex === 0 && gg.phase === 'run' && gg.magnets.length === 0);
  audio.update(state.phase === 'play' && !state.paused ? dt : 0, gg);
  scene.update(state.paused ? 0 : dt, gg);
  scene.draw(gg);
  if (menu) { const t = pr.totals(); ui.render(gg, `${t.stars}/${t.max}`, state.phase, 'STARS'); } else ui.render(gg, pr.bestOf(state.level), state.phase);
  requestAnimationFrame(frame);
}

// ---------- boot ----------
ui.initTips();
startAttract();
document.body.classList.toggle('muted', audio.muted);
await document.fonts.ready;
ui.fit(scene);
window.addEventListener('resize', () => ui.fit(scene));
new ResizeObserver(() => ui.fit(scene)).observe(document.querySelector('.topbar'));
if (params.has('level')) playLevel(Number(params.get('level'))); // ?level=N (0-based) jumps straight in, locked or not
else showTitle();
requestAnimationFrame(frame);

// Hooks for the browser smoke test (tests/smoke.mjs). Keep these.
window.__pw = {
  state, scene, progress: pr.progress,
  start: openLevels,
  playLevel,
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
