// Attract mode: behind the title card the playtest bot plays the last experiment live, so the
// chamber is already full of curling beams. Its magnets breathe a little once they are set.
import { LEVELS } from './data.js';
import { Game } from './logic.js';
import { Bot } from './bot.js';

let n = 0;

export class Attract {
  constructor() { this.reset(); }

  reset() {
    n++;
    this.game = new Game(9100 + n * 17, LEVELS.length - 1);
    this.game.events.length = 0;
    this.bot = new Bot({ seed: 50 + n });
    this.t = 0;
    this.base = new Map(); // magnet id -> where the bot put it
    this.hurried = false;
  }

  // True when the demo has run its course and a fresh one should start.
  get stale() { const g = this.game; return g.phase !== 'run' || g.timeLeft < 3; }

  // One fixed step: the bot acts through the real verbs (apply(fn) hands on the new events).
  step(dt, apply) {
    const g = this.game;
    this.t += dt;
    const a = this.bot.decide(g, dt);
    if (!this.hurried && this.bot.planned) { this.hurried = true; this.bot.wait = Math.min(this.bot.wait, 0.5); }
    if (a) {
      if (a.type === 'place') apply((gg) => gg.place(a.x, a.y, 1));
      else if (a.type === 'flip') apply((gg) => gg.flip(a.id));
      else if (a.type === 'remove') apply((gg) => gg.remove(a.id));
      if (a.type === 'remove' || a.type === 'place') this.base.clear();
      if (a.type === 'place') this.bot.wait = Math.min(this.bot.wait, 0.32);
    }
    if (this.bot.queue.length || !this.bot.planned) return;
    // settled: let each magnet drift on a small slow loop around its spot
    g.magnets.forEach((m, i) => {
      if (!this.base.has(m.id)) this.base.set(m.id, { x: m.x, y: m.y });
      const b = this.base.get(m.id);
      const w = this.t * (0.5 + i * 0.13) + i * 1.7;
      g.move(m.id, b.x + Math.cos(w) * 3.2, b.y + Math.sin(w * 1.3) * 2.4);
    });
  }
}
