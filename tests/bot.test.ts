import { describe, expect, it } from 'vitest';
import { createBot } from '../src/bot/bot.ts';
import { createGame, lineClear, step, NO_INPUT, type Block } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';

describe('bot', () => {
  it('with bouncing shots does not beat itself: against a player who never casts it takes little damage from its own spells', () => {
    const architect = PRESETS.find((b) => b.name === 'Архитектор')!;
    let own = 0;
    for (let seed = 0; seed < 4; seed++) {
      const s = createGame([PRESETS[0], architect], seed % 3);
      const bot = createBot(1, { skill: 0.75, seed });
      while (s.phase !== 'over' && s.tick < 60 * 60 * 5) {
        // The player never casts, so every non-lava hit on the bot is its own.
        for (const e of step(s, [NO_INPUT, bot.think(s)])) if (e.type === 'hit' && e.mage === 1 && e.element !== 'lava') own += e.damage;
      }
      expect(s.matchWinner).toBe(1);
    }
    expect(own / 4).toBeLessThan(30);
  });

  it('line of fire: open air is clear, a block or a platform in between is not', () => {
    const s = createGame([PRESETS[0], PRESETS[1]]);
    const y = 10; // above the pillars of the first arena
    expect(lineClear(s, 60, y, 180, y)).toBe(true);
    s.blocks.push({ id: 99, owner: 1, element: 'ice', x: 118, y: y - 10, w: 4, h: 20, hp: 90, maxHp: 90, life: 8, explode: false, drift: false, contactCd: [0, 0] } as Block);
    expect(lineClear(s, 60, y, 180, y)).toBe(false);
    expect(lineClear(s, 60, y, 110, y)).toBe(true);
    expect(lineClear(s, 120, 10, 120, 119)).toBe(false);
  });
});
