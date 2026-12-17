// The modal screens: title, experiment cleared (stars), out of time, pause. Pure strings.
import { LEVELS, RULES } from './data.js';
import { DIAGRAM } from './figures.js';
import { STAR } from './levels.js';
import * as pr from './progress.js';

const pad2 = (n) => String(n).padStart(2, '0');
const chapterOf = (i) => (LEVELS[i].chapter ? ` · ${LEVELS[i].chapter.toUpperCase()}` : '');

export function titleHtml() {
  const t = pr.totals();
  const line = t.done ? `${t.done}/${t.n} CLEARED · <span class="tl-star">${STAR}</span> ${t.stars}/${t.max}` : `${t.n} EXPERIMENTS · ABOUT 40 SECONDS EACH`;
  return `<div class="eyebrow">LAB NOTEBOOK · RUN SHEET Nº 1</div>
    <h1 class="title">CLOUD<span>CHAMBER</span></h1>
    <p class="pitch">Beams of electrons, positrons, protons and alphas pour through a chamber of vapour.
    Drop <b>magnets</b> into the stream and bend every particle into its detector before the clock runs out.
    Charge sets the turn, mass sets the radius.</p>
    ${DIAGRAM}
    <ul class="how"><li><kbd>click</kbd> place a magnet</li><li><kbd>click</kbd> it again to flip ⊙/⊗</li><li><kbd>drag</kbd> move</li><li><kbd>right-click</kbd> remove</li></ul>
    <button class="btn primary big" data-act="start">PLAY <small>Space</small></button>
    <div class="best-line">${line}</div>`;
}

// Stamps: earned stars thud down one after another (CSS delays), the rest stay as outlines.
function stamps(n) {
  let h = '';
  for (let k = 0; k < 3; k++) h += `<i class="stamp ${k < n ? 'on' : ''}" style="--k:${k}">${STAR}</i>`;
  return `<div class="stamps" aria-label="${n} of 3 stars">${h}</div>`;
}

export function clearHtml({ i, score, bonus, timeLeft, stars, rec, last }) {
  const lv = LEVELS[i];
  const s2 = Math.ceil(lv.time * RULES.star2); const s3 = Math.ceil(lv.time * RULES.star3);
  const more = stars < 3 ? `<p class="star-note">${STAR}${STAR}${stars < 2 ? '' : STAR} with ${stars < 2 ? s2 : s3} s left on the clock.</p>` : '<p class="star-note gold">Full marks on this sheet.</p>';
  const t = pr.totals();
  const head = last
    ? `<div class="eyebrow">EXPERIMENT ${pad2(i + 1)} / ${pad2(LEVELS.length)} · FINAL SHEET</div>
       <h1 class="title won">NOTEBOOK<span>COMPLETE</span></h1>
       <p class="pitch">Every beam bent, every detector filled. <b>${t.done}/${t.n}</b> sheets cleared with <b>${t.stars}/${t.max}</b> stars. Go back for the stars you left behind.</p>`
    : `<div class="eyebrow">EXPERIMENT ${pad2(i + 1)} / ${pad2(LEVELS.length)}${chapterOf(i)}</div>
       <h1 class="title small won">${lv.name.toUpperCase()}<span>CLEARED</span></h1>`;
  return `${head}${stamps(stars)}${more}
    <div class="stats-grid four">
      <div class="hero"><span>SCORE</span><b>${score}</b>${rec.newBest ? '<em>NEW BEST</em>' : ''}</div>
      <div><span>TIME LEFT</span><b>${Math.max(0, timeLeft).toFixed(1)}s</b></div>
      <div><span>TIME BONUS</span><b>+${bonus}</b></div>
      <div><span>BEST</span><b>${pr.bestOf(i) || '—'}</b></div>
    </div>
    ${rec.unlockedNext ? `<div class="unlock-note">${pad2(i + 2)} · ${LEVELS[i + 1].name.toUpperCase()} UNLOCKED</div>` : ''}
    ${rec.practice ? '<div class="unlock-note practice">PRACTICE RUN · THIS SHEET IS STILL LOCKED, NOTHING SAVED</div>' : ''}
    <div class="btn-row">
      <button class="btn" data-act="levels">LEVELS</button>
      <button class="btn" data-act="retry">RETRY <small>R</small></button>
      ${last ? '' : '<button class="btn primary" data-act="next">NEXT EXPERIMENT <small>Enter</small></button>'}
    </div>`;
}

export function failHtml({ i, score, game }) {
  const lv = LEVELS[i];
  const pct = lv.detectors.map((d, k) => Math.min(1, game.filled[k] / d.need));
  const avg = Math.round(pct.reduce((a, b) => a + b, 0) / pct.length * 100);
  return `<div class="eyebrow">EXPERIMENT ${pad2(i + 1)} / ${pad2(LEVELS.length)} · ${lv.name.toUpperCase()}</div>
    <h1 class="title lost">OUT OF<span>TIME</span></h1>
    <p class="pitch">The clock ran out with the detectors <b>${avg}%</b> full. Rethink the field and run it again.</p>
    <div class="stats-grid">
      <div class="hero"><span>SCORE</span><b>${score}</b></div>
      <div><span>FILLED</span><b>${avg}%</b></div>
      <div><span>BEST</span><b>${pr.bestOf(i) || '—'}</b></div>
    </div>
    <div class="btn-row">
      <button class="btn" data-act="levels">LEVELS</button>
      <button class="btn primary" data-act="retry">RETRY <small>Enter</small></button>
    </div>`;
}

export function pauseHtml(i) {
  return `<div class="eyebrow">EXPERIMENT ${pad2(i + 1)} · CHAMBER SEALED</div><h1 class="title small">PAUSED</h1>
    <p class="pitch">The beam is held. Nothing moves until you resume.</p>
    <div class="btn-row"><button class="btn" data-act="levels">LEVELS</button><button class="btn" data-act="retry">RETRY</button><button class="btn primary" data-act="resume">RESUME <small>Esc</small></button></div>`;
}

