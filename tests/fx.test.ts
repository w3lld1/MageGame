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
  });

  it('a hit flashes a ring that grows to about 12 wu in 0.15 s', () => {
    const fx = new Fx();
    fx.consume([hit(20)], s);
    for (let i = 0; i < 9; i++) fx.update(1 / 60);
    const ring = fx.particles.filter((p) => p.ch);
    expect(ring.length).toBeGreaterThanOrEqual(12);
    const far = Math.max(...ring.map((p) => Math.hypot(p.x - 120, p.y - 60)));
    expect(far).toBeGreaterThanOrEqual(10);
    expect(far).toBeLessThanOrEqual(16);
  });

  it('a hit below 1 damage shows nothing', () => {
    const fx = new Fx();
    fx.consume([hit(0.5)], s);
    expect(fx.particles).toHaveLength(0);
  });
});
