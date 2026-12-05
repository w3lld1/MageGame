import { describe, expect, it } from 'vitest';
import { simulateMatch } from '../src/bot/match.ts';
import { ARENAS, overlaps } from '../src/rules/arena.ts';
import { ARENA, MAGE } from '../src/rules/data.ts';
import { createGame } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';

describe('arenas', () => {
  ARENAS.forEach((a, i) => {
    describe(a.name, () => {
      it('is a mirror image left to right, so neither side is favoured', () => {
        const key = (r: { x: number; y: number; w: number; h: number }) => `${r.x.toFixed(3)},${r.y.toFixed(3)},${r.w},${r.h.toFixed(3)}`;
        const mirrored = a.platforms.map((r) => key({ ...r, x: ARENA.w - r.x - r.w })).sort();
        expect(mirrored).toEqual(a.platforms.map(key).sort());
        expect(a.spawns[1].x).toBeCloseTo(ARENA.w - a.spawns[0].x, 9);
        expect(a.spawns[1].y).toBe(a.spawns[0].y);
      });
      it('platforms are inside the arena and spawns stand on a platform with room for the mage', () => {
        for (const p of a.platforms) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x + p.w).toBeLessThanOrEqual(ARENA.w);
          expect(p.y + p.h).toBeLessThanOrEqual(ARENA.h);
        }
        for (const sp of a.spawns) {
          const under = a.platforms.find((p) => Math.abs(p.y - sp.y) < 1e-9 && sp.x - MAGE.hitW / 2 >= p.x && sp.x + MAGE.hitW / 2 <= p.x + p.w);
          expect(under, `${a.name} spawn ${sp.x}`).toBeDefined();
          const body = { x: sp.x - MAGE.hitW / 2, y: sp.y - MAGE.hitH, w: MAGE.hitW, h: MAGE.hitH };
          expect(a.platforms.some((p) => overlaps(body, p))).toBe(false);
        }
      });
      it('a game starts there with both mages on their spawns', () => {
        const s = createGame([PRESETS[0], PRESETS[1]], i);
        expect(s.arena).toBe(i);
        expect([s.mages[0].x, s.mages[1].x]).toEqual([a.spawns[0].x, a.spawns[1].x]);
      });
      it('bot matches end with a result', () => {
        for (let seed = 1; seed <= 3; seed++) {
          const r = simulateMatch([PRESETS[seed % 3], PRESETS[(seed + 1) % 3]], seed, 0.7, 60 * 60 * 5, i);
          expect(r.rounds).toBeLessThanOrEqual(5);
          expect(r.ticks).toBeLessThan(60 * 60 * 5);
        }
      });
    });
  });
  it('an unknown arena number falls back to the first arena', () => {
    expect(createGame([PRESETS[0], PRESETS[1]], 99).arena).toBe(0);
    expect(createGame([PRESETS[0], PRESETS[1]], -1).arena).toBe(0);
  });
});
