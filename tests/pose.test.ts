import { describe, expect, it } from 'vitest';
import { castFormOf, poseOf, stepLanding } from '../src/client/pose.ts';
import { createGame } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';

describe('mage pose', () => {
  const mage = () => {
    const m = createGame([PRESETS[0], PRESETS[1]]).mages[0];
    m.grounded = true; m.vx = 0; m.castFlash = 9;
    return m;
  };
  it('casts with the form being charged, else the last one cast', () => {
    const m = mage();
    expect(castFormOf(m)).toBeUndefined();
    m.lastCastForm = 'beam';
    expect(castFormOf(m)).toBe('beam');
    const slot = m.build.spells.findIndex((sp) => sp.form !== 'beam');
    expect(slot).toBeGreaterThanOrEqual(0);
    m.casting = { slot, t: 0, need: 1, max: 1, aimX: 0, aimY: 0 };
    expect(castFormOf(m)).toBe(m.build.spells[slot].form);
  });
  it('picks dash while dash invulnerability lasts, then the air or ground pose', () => {
    const m = mage();
    m.invulnT = 0.1; m.grounded = false; m.vy = -5;
    expect(poseOf(m, 0)).toBe('dash');
    m.invulnT = 0;
    expect(poseOf(m, 0)).toBe('jump');
  });
  it('squashes for a moment after landing, but not while running and not after a respawn', () => {
    const m = mage();
    const a = { landT: 0, wasAir: false };
    m.grounded = false; stepLanding(a, m, 0.016);
    m.grounded = true; stepLanding(a, m, 0.016);
    expect(poseOf(m, a.landT)).toBe('land');
    m.vx = 30;
    expect(poseOf(m, a.landT)).toBe('run');
    m.vx = 0;
    for (let i = 0; i < 10; i++) stepLanding(a, m, 0.016);
    expect(poseOf(m, a.landT)).toBe('idle');
    // Died in the air: the respawn on the ground plays no squash.
    m.grounded = false; m.hp = 0; stepLanding(a, m, 0.016);
    m.grounded = true; m.hp = 100; stepLanding(a, m, 0.016);
    expect(a.landT).toBe(0);
  });
  it('shows a hit, a cast upwards and a fall', () => {
    const m = mage();
    m.hurtT = 0.2;
    expect(poseOf(m, 0)).toBe('hurt');
    m.hurtT = 0; m.castFlash = 0.05; m.lastCastForm = 'projectile';
    m.aimX = m.x; m.aimY = m.y - 100;
    expect(poseOf(m, 0)).toBe('castUp');
    m.castFlash = 9; m.grounded = false; m.vy = 40;
    expect(poseOf(m, 0)).toBe('fall');
  });
});
