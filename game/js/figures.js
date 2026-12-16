// Small SVG drawings for the page: the field guide's track figures and the title diagram.
// Pure string builders (no DOM), drawn like plates in a lab notebook.
import { SPECIES, THEME } from './data.js';

const W = 120; const H = 46;
const f1 = (n) => n.toFixed(1);
const pathD = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${f1(x)} ${f1(y)}`).join('');

// Fly a schematic track: start at (x, y) heading right, turn with curvature dir / r each step.
// shrink < 1 makes the radius decay (a slowing light particle spirals in).
function fly(x, y, dir, r, { shrink = 1, rMin = 1.4, maxLen = 900, box = null, a = 0 } = {}) {
  const pts = [[x, y]];
  const ds = 0.45;
  for (let s = 0; s < maxLen; s += ds) {
    a += dir * ds / r;
    x += Math.cos(a) * ds; y += Math.sin(a) * ds;
    r *= shrink;
    if (r < rMin) break;
    if (box && (x < box[0] || x > box[2] || y < box[1] || y > box[3])) break;
    pts.push([x, y]);
  }
  return pts;
}

// Fit a point list vertically into the figure (keeps its shape, may scale it down around the start).
function fitV(pts, pad = 5) {
  let lo = Infinity; let hi = -Infinity; let right = -Infinity;
  for (const [x, y] of pts) { lo = Math.min(lo, y); hi = Math.max(hi, y); right = Math.max(right, x); }
  const k = Math.min(1, (H - pad * 2) / (hi - lo || 1), (W - 8 - pts[0][0]) / (right - pts[0][0] || 1));
  const x0 = pts[0][0];
  const dy = H / 2 - (lo + hi) / 2 * k;
  return pts.map(([x, y]) => [x0 + (x - x0) * k, y * k + dy]);
}

const end = (pts) => pts[pts.length - 1];
const head = (pts, col) => { // arrowhead along the last segment
  const [x1, y1] = pts[pts.length - 4] || pts[0]; const [x2, y2] = end(pts);
  const a = Math.atan2(y2 - y1, x2 - x1); const l = 5;
  const p = (da) => `${f1(x2 - Math.cos(a + da) * l)} ${f1(y2 - Math.sin(a + da) * l)}`;
  return `<path d="M${p(0.5)}L${f1(x2)} ${f1(y2)}L${p(-0.5)}" stroke="${col}" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
};

// The ⊙ field: a grid of little "out of the page" symbols on a faint tinted plate.
const FIELD = (() => {
  let g = '';
  for (let y = 8; y < H; y += 15) {
    for (let x = 14 + ((y / 15) % 2 ? 8 : 0); x < W - 2; x += 16) g += `<circle cx="${x}" cy="${y}" r="2.3"/><circle cx="${x}" cy="${y}" r=".55" class="d"/>`;
  }
  return `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="2" class="fp"/><g class="fd">${g}</g>`;
})();

function stroke(pts, col, sw, extra = '') {
  const d = pathD(pts);
  return `<path d="${d}" stroke="${col}" stroke-width="${sw + 3}" opacity=".16" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<path d="${d}" stroke="${col}" stroke-width="${sw}" fill="none" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
}

// Track figure for species s, in a ⊙ field: positives curl clockwise (a rightward + bends down),
// negatives the other way. e± spiral in tight, p⁺ sweeps a wide arc, α barely bends, γ leaves no
// track (dotted) until it converts into an e⁻ e⁺ pair.
export function trackSvg(s) {
  const sp = SPECIES[s];
  const col = THEME.tracks[s];
  const dir = Math.sign(sp.q);
  let body = '';
  if (s === 'em' || s === 'ep') {
    const pts = fitV(fly(3, H / 2, dir, 150, { shrink: 0.9845, rMin: 1.2 }), 4);
    body = stroke(pts, col, 1.3) + `<circle cx="${f1(end(pts)[0])}" cy="${f1(end(pts)[1])}" r="1.6" fill="${col}"/>`;
  } else if (s === 'p') {
    const pts = fly(3, dir > 0 ? 7 : H - 7, dir, 92, { box: [0, 3, W - 3, H - 3] });
    body = stroke(pts, col, 1.9) + head(pts, col);
  } else if (s === 'a') {
    const pts = fly(3, H / 2 - dir * 9, dir, 520, { box: [0, 0, W - 12, H] });
    const [ex, ey] = end(pts);
    body = stroke(pts, col, 4.2) + `<circle cx="${f1(ex)}" cy="${f1(ey)}" r="3.4" fill="${col}"/>`;
  } else { // gamma: no track, then a pair "V" of opposite tight curls
    const cx = 58; const cy = H / 2;
    body = `<path d="M3 ${cy}H${cx - 3}" stroke="${col}" stroke-width="1.5" stroke-dasharray="1.6 3.4" stroke-linecap="round" fill="none"/>`;
    const curls = [['em', -1], ['ep', 1]].map(([k, d]) => [k, fly(cx, cy, d, 70, { shrink: 0.976, a: d * 0.32, rMin: 1.1 })]);
    let ext = 1; let extX = 1;
    for (const [, pts] of curls) for (const [x, y] of pts) { ext = Math.max(ext, Math.abs(y - cy)); extX = Math.max(extX, x - cx); }
    const k = Math.min(1, (H / 2 - 4) / ext, (W - 6 - cx) / extX);
    for (const [sp, pts] of curls) body += stroke(pts.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]), THEME.tracks[sp], 1.2);
    body += `<circle cx="${cx}" cy="${cy}" r="2.4" fill="none" stroke="#fff" stroke-width="1" opacity=".9"/><path d="M${cx} ${cy - 5}v2.4M${cx} ${cy + 5}v-2.4M${cx - 5} ${cy}h2.4" stroke="#fff" stroke-width=".9" opacity=".7"/>`;
  }
  // entry tick: the beam comes in from the left
  const entry = `<path d="M1.5 ${H / 2 - 4}v8" stroke="var(--line2)" stroke-width="1"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="trk" aria-hidden="true">${FIELD}${s === 'p' || s === 'a' ? '' : entry}${body}</svg>`;
}

// Title diagram: a positive and a negative particle bend opposite ways, and swap when the magnet flips.
export const DIAGRAM = (() => {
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
