import { describe, expect, it } from 'vitest';
import { blend, positions } from '../src/client/interp.ts';
import { createGame } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';

describe('smooth drawing between states', () => {
  const pair = () => {
    const a = createGame([PRESETS[0], PRESETS[1]]);
    const b = positions(a);
    return { a, b };
  };
  it('draws mages part way between the two states', () => {
    const { a, b } = pair();
    b.mages[0].x = a.mages[0].x + 10;
    const m = blend(a, b, 0.25).mages[0];
    expect(m.x).toBeCloseTo(a.mages[0].x + 2.5, 5);
    expect(b.mages[0].x).toBe(a.mages[0].x + 10);
  });
  it('slides an existing projectile on both axes and clamps t below 0', () => {
    const { a, b } = pair();
    const bolt = { id: 5, owner: 0, spell: PRESETS[0].spells[0], x: 40, y: 40, vx: 1, vy: 0, damage: 1, bounces: 0, bounced: 0, life: 1, age: 0, homing: false, explode: false };
    a.projectiles.push(bolt);
    b.projectiles.push({ ...bolt, x: 48, y: 44 });
    const p = blend(a, b, 0.5).projectiles[0];
    expect([p.x, p.y]).toEqual([44, 42]);
    expect(blend(a, b, -1).projectiles[0].x).toBe(40);
  });
  it('does not slide a mage across the arena on a respawn', () => {
    const { a, b } = pair();
    b.mages[0].x = a.mages[0].x + 100;
    expect(blend(a, b, 0.5).mages[0].x).toBe(b.mages[0].x);
  });
  it('a new projectile is drawn where it is; without a previous state or past t=1 the current state is drawn', () => {
    const { a, b } = pair();
    b.projectiles.push({ id: 77, owner: 0, spell: PRESETS[0].spells[0], x: 50, y: 50, vx: 1, vy: 0, damage: 1, bounces: 0, bounced: 0, life: 1, age: 0, homing: false, explode: false });
    expect(blend(a, b, 0.5).projectiles[0].x).toBe(50);
    expect(blend(null, b, 0.5)).toBe(b);
    expect(blend(a, b, 1.3)).toBe(b);
  });
  it('positions() copies mages so the next rules step does not move the old state', () => {
    const { a } = pair();
    const copy = positions(a);
    a.mages[0].x += 5;
    expect(copy.mages[0].x).toBe(a.mages[0].x - 5);
  });
});
