// Pointer input on the chamber overlay: click empty = place (+1), click a magnet = flip,
// drag = move, right-click / long-press = remove, hover = ghost preview.
import { audio } from './audio.js';
import * as ui from './ui.js';

const HIT_R = 12;
let drag = null; // {id, sx, sy, ox, oy, moved, fresh, pointer, hold}
let lastNoMag = 0;

// ctx: { overlay, scene, state, act(fn), canAct(), dismissBrief() }
export function initInput(ctx) {
  const { overlay, scene, state, act, canAct } = ctx;
  const worldAt = (ev) => {
    const r = overlay.getBoundingClientRect();
    return scene.toWorld(ev.clientX - r.left, ev.clientY - r.top);
  };

  overlay.addEventListener('contextmenu', (ev) => ev.preventDefault());
  overlay.addEventListener('pointerdown', (ev) => {
    audio.init();
    if (state.brief > 0) { ctx.dismissBrief(); return; } // the click that dismisses the brief does nothing else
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
}

// Drop any drag in progress (the experiment ended or the player left it).
export function cancelDrag(scene) {
  if (drag) clearTimeout(drag.hold);
  drag = null;
  scene.setHover(null); scene.setDrag(null);
}
