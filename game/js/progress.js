// Level-mode progress, kept on this device in localStorage 'cloud-chamber.progress':
// { unlocked: n (how many experiments can be played, starts at 1), best: { [i]: score }, stars: { [i]: 0..3 } }.
// Clearing experiment i unlocks i + 1. Never throws when storage is blocked.
import { LEVELS } from './data.js';

export const KEY = 'cloud-chamber.progress';

function blank() { return { unlocked: 1, best: {}, stars: {} }; }

function load() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!p || typeof p !== 'object') return blank();
    return {
      unlocked: Math.max(1, Math.min(LEVELS.length, Number(p.unlocked) || 1)),
      best: p.best && typeof p.best === 'object' ? p.best : {},
      stars: p.stars && typeof p.stars === 'object' ? p.stars : {},
    };
  } catch { return blank(); }
}

export const progress = load();

function save() { try { localStorage.setItem(KEY, JSON.stringify(progress)); } catch { /* private mode */ } }

export const isUnlocked = (i) => i >= 0 && i < Math.min(LEVELS.length, progress.unlocked);
export const starsOf = (i) => Number(progress.stars[i]) || 0;
export const bestOf = (i) => Number(progress.best[i]) || 0;
export const cleared = (i) => starsOf(i) > 0;
export function totals() {
  let stars = 0; let done = 0;
  for (let i = 0; i < LEVELS.length; i++) { stars += starsOf(i); if (cleared(i)) done++; }
  return { stars, max: LEVELS.length * 3, done, n: LEVELS.length };
}

// The experiment Enter/Space plays from the sheet: the first unlocked one not yet cleared,
// else the first one short of three stars, else the last one.
export function nextUp() {
  const open = Math.min(LEVELS.length, progress.unlocked);
  for (let i = 0; i < open; i++) if (!cleared(i)) return i;
  for (let i = 0; i < open; i++) if (starsOf(i) < 3) return i;
  return open - 1;
}

// A clear of experiment i: keep the best score and stars, unlock the next one.
// Returns what changed, for the clear screen.
export function record(i, score, stars) {
  // a level reached through ?level= while still locked is practice: nothing is saved
  if (!isUnlocked(i)) return { newBest: false, prevBest: bestOf(i), newStars: false, unlockedNext: false, practice: true };
  const prevBest = bestOf(i); const prevStars = starsOf(i);
  const wasLocked = !isUnlocked(i + 1) && i + 1 < LEVELS.length;
  progress.best[i] = Math.max(prevBest, score);
  progress.stars[i] = Math.max(prevStars, stars);
  progress.unlocked = Math.max(progress.unlocked, Math.min(LEVELS.length, i + 2));
  save();
  return { newBest: score > prevBest, prevBest, newStars: stars > prevStars, unlockedNext: wasLocked };
}
