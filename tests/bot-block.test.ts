import { describe, expect, it } from 'vitest';
import { createBot } from '../src/bot/bot.ts';
import { createGame, mageCenter, type State } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';

/** A fight in progress with an enemy shot flying at mage 1 from the left. */
function shotAtBot(): State {
  const s = createGame([PRESETS[0], PRESETS[1]]);
  s.phase = 'fight';
  const me = s.mages[1];
  me.mana = 100;
  me.cooldowns = me.cooldowns.map(() => 0) as typeof me.cooldowns;
  const c = mageCenter(me);
  s.projectiles.push({ id: 900, owner: 0, spell: PRESETS[0].spells[2], x: c.x - 12, y: c.y, vx: 115, vy: 0, damage: 15, bounces: 0, bounced: 0, life: 2, age: 0.2, homing: false, explode: false });
  return s;
}

describe('bot blocks', () => {
  it('walls off an incoming shot on the side it comes from, and does not put up blocks with no shot coming', () => {
    let walls = 0;
    let idle = 0;
    for (let seed = 0; seed < 60; seed++) {
      const s = shotAtBot();
      const c = mageCenter(s.mages[1]).x;
      const input = createBot(1, { skill: 0.9, seed }).think(s);
      const slot = input.cast.findIndex(Boolean);
      if (slot >= 0 && s.mages[1].build.spells[slot].form === 'block') { walls++; expect(input.aimX).toBeLessThan(c); expect(c - input.aimX).toBeLessThan(12); }
      const calm = createGame([PRESETS[0], PRESETS[1]]);
      calm.phase = 'fight';
      calm.mages[1].x = calm.mages[0].x + 120; // out of trap range, nothing flying
      const quiet = createBot(1, { skill: 0.9, seed }).think(calm);
      const q = quiet.cast.findIndex(Boolean);
      if (q >= 0 && calm.mages[1].build.spells[q].form === 'block') idle++;
    }
    expect(walls).toBeGreaterThan(3);
    expect(idle).toBe(0);
  });
});
