import { BUILD_BUDGET, ELEMENTS, FORMS, MAX_MODS, MOD_COST, MODS, MOVEMENTS } from './data.ts';
import { buildPoints, type Build, type Spell } from './spell.ts';

/** A random valid build within the point budget. `rand` returns 0..1. */
export function randomBuild(rand: () => number, name = 'random'): Build {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const spells: Spell[] = [];
  let left = BUILD_BUDGET;
  for (let i = 0; i < 4; i++) {
    const mods: Spell['mods'] = [];
    const want = Math.floor(rand() * (MAX_MODS + 1));
    for (let k = 0; k < want; k++) {
      const m = pick(MODS);
      if (!mods.includes(m) && MOD_COST[m] <= left) { mods.push(m); left -= MOD_COST[m]; }
    }
    spells.push({ form: pick(FORMS), element: pick(ELEMENTS), mods });
  }
  const b = { name, spells, movement: pick(MOVEMENTS) };
  if (buildPoints(b) > BUILD_BUDGET) throw new Error('randomBuild over budget');
  return b;
}
