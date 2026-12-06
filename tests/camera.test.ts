import { describe, expect, it } from 'vitest';
import { ARENA } from '../src/rules/data.ts';
import { CELL_WU, follow, MAGE_BOX, newCamera, type View } from '../src/client/camera.ts';

const FULL_HD = { w: 1920, h: 1080 };

/** Right and bottom world edges of the visible part of a view on `screen`. */
function edges(v: View, screen = FULL_HD): { x1: number; y1: number } {
  return { x1: v.x + (screen.w / v.cellW) * CELL_WU.x, y1: v.y + (screen.h / v.cellH) * CELL_WU.y };
}

describe('camera', () => {
  it('centres the arena on a very wide screen', () => {
    const screen = { w: 4000, h: 600 };
    const v = follow(newCamera(), [{ x: 4, y: 120 }, { x: 236, y: 120 }], screen, 1 / 60);
    const { x1 } = edges(v, screen);
    expect(x1 - v.x).toBeGreaterThan(ARENA.w);
    expect(v.x + x1).toBeCloseTo(ARENA.w, 9);
  });

  it('cuts boxes of mages beyond the arena edge and stays inside it', () => {
    const v = follow(newCamera(), [{ x: -5, y: 120 }, { x: 20, y: 120 }], FULL_HD, 1 / 60);
    expect(v.x).toBeGreaterThanOrEqual(0);
    expect(edges(v).y1).toBeLessThanOrEqual(ARENA.h + 1e-9);
    expect(v.cellW).toBeLessThanOrEqual(24);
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

  it('snaps on the first call and holds still when the mages do', () => {
    const cam = newCamera();
    const feet = [{ x: 60, y: 100 }, { x: 90, y: 100 }];
    const first = { ...follow(cam, feet, FULL_HD, 1 / 60) };
    expect(follow(cam, feet, FULL_HD, 1 / 60)).toEqual(first);
    expect(cam.view).toEqual(first);
  });
});
