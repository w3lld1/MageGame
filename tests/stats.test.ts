import { describe, expect, it } from 'vitest';
import { addEvents, newStats } from '../src/client/stats.ts';
import type { GameEvent } from '../src/rules/sim.ts';

describe('match stats', () => {
  it('counts casts per mage and the damage each mage took by source, across several batches', () => {
    const st = newStats();
    addEvents(st, [
      { type: 'cast', mage: 0, form: 'projectile', element: 'fire', x: 0, y: 0 },
      { type: 'cast', mage: 0, form: 'zone', element: 'ice', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: 15, element: 'fire', x: 0, y: 0 },
      { type: 'fizzle', mage: 1 },
    ]);
    addEvents(st, [
      { type: 'cast', mage: 1, form: 'beam', element: 'lightning', x: 0, y: 0 },
      { type: 'hit', mage: 0, damage: 22, element: 'lightning', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: 0.5, element: 'lava', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: 0.5, element: 'lava', x: 0, y: 0 },
      { type: 'death', mage: 1, x: 0, y: 0 },
    ]);
    expect(st.casts).toEqual([2, 1]);
    expect(st.deaths).toEqual([0, 1]);
    expect(st.taken[1]).toEqual({ fire: 15, ice: 0, lightning: 0, lava: 1 });
    expect(st.taken[0].lightning).toBe(22);
  });

  it('ignores malformed events from a snapshot instead of throwing', () => {
    const st = newStats();
    const bad = [
      { type: 'cast', mage: 5, form: 'beam', element: 'fire', x: 0, y: 0 },
      { type: 'hit', mage: 0, damage: 3, element: 'poison', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: NaN, element: 'fire', x: 0, y: 0 },
    ] as unknown as GameEvent[];
    expect(() => addEvents(st, bad)).not.toThrow();
    expect(st).toEqual(newStats());
  });
});
