import { describe, expect, it } from 'vitest';
import { createBot } from '../src/bot/bot.ts';
import { addEvents, matchReport, newStats, statRows } from '../src/client/stats.ts';
import { createGame, step, type GameEvent } from '../src/rules/sim.ts';
import { PRESETS, encodeBuild } from '../src/rules/spell.ts';

describe('match stats', () => {
  it('counts casts per mage and the damage each mage took by source, across several batches', () => {
    const st = newStats();
    addEvents(st, [
      { type: 'cast', mage: 0, form: 'projectile', element: 'fire', x: 0, y: 0 },
      { type: 'cast', mage: 0, form: 'zone', element: 'ice', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: 15, element: 'fire', x: 0, y: 0 },
      { type: 'fizzle', mage: 1, slot: 0, why: 'mana' },
    ]);
    addEvents(st, [
      { type: 'cast', mage: 1, form: 'beam', element: 'lightning', x: 0, y: 0 },
      { type: 'hit', mage: 0, damage: 22, element: 'lightning', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: 0.5, element: 'lava', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: 0.5, element: 'lava', x: 0, y: 0 },
    ]);
    expect(st.casts).toEqual([2, 1]);
    expect(st.taken[1]).toEqual({ fire: 15, ice: 0, lightning: 0, lava: 1 });
    expect(st.taken[0].lightning).toBe(22);
  });

  it('ignores malformed events from a snapshot instead of throwing', () => {
    const st = newStats();
    const bad = [
      { type: 'cast', mage: 5, form: 'beam', element: 'fire', x: 0, y: 0 },
      { type: 'hit', mage: 0, damage: 3, element: 'poison', x: 0, y: 0 },
      { type: 'hit', mage: 0, damage: 3, element: 'constructor', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: NaN, element: 'fire', x: 0, y: 0 },
      { type: 'hit', mage: 1, damage: -40, element: 'fire', x: 0, y: 0 },
    ] as unknown as GameEvent[];
    expect(() => addEvents(st, bad)).not.toThrow();
    expect(st).toEqual(newStats());
  });

  it('table rows are whole numbers, and a round score from a bad snapshot cannot carry markup', () => {
    const st = newStats();
    addEvents(st, [{ type: 'hit', mage: 0, damage: 14.6, element: 'fire', x: 0, y: 0 }, { type: 'hit', mage: 0, damage: 0.6, element: 'lava', x: 0, y: 0 }]);
    const rows = statRows(st, ['<img src=x onerror=alert(1)>', 2]);
    expect(rows[0]).toEqual(['Раунды', 0, 2]);
    expect(rows.find((r) => r[0] === 'Получил урона')).toEqual(['Получил урона', 16, 0]); // 15 fire + 1 lava, the total is the sum of the rounded parts
    for (const r of rows) expect(r.slice(1).every((x) => Number.isInteger(x))).toBe(true);
  });

  it('reads the events a real match produces', () => {
    const s = createGame([PRESETS[0], PRESETS[2]]);
    const bots = [createBot(0, { skill: 0.9, seed: 3 }), createBot(1, { skill: 0.9, seed: 4 })];
    const st = newStats();
    while (s.phase !== 'over' && s.tick < 60 * 60 * 5) addEvents(st, step(s, [bots[0].think(s), bots[1].think(s)]));
    expect(st.casts[0]).toBeGreaterThan(0);
    expect(st.casts[1]).toBeGreaterThan(0);
    const rows = statRows(st, s.wins);
    expect(rows[0][1] + rows[0][2]).toBeGreaterThanOrEqual(2);
    expect(rows[2][1] + rows[2][2]).toBeGreaterThan(0);
  });
});

describe('match report', () => {
  it('is plain text with both builds, their codes, rounds, casts and damage, and the winner', () => {
    const st = newStats();
    addEvents(st, [
      { type: 'cast', mage: 1, form: 'beam', element: 'lightning', x: 0, y: 0 },
      { type: 'hit', mage: 0, damage: 22.4, element: 'lightning', x: 0, y: 0 },
    ]);
    const text = matchReport(st, [0, 2], ['Ты', 'Бот (Маг)'], [PRESETS[0], PRESETS[2]], 'Руины', 1);
    const lines = text.split('\n');
    expect(lines[0]).toContain('Руины');
    expect(lines[1]).toBe(`Ты: ${PRESETS[0].name} ${encodeBuild(PRESETS[0])}, раунды 0, заклинаний 0, получил урона 22 (огонь 0, лёд 0, молния 22, лава 0)`);
    expect(lines[2]).toContain(`Бот (Маг): ${PRESETS[2].name} ${encodeBuild(PRESETS[2])}, раунды 2, заклинаний 1`);
    expect(lines[3]).toBe('Победа: Бот (Маг)');
    expect(matchReport(st, [1, 1], ['А', 'Б'], [PRESETS[0], PRESETS[1]], 'Башни', null).split('\n')[3]).toBe('Ничья');
    expect(matchReport(st, [2, 0], ['А', 'Б'], [PRESETS[0], PRESETS[1]], 'Башни', 0).split('\n')[3]).toBe('Победа: А');
    expect(matchReport(st, [NaN, undefined], ['А', 'Б'], [PRESETS[0], PRESETS[1]], 'Башни', null)).toContain('раунды 0, заклинаний 0');
  });
});
