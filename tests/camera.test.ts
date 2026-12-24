import { describe, expect, it } from 'vitest';
import { ARENA } from '../src/rules/data.ts';
import { Matrix4, Vector3 } from 'three';
import { createBot } from '../src/bot/bot.ts';
import { ARENAS } from '../src/rules/arena.ts';
import { createGame, step } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { SCALE_MAX, eyeOf, follow, MAGE_BOX, newCamera, projection, toScreen, toWorld, type View } from '../src/client/camera.ts';

const FULL_HD = { w: 1920, h: 1080 };

/** Right and bottom world edges of the visible part of a view on `screen`. */
function edges(v: View): { x1: number; y1: number } {
  return { x1: v.x + v.w, y1: v.y + v.h };
}

describe('camera', () => {
  it('centres the arena on a very wide screen', () => {
    const screen = { w: 4000, h: 600 };
    const v = follow(newCamera(), [{ x: 4, y: 120 }, { x: 236, y: 120 }], screen, 1 / 60);
    const { x1 } = edges(v);
    expect(v.x).toBeLessThan(0);
    expect(x1).toBeGreaterThan(ARENA.w);
    expect(v.x + x1).toBeCloseTo(ARENA.w, 9);
  });

  it('cuts boxes of mages beyond the arena edge and stays inside it', () => {
    const v = follow(newCamera(), [{ x: -5, y: 120 }, { x: 20, y: 120 }], FULL_HD, 1 / 60);
    expect(v.x).toBe(0);
    expect(edges(v).y1).toBeCloseTo(ARENA.h, 9);
    expect(edges(v).x1).toBeGreaterThanOrEqual(20 + MAGE_BOX.w / 2);
    expect(v.y).toBeLessThanOrEqual(ARENA.h - MAGE_BOX.h);
    expect(v.scale).toBeLessThanOrEqual(SCALE_MAX);
  });

  it('puts the extra height of a tall screen on top', () => {
    const screen = { w: 1000, h: 2000 };
    const v = follow(newCamera(), [{ x: 100, y: 100 }, { x: 140, y: 100 }], screen, 1 / 60);
    expect(v.y).toBeLessThan(0);
    expect(edges(v).y1).toBeCloseTo(ARENA.h, 9);
  });

  it('frames the mages with a 24 wu margin when the zoom is not capped', () => {
    const feet = [{ x: 60, y: 100 }, { x: 180, y: 100 }];
    const v = follow(newCamera(), feet, FULL_HD, 1 / 60);
    const fitW = FULL_HD.w / (180 - 60 + MAGE_BOX.w + 48);
    const fitH = FULL_HD.h / (MAGE_BOX.h + 32);
    expect(v.scale).toBeCloseTo(Math.min(fitW, fitH), 9);
  });

  it('eases zoom and both axes, then stops exactly on the target', () => {
    const cam = newCamera();
    const start = { ...follow(cam, [{ x: 110, y: 90 }, { x: 130, y: 90 }], FULL_HD, 1 / 60) };
    const feet = [{ x: 74, y: 70 }, { x: 166, y: 70 }];
    const goal = follow(newCamera(), feet, FULL_HD, 1 / 60);
    expect(goal.scale).toBeLessThan(start.scale);
    const one = { ...follow(cam, feet, FULL_HD, 1 / 60) };
    expect(one.scale).toBeLessThan(start.scale);
    expect(one.scale).toBeGreaterThan(goal.scale + (start.scale - goal.scale) * 0.5);
    expect(one.y).toBeLessThan(start.y);
    expect(one.y).toBeGreaterThan(goal.y);
    let prev = one;
    let v = one;
    for (let i = 0; i < 120; i++) {
      prev = v;
      v = { ...follow(cam, feet, FULL_HD, 1 / 60) };
    }
    expect(v).toEqual(prev);
    expect(v).toEqual(goal);
  });

  it('moves smoothly and does not zoom in past 13 px per wu', () => {
    const cam = newCamera();
    const a = { ...follow(cam, [{ x: 110, y: 100 }, { x: 130, y: 100 }], FULL_HD, 1 / 60) };
    const b = { ...follow(cam, [{ x: 110, y: 100 }, { x: 140, y: 100 }], FULL_HD, 1 / 60) };
    const shift = b.x + b.w / 2 - (a.x + a.w / 2);
    expect(shift).toBeGreaterThan(0);
    expect(shift).toBeLessThan(1);
    expect(a.scale).toBe(13);
  });

  it('starts moving at once when the mages leave an arena edge', () => {
    const cam = newCamera();
    for (let i = 0; i < 120; i++) follow(cam, [{ x: 5, y: 100 }, { x: 15, y: 100 }], FULL_HD, 1 / 60);
    const atEdge = { ...cam.view! };
    expect(atEdge.x).toBe(0);
    // Still in frame, so no nudge: only the eased centre moves the view, and it must start from what was shown.
    const v = follow(cam, [{ x: 90, y: 100 }, { x: 100, y: 100 }], FULL_HD, 1 / 60);
    expect(v.x).toBeGreaterThan(0);
  });

  it('zooms out and shifts in one frame when the mages fly apart vertically and horizontally', () => {
    const cam = newCamera();
    for (let i = 0; i < 30; i++) follow(cam, [{ x: 110, y: 110 }, { x: 130, y: 110 }], FULL_HD, 1 / 60);
    const feet = [{ x: 10, y: 120 }, { x: 230, y: 40 }];
    const v = follow(cam, feet, FULL_HD, 1 / 60);
    const { x1, y1 } = edges(v);
    for (const p of feet) {
      expect(Math.max(0, p.x - MAGE_BOX.w / 2)).toBeGreaterThanOrEqual(v.x - 1e-9);
      expect(Math.min(ARENA.w, p.x + MAGE_BOX.w / 2)).toBeLessThanOrEqual(x1 + 1e-9);
      expect(p.y - MAGE_BOX.h).toBeGreaterThanOrEqual(v.y - 1e-9);
      expect(p.y).toBeLessThanOrEqual(y1 + 1e-9);
    }
  });

  it('shows the whole arena when no mage is in it', () => {
    const v = follow(newCamera(), [{ x: -100, y: 300 }, { x: 400, y: 300 }], FULL_HD, 1 / 60);
    expect(v.scale).toBeCloseTo(FULL_HD.w / ARENA.w, 9);
  });

  it('survives a bad dt and a screen with no area', () => {
    const cam = newCamera();
    const feet = [{ x: 100, y: 100 }, { x: 140, y: 100 }];
    const first = { ...follow(cam, feet, FULL_HD, 1 / 60) };
    expect(follow(cam, feet, FULL_HD, Number.NaN)).toEqual(first);
    expect(follow(cam, feet, FULL_HD, -1)).toEqual(first);
    expect(follow(cam, feet, { w: 0, h: 0 }, 1 / 60)).toEqual(first);
    expect(follow(cam, feet, FULL_HD, 1 / 60)).toEqual(first);
    const empty = follow(newCamera(), feet, { w: 0, h: 600 }, 1 / 60);
    expect(empty.w).toBe(0);
    expect(Number.isFinite(toWorld(empty, 10, 10).x)).toBe(true);
  });

  it('maps a world point to the screen and back', () => {
    const v = follow(newCamera(), [{ x: 100, y: 100 }, { x: 140, y: 100 }], FULL_HD, 1 / 60);
    const p = toScreen(v, 123.4, 56.7);
    const w = toWorld(v, p.x, p.y);
    expect(w.x).toBeCloseTo(123.4, 9);
    expect(w.y).toBeCloseTo(56.7, 9);
  });

  it('projects the battle plane exactly onto the screen, so the mouse aims where it points', () => {
    for (const lavaY of [113, 40]) {
      const v = follow(newCamera(), [{ x: 60, y: 60 }, { x: 150, y: 100 }], FULL_HD, 1 / 60);
      const eye = eyeOf(v, lavaY);
      const m = projection(new Matrix4(), v, eye);
      for (const [x, y] of [[v.x, v.y], [v.x + v.w, v.y + v.h], [100, 70]]) {
        const ndc = new Vector3(x - eye.x, ARENA.h - y - eye.y, -eye.z).applyMatrix4(m);
        const px = toScreen(v, x, y);
        expect((ndc.x + 1) / 2 * FULL_HD.w).toBeCloseTo(px.x, 6);
        expect((1 - ndc.y) / 2 * FULL_HD.h).toBeCloseTo(px.y, 6);
      }
    }
  });

  it('keeps the eye above the lava, so the lava is never seen from below', () => {
    const v = follow(newCamera(), [{ x: 60, y: 60 }, { x: 150, y: 100 }], FULL_HD, 1 / 60);
    expect(eyeOf(v, 10).y).toBeGreaterThan(ARENA.h - 10);
  });

  it('keeps both mages in frame during a bot match on every arena', () => {
    for (let arena = 0; arena < ARENAS.length; arena++) {
      const s = createGame([PRESETS[0], PRESETS[1]], arena);
      const bots = [createBot(0, { skill: 0.7, seed: 1 }), createBot(1, { skill: 0.7, seed: 2 })];
      const cam = newCamera();
      for (let i = 0; i < 60 * 40; i++) {
        step(s, [bots[0].think(s), bots[1].think(s)]);
        const v = follow(cam, s.mages, FULL_HD, 1 / 60);
        for (const m of s.mages.filter((x) => x.hp > 0)) {
          expect(Math.max(0, m.x - MAGE_BOX.w / 2)).toBeGreaterThanOrEqual(v.x - 1e-6);
          expect(Math.min(ARENA.w, m.x + MAGE_BOX.w / 2)).toBeLessThanOrEqual(v.x + v.w + 1e-6);
          expect(Math.min(ARENA.h, m.y)).toBeLessThanOrEqual(v.y + v.h + 1e-6);
          expect(Math.max(0, m.y - MAGE_BOX.h)).toBeGreaterThanOrEqual(v.y - 1e-6);
          expect(v.x).toBeGreaterThanOrEqual(-1e-6);
          expect(v.x + v.w).toBeLessThanOrEqual(ARENA.w + 1e-6);
        }
      }
    }
  });

  it('keeps both mages in frame in the same frame after a 100 wu dash', () => {
    const cam = newCamera();
    const a = { x: 110, y: 90 };
    for (let i = 0; i < 30; i++) follow(cam, [a, { x: 120, y: 90 }], FULL_HD, 1 / 60);
    const b = { x: 220, y: 90 };
    const v = follow(cam, [a, b], FULL_HD, 1 / 60);
    const { x1, y1 } = edges(v);
    for (const p of [a, b]) {
      expect(p.x - MAGE_BOX.w / 2).toBeGreaterThanOrEqual(v.x - 1e-9);
      expect(p.x + MAGE_BOX.w / 2).toBeLessThanOrEqual(x1 + 1e-9);
      expect(p.y - MAGE_BOX.h).toBeGreaterThanOrEqual(v.y - 1e-9);
      expect(p.y).toBeLessThanOrEqual(y1 + 1e-9);
    }
  });

  it('keeps both mages below the HUD during a bot match on every arena', () => {
    const screen = { w: 1536, h: 730, top: 150 };
    for (let arena = 0; arena < ARENAS.length; arena++) {
      const s = createGame([PRESETS[0], PRESETS[1]], arena);
      const bots = [createBot(0, { skill: 0.7, seed: 1 }), createBot(1, { skill: 0.7, seed: 2 })];
      const cam = newCamera();
      let highest = Infinity;
      for (let i = 0; i < 60 * 40; i++) {
        step(s, [bots[0].think(s), bots[1].think(s)]);
        const v = follow(cam, s.mages, screen, 1 / 60);
        expect(v.h * v.scale).toBeCloseTo(screen.h, 6);
        for (const m of s.mages.filter((x) => x.hp > 0)) {
          highest = Math.min(highest, toScreen(v, m.x, m.y - MAGE_BOX.h).y);
          expect(toScreen(v, m.x, m.y).y).toBeLessThanOrEqual(Math.max(screen.h, toScreen(v, m.x, ARENA.h).y) + 1e-6);
        }
      }
      expect(highest).toBeGreaterThan(screen.top - 3); // the box may stick out of the arena's sky by a hair
    }
  });

  it('gives at most half of a tiny window to the HUD', () => {
    const v = follow(newCamera(), [{ x: 60, y: 80 }, { x: 90, y: 80 }], { w: 300, h: 100, top: 150 }, 1 / 60);
    expect(v.scale).toBeGreaterThan(0);
    expect(toScreen(v, 60, 80).y).toBeLessThanOrEqual(100);
  });

  it('zooms in much slower than out, so a jump there and back does not pump the picture', () => {
    const near = [{ x: 100, y: 100 }, { x: 140, y: 100 }];
    const far = [{ x: 60, y: 60 }, { x: 180, y: 100 }];
    const change = (from: typeof near, to: typeof near): number => {
      const cam = newCamera();
      const a = follow(cam, from, FULL_HD, 1 / 60).scale;
      for (let i = 0; i < 12; i++) follow(cam, to, FULL_HD, 1 / 60);
      return Math.abs(Math.log((cam.view?.scale ?? 0) / a));
    };
    expect(change(far, near)).toBeLessThan(change(near, far) / 2);
  });

  it('snaps on the first call and holds still when the mages do', () => {
    const cam = newCamera();
    const feet = [{ x: 60, y: 100 }, { x: 90, y: 100 }];
    const first = { ...follow(cam, feet, FULL_HD, 1 / 60) };
    expect(follow(cam, feet, FULL_HD, 1 / 60)).toEqual(first);
    expect(cam.view).toEqual(first);
  });
});
