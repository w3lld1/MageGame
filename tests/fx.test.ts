import { describe, expect, it } from 'vitest';
import { Fx } from '../src/client/fx.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { createGame } from '../src/rules/sim.ts';

const s = createGame([PRESETS[0], PRESETS[1]], 0);
const hit = (damage: number) => ({ type: 'hit' as const, mage: 1, damage, element: 'fire' as const, x: 120, y: 60 });

describe('Fx hit', () => {
  it('a 20 damage hit makes more particles than a 2 damage hit', () => {
    const big = new Fx();
    const small = new Fx();
    big.consume([hit(20)], s);
    small.consume([hit(2)], s);
    expect(big.particles.length).toBeGreaterThan(small.particles.length);
    expect(big.particles.length).toBeGreaterThanOrEqual(55);
  });

  it('a huge hit stays within the particle budget of one hit', () => {
    const fx = new Fx();
    fx.consume([hit(500)], s);
    expect(fx.particles.length).toBeLessThanOrEqual(60 + 2);
  });

  it('a hit sends out one shock ring that is gone after its time', () => {
    const fx = new Fx();
    fx.consume([hit(20)], s);
    expect(fx.waves).toHaveLength(1);
    expect(fx.waves[0]).toMatchObject({ x: 120, y: 60, element: 'fire', radius: 12 });
    for (let i = 0; i < 60; i++) fx.update(1 / 60);
    expect(fx.waves).toHaveLength(0);
  });

  it('sparks fly in depth too, and a broken block leaves solid shards', () => {
    const fx = new Fx();
    fx.consume([hit(20)], s);
    for (let i = 0; i < 6; i++) fx.update(1 / 60);
    expect(fx.particles.some((p) => p.z > 1)).toBe(true);
    expect(fx.particles.some((p) => p.z < -1)).toBe(true);
    const block = { id: 1, owner: 0, element: 'ice' as const, hp: 0, maxHp: 1, life: 1, explode: false, drift: false, contactCd: [0, 0] as [number, number], x: 10, y: 10, w: 4, h: 24 };
    fx.consume([{ type: 'blockBreak', block }], s);
    expect(fx.particles.filter((p) => p.shard).length).toBeGreaterThan(10);
  });

  it('a hit below 1 damage shows nothing', () => {
    const fx = new Fx();
    fx.consume([hit(0.5)], s);
    expect(fx.particles).toHaveLength(0);
    expect(fx.waves).toHaveLength(0);
  });
});
