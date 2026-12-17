// Browser smoke test: serves the game, walks the real interface (title -> run sheets ->
// experiment), lets the playtest bot play the first three experiments through real mouse
// clicks on the chamber, checks progress and unlocks, fails on any script error, and saves
// screenshots. The game runs at real speed, so this takes a couple of minutes.
// Run: node tests/smoke.mjs [dir]   (dir defaults to game/; verify.sh passes build/web)
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = process.argv[2] || 'game';
const OUT = 'build/screens';
const SEED = 4242;
const PLAY = 3;                         // experiments the bot plays in a row
const LEVEL_LIMIT = 2.5 * 60 * 1000;    // wall clock per experiment (clock <= 60 s plus the brief)
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.rmSync(`${OUT}/${f}`);

const server = await serve(dir);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const progress = () => page.evaluate(() => JSON.parse(localStorage.getItem('cloud-chamber.progress') || 'null'));
const phase = () => page.evaluate(() => window.__pw.state.phase);

// The bot reads the real game state and acts by clicking the chamber: an empty spot places a
// magnet, a click on a magnet flips it, a right-click removes it. Returns how the experiment ended.
let clicks = 0;
async function botPlays(i, shoot) {
  const t0 = Date.now();
  let lastT = 0; let shot = false;
  while (Date.now() - t0 < LEVEL_LIMIT) {
    const s = await page.evaluate(() => {
      const st = window.__pw.state; const g = st.game;
      return { phase: st.phase, brief: st.brief, paused: st.paused, t: g.elapsed, lvl: g.levelIndex, good: g.stats.good };
    });
    if (s.phase !== 'play') break;
    if (s.brief > 0 || s.paused) { await page.waitForTimeout(100); continue; } // brief card: the game is held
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
    if (shoot && !shot && s.good > 60) { await page.screenshot({ path: `${OUT}/3-play.png` }); shot = true; }
    await page.waitForTimeout(40);
  }
  const end = await page.evaluate(() => { const st = window.__pw.state; const g = st.game; return { phase: st.phase, lvl: g.levelIndex, single: g.single, won: g.won, score: g.score, stars: g.stars || 0, elapsed: g.elapsed }; });
  console.log(`  experiment ${i + 1}: ${end.won ? `cleared, ${end.stars} star${end.stars > 1 ? 's' : ''}` : 'out of time'}, score ${end.score}, ${end.elapsed.toFixed(1)} s, ${((Date.now() - t0) / 1000).toFixed(0)} s wall clock`);
  return { ...end, shot };
}

try {
  await page.goto(`http://127.0.0.1:${server.address().port}/?seed=${SEED}`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/1-title.png` });
  const renderer = await page.evaluate(() => window.__pw.scene.renderer);
  check(renderer === 'webgl2', `the chamber renders with WebGL2 (${renderer})`);
  check(await page.isVisible('#modal.on [data-act="start"]'), 'the title screen has a PLAY button');
  const N = await page.evaluate(async () => (await import('./js/data.js')).LEVELS.length);
  await page.evaluate(async () => { const m = await import('./js/bot.js'); window.__bot = new m.Bot({ seed: 3 }); });

  // ---- the run sheets ----
  await page.click('[data-act="start"]');
  await page.waitForSelector('#modal.on .ls-card', { timeout: 5000 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/2-levels.png` });
  check(await phase() === 'levels', 'PLAY opens the run sheets');
  const cards = await page.$$eval('#modal.on .ls-card', (els) => els.map((e) => ({ i: Number(e.dataset.level), locked: e.dataset.locked === '1' })));
  check(cards.length === N && cards.every((c, k) => c.i === k), `the run sheets list every experiment (${cards.length}/${N})`);
  check(!cards[0].locked && cards.slice(1).every((c) => c.locked), 'a fresh notebook opens with only experiment 1 unlocked');
  await page.click('.ls-card[data-level="1"]', { force: true });
  await page.waitForTimeout(300);
  check(await phase() === 'levels', 'clicking a locked card does not start it');

  // ---- play experiments 1..PLAY in a row ----
  await page.click('.ls-card[data-level="0"]');
  let cleared = 0; let shotPlay = false; let shotClear = false;
  for (let i = 0; i < PLAY; i++) {
    const st = await page.evaluate(() => { const s = window.__pw.state; return { phase: s.phase, lvl: s.game.levelIndex, single: s.game.single }; });
    check(st.phase === 'play' && st.lvl === i && st.single, `experiment ${i + 1} starts as a single level (${st.phase}, ${st.lvl + 1})`);
    const end = await botPlays(i, !shotPlay);
    shotPlay = shotPlay || end.shot;
    check(end.phase === 'over', `the bot plays experiment ${i + 1} to its end by clicking the real chamber`);
    if (end.won) {
      cleared++;
      await page.waitForSelector('#modal.on [data-act="retry"]', { timeout: 6000 });
      await page.waitForTimeout(1500); // let the stamps land
      if (!shotClear) { await page.screenshot({ path: `${OUT}/4-clear.png` }); shotClear = true; }
      const p = await progress();
      check(p && p.unlocked >= i + 2 && (p.stars[i] || 0) >= 1 && (p.best[i] || 0) > 0, `clearing experiment ${i + 1} saves its stars and unlocks ${i + 2} (${JSON.stringify(p)})`);
      if (i < PLAY - 1) await page.click('#modal.on [data-act="next"]');
    } else {
      await page.waitForSelector('#modal.on [data-act="retry"]', { timeout: 6000 });
      check(await page.isVisible('#modal.on [data-act="levels"]'), 'out of time offers RETRY and LEVELS');
      if (i < PLAY - 1) {
        // go back to the sheets; play the next one if it is open, else jump in through the test hook
        await page.click('#modal.on [data-act="levels"]');
        await page.waitForSelector('#modal.on .ls-card');
        const open = await page.$eval(`.ls-card[data-level="${i + 1}"]`, (e) => e.dataset.locked !== '1');
        if (open) await page.click(`.ls-card[data-level="${i + 1}"]`); else await page.evaluate((k) => window.__pw.playLevel(k), i + 1);
      }
    }
  }
  check(shotPlay, 'tracks flow and score in the chamber (3-play.png)');
  check(clicks > 0, `the bot clicked the chamber (${clicks} clicks)`);
  check(cleared >= 2, `the bot clears at least 2 of the first ${PLAY} experiments in the browser (${cleared})`);

  // ---- back to the sheets: stars show ----
  await page.waitForSelector('#modal.on [data-act="levels"]', { timeout: 6000 });
  await page.click('#modal.on [data-act="levels"]');
  await page.waitForSelector('#modal.on .ls-card');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/5-levels-after.png` });
  const p = await progress();
  const starsShown = await page.$$eval('#modal.on .ls-card .stars i.on', (els) => els.length);
  const want = Object.values(p.stars).reduce((a, b) => a + b, 0);
  check(await phase() === 'levels' && starsShown === want && want >= cleared, `the run sheets show the stars earned (${starsShown}/${want})`);
  const unlockedCards = await page.$$eval('#modal.on .ls-card:not([data-locked])', (els) => els.length);
  check(unlockedCards === p.unlocked, `unlocked cards match the saved progress (${unlockedCards}/${p.unlocked})`);
} catch (e) {
  failures.push(String(e));
  console.log(`FAIL ${e}`);
}
check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
await browser.close();
server.close();
if (failures.length) { console.log('SMOKE FAIL'); process.exit(1); }
console.log(`SMOKE PASS (screenshots in ${OUT}/)`);
