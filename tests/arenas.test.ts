import { describe, expect, it } from 'vitest';
import { simulateMatch } from '../src/bot/match.ts';
import { ARENAS, overlaps } from '../src/rules/arena.ts';
import { ARENA, DT, MAGE, ROUND } from '../src/rules/data.ts';
import { NO_INPUT, createGame, step } from '../src/rules/sim.ts';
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
      it('the rules stand the mages on this arena\'s floor, also after a new round', () => {
        const s = createGame([PRESETS[0], PRESETS[1]], i);
        const idle = [NO_INPUT, NO_INPUT] as [typeof NO_INPUT, typeof NO_INPUT];
        for (let t = 0; t < Math.ceil(ROUND.introTime / DT) + 30; t++) step(s, idle);
        expect(s.phase).toBe('fight');
        for (const k of [0, 1]) {
          expect(s.mages[k].grounded).toBe(true);
          expect(s.mages[k].y).toBeCloseTo(a.spawns[k].y, 6);
        }
        s.mages[1].hp = 0;
        for (let t = 0; t < Math.ceil((ROUND.outroTime + ROUND.introTime) / DT) + 30; t++) step(s, idle);
        expect(s.round).toBe(2);
        expect(s.mages[1].y).toBeCloseTo(a.spawns[1].y, 6);
        expect(s.mages[1].grounded).toBe(true);
      });
      it('every floor of this arena holds a mage dropped onto it (the rules collide with this arena)', () => {
        const idle = [NO_INPUT, NO_INPUT] as [typeof NO_INPUT, typeof NO_INPUT];
        for (const p of a.platforms.filter((r) => r.w >= 8)) {
          const s = createGame([PRESETS[0], PRESETS[1]], i);
          for (let t = 0; t < Math.ceil(ROUND.introTime / DT) + 1; t++) step(s, idle);
          const m = s.mages[0];
          m.x = p.x + p.w / 2; m.y = p.y - 1; m.vy = 0; m.grounded = false;
          s.mages[1].x = p.x + p.w / 2 > ARENA.w / 2 ? 20 : ARENA.w - 20;
          for (let t = 0; t < 40; t++) step(s, idle);
          expect(Math.abs(m.y - p.y), `${a.name} floor at x ${p.x}`).toBeLessThan(0.1);
        }
      });
      it('spawns are clear of the bot\'s "lava is close" margin', () => {
        // src/bot/bot.ts: lavaClose = me.y > lavaY - 14; a floor below that makes the bot hop without end.
        for (const sp of a.spawns) expect(sp.y).toBeLessThan(ROUND.lavaFrom - 14);
        for (const p of a.platforms) if (p.w >= 8) expect(p.y).toBeLessThan(ROUND.lavaFrom - 14);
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
    expect(createGame([PRESETS[0], PRESETS[1]], NaN).arena).toBe(0);
    expect(createGame([PRESETS[0], PRESETS[1]], 1.5).arena).toBe(0);
  });
  it('a snapshot with an arena that does not exist is dropped', async () => {
    const { isSnapshot } = await import('../src/client/net.ts');
    const state = createGame([PRESETS[0], PRESETS[1]], 2);
    expect(isSnapshot({ t: 'snap', state, events: [], ack: 0 })).toBe(true);
    for (const arena of [undefined, -1, ARENAS.length, 1.5, '1']) expect(isSnapshot({ t: 'snap', state: { ...state, arena }, events: [], ack: 0 })).toBe(false);
  });
});
