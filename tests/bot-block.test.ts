import { describe, expect, it } from 'vitest';
import { createBot } from '../src/bot/bot.ts';
import { createGame, mageCenter, type State } from '../src/rules/sim.ts';
import { PRESETS, type Build } from '../src/rules/spell.ts';

/** A fight in progress with a shot flying level at mage 1 from 25 wu on one side (-1 left, +1 right). */
function shotAtBot(side: -1 | 1): State {
  const s = createGame([PRESETS[0], PRESETS[1]]);
  s.phase = 'fight';
  const me = s.mages[1];
  me.mana = 100;
  const c = mageCenter(me);
  s.projectiles.push({ id: 900, owner: side > 0 ? 1 : 0, spell: PRESETS[0].spells[2], x: c.x + side * 25, y: c.y, vx: -side * 115, vy: 0, damage: 15, bounces: 3, bounced: side > 0 ? 1 : 0, life: 2, age: 0.5, homing: false, explode: false });
  return s;
}

describe('bot blocks', () => {
  it('walls off a shot on the side it comes from (an enemy shot, or its own bounced one), close to itself', () => {
    for (const side of [-1, 1] as const) {
      let walls = 0;
      for (let seed = 0; seed < 60; seed++) {
        const s = shotAtBot(side);
        const c = mageCenter(s.mages[1]).x;
        const input = createBot(1, { skill: 0.9, seed }).think(s);
        const slot = input.cast.findIndex(Boolean);
        if (slot >= 0 && s.mages[1].build.spells[slot].form === 'block') {
          walls++;
          expect(Math.sign(input.aimX - c)).toBe(side);
          expect(Math.abs(input.aimX - c)).toBeLessThan(12);
        }
      }
      expect(walls).toBeGreaterThan(3);
    }
  });

  it('puts up no block when nothing is flying and the foe is out of trap range', () => {
    let casts = 0;
    for (let seed = 0; seed < 200; seed++) {
      // Blocks, a zone out of reach and a shield: before the fix the idle block scored highest here.
      const walls: Build = { name: 'Стены', movement: 'walljump', spells: [
        { form: 'block', element: 'ice', mods: [] }, { form: 'block', element: 'fire', mods: [] },
        { form: 'zone', element: 'fire', mods: [] }, { form: 'shield', element: 'ice', mods: [] }] };
      const s = createGame([PRESETS[0], walls]);
      s.phase = 'fight';
      s.mages[1].x = s.mages[0].x + 120;
      const input = createBot(1, { skill: 0.9, seed }).think(s);
      const slot = input.cast.findIndex(Boolean);
      if (slot < 0) continue;
      casts++;
      expect(s.mages[1].build.spells[slot].form).not.toBe('block');
    }
    expect(casts).toBeGreaterThan(5);
  });
});
