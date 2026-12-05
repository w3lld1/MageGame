import { describe, expect, it } from 'vitest';
import { createBot } from '../src/bot/bot.ts';
import { createGame, step, NO_INPUT } from '../src/rules/sim.ts';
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
});
