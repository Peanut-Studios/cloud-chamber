// Browser smoke test: serves the game, lets the playtest bot play a whole run through
// real mouse clicks on the chamber, fails on any script error, and saves screenshots.
// The game runs at real speed, so a run takes a couple of minutes.
// Run: node tests/smoke.mjs [dir]   (dir defaults to game/; verify.sh passes build/web)
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = process.argv[2] || 'game';
const OUT = 'build/screens';
const SEED = 4242;
const WALL_LIMIT = 6 * 60 * 1000; // a run is ~2-3 min of game time plus brief cards
fs.mkdirSync(OUT, { recursive: true });

const server = await serve(dir);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

try {
  await page.goto(`http://127.0.0.1:${server.address().port}/?seed=${SEED}`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/1-title.png` });
  const renderer = await page.evaluate(() => window.__pw.scene.renderer);
  check(renderer === 'webgl2', `the chamber renders with WebGL2 (${renderer})`);
  await page.evaluate(async () => { const m = await import('./js/bot.js'); window.__bot = new m.Bot({ seed: 3 }); });
  await page.click('[data-act="start"]');

  // The bot reads the real game state and acts by clicking the chamber: an empty spot
  // places a magnet, a click on a magnet flips it, a right-click removes it.
  const t0 = Date.now();
  let lastT = 0; let clicks = 0; let shot2 = false; let shot3 = false; let maxLevel = 0; let clears = 0;
  while (Date.now() - t0 < WALL_LIMIT) {
    const s = await page.evaluate(() => {
      const st = window.__pw.state; const g = st.game;
      return { phase: st.phase, brief: st.brief, paused: st.paused, t: g.elapsed, lvl: g.levelIndex, gphase: g.phase, timeLeft: g.timeLeft, good: g.stats.good, cleared: st.run ? st.run.cleared : 0 };
    });
    if (s.phase !== 'play') break;
    maxLevel = Math.max(maxLevel, s.lvl); clears = s.cleared;
    if (s.brief > 0 || s.paused) { await page.waitForTimeout(100); continue; } // brief card: the game is paused
    const dt = Math.max(0, s.t - lastT); lastT = s.t;
    const act = await page.evaluate((d) => window.__bot.decide(window.__pw.state.game, d), dt);
    if (act) {
      const pt = act.type === 'place' ? { x: act.x, y: act.y }
        : await page.evaluate((id) => { const m = window.__pw.state.game.magnets.find((k) => k.id === id); return m && { x: m.x, y: m.y }; }, act.id);
      if (pt) {
        const c = await page.evaluate(([x, y]) => window.__pw.toClient(x, y), [pt.x, pt.y]);
        await page.mouse.click(c.x, c.y, { button: act.type === 'remove' ? 'right' : 'left' });
        clicks++;
      }
    }
    if (!shot2 && s.lvl === 0 && s.good > 30) { await page.screenshot({ path: `${OUT}/2-play.png` }); shot2 = true; }
    if (!shot3 && s.lvl >= 2 && s.gphase === 'run' && s.good > 120) { await page.screenshot({ path: `${OUT}/3-later.png` }); shot3 = true; }
    await page.waitForTimeout(40);
  }
  const end = await page.evaluate(() => { const st = window.__pw.state; return { phase: st.phase, won: st.game.won, score: st.game.score, lvl: st.game.levelIndex, cleared: st.run.cleared, magnets: st.game.magnets.length }; });
  console.log(`smoke: ${end.won ? 'won' : 'lost'} at experiment ${end.lvl + 1}, ${end.cleared} cleared, score ${end.score}, ${clicks} clicks, ${((Date.now() - t0) / 1000).toFixed(0)} s wall clock`);
  check(end.phase === 'over', 'the bot plays a whole run by clicking the real chamber');
  check(clicks > 0 && end.score > 0, 'clicks on the chamber place magnets and particles score');
  check(end.cleared >= 1, `at least one experiment is cleared in the browser (${end.cleared})`);
  check(shot2, 'tracks flow in experiment 1 (2-play.png)');
  if (!shot3) check(maxLevel < 2, 'experiment 3+ screenshot taken when reached (3-later.png)');
  await page.waitForSelector('#modal.on [data-act="start"]', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/4-over.png` });
  check(await page.isVisible('#modal.on [data-act="start"]'), 'the end screen offers a new run');
} catch (e) {
  failures.push(String(e));
  console.log(`FAIL ${e}`);
}
check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
await browser.close();
server.close();
if (failures.length) { console.log('SMOKE FAIL'); process.exit(1); }
console.log(`SMOKE PASS (screenshots in ${OUT}/)`);
