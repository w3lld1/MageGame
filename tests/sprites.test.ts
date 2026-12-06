import { describe, expect, it } from 'vitest';
import { CELL_WU, MAGE_BOX } from '../src/client/camera.ts';
import { castFormOf, poseOf, stepLanding } from '../src/client/scene.ts';
import { HAND, SPRITE_H, SPRITE_W, mageFrame, mirror, type Pose } from '../src/client/sprites.ts';
import { FORMS, type Form } from '../src/rules/data.ts';
import { createGame } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';

const POSES: Pose[] = ['idle', 'run', 'jump', 'fall', 'hover', 'cast', 'castUp', 'hurt', 'wall', 'land', 'dash'];

describe('mage sprite', () => {
  it('fits the camera box of a mage', () => {
    expect(SPRITE_W * CELL_WU.x).toBeLessThanOrEqual(MAGE_BOX.w);
    expect(SPRITE_H * CELL_WU.y).toBeLessThanOrEqual(MAGE_BOX.h);
  });
  it('every pose and frame is strict printable ASCII inside SPRITE_W x SPRITE_H', () => {
    const all: Pose[] = [...POSES, 'dead'];
    for (const pose of all) {
      for (let f = 0; f < 16; f++) {
        for (const frame of [mageFrame({ pose, frame: f, blink: f % 2 === 0 }), mirror(mageFrame({ pose, frame: f, blink: false }))]) {
          expect(frame).toHaveLength(SPRITE_H);
          for (const row of frame) {
            expect(row).toHaveLength(SPRITE_W);
            for (const c of row) if (c) expect(c.ch).toMatch(/^[\x21-\x7e]$/);
          }
        }
      }
    }
  });
  it('the robe reaches the boots: the row under the lowest robe row holds the top of the legs', () => {
    for (const pose of POSES) {
      for (let f = 0; f < 16; f++) {
        const frame = mageFrame({ pose, frame: f, blink: false });
        const rows = (role: string) => frame.flatMap((row, y) => (row.some((c) => c?.role === role) ? [y] : []));
        const robe = rows('robe');
        const boot = rows('boot');
        expect(Math.min(...boot), `${pose} ${f}`).toBe(Math.max(...robe) + 1);
        for (const row of frame.slice(SPRITE_H - 2)) for (const c of row) if (c) expect(['boot', 'glow'], `${pose} ${f}: boot rows`).toContain(c.role);
        expect(Math.max(...boot, ...rows('glow').filter((y) => y >= SPRITE_H - 2)), `${pose} ${f}: feet`).toBe(SPRITE_H - 1);
      }
    }
  });
});

describe('mage animation frames', () => {
  const key = (pose: Pose, frame: number, form?: Form) =>
    mageFrame({ pose, frame, blink: false, form }).map((row) => row.map((c) => c?.ch ?? ' ').join('')).join('\n');
  it('death has 8 different frames, then stops on the last one', () => {
    const dead = Array.from({ length: 12 }, (_, f) => key('dead', f));
    expect(new Set(dead.slice(0, 8)).size).toBe(8);
    for (const f of [9, 10, 11]) expect(dead[f]).toBe(dead[8]);
  });
  it('each form casts with its own 4-phase animation, different from the others', () => {
    const sets = FORMS.map((form) => Array.from({ length: 4 }, (_, f) => key('cast', f, form)).join('|'));
    for (const form of FORMS) expect(new Set(Array.from({ length: 4 }, (_, f) => key('cast', f, form))).size, form).toBe(4);
    expect(new Set(sets).size).toBe(FORMS.length);
  });
  it('every form keeps the front hand where the staff starts, the robe and the boots, on both facings', () => {
    for (const form of FORMS) {
      for (let f = 0; f < 4; f++) {
        const cast = mageFrame({ pose: 'cast', frame: f, blink: false, form });
        expect(cast[HAND.row][HAND.col]?.role, `${form} ${f}`).toBe('skin');
        expect(mirror(cast)[HAND.row][SPRITE_W - 1 - HAND.col]?.role, `${form} ${f} mirrored`).toBe('skin');
        expect(cast.slice(7), `${form} ${f}: robe hem and boots`).toEqual(mageFrame({ pose: 'cast', frame: f, blink: false }).slice(7));
      }
    }
  });
  it('a form changes only the side cast pose', () => {
    const others: Pose[] = [...POSES.filter((p) => p !== 'cast'), 'dead'];
    for (const pose of others) {
      for (const form of FORMS) {
        for (let f = 0; f < 8; f++) expect(mageFrame({ pose, frame: f, blink: false, form }), `${pose} ${form} ${f}`).toEqual(mageFrame({ pose, frame: f, blink: false }));
      }
    }
  });
});

describe('staff hand', () => {
  it('HAND is the front hand of the cast frame, on both facings', () => {
    const cast = mageFrame({ pose: 'cast', frame: 0, blink: false });
    expect(cast[HAND.row][HAND.col]?.role).toBe('skin');
    expect(mirror(cast)[HAND.row][SPRITE_W - 1 - HAND.col]?.role).toBe('skin');
  });
});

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
});
