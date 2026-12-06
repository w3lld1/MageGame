import { describe, expect, it } from 'vitest';
import { ARENA } from '../src/rules/data.ts';
import { CELL_ASPECT, CELL_PX_MAX, CELL_WU, follow, MAGE_BOX, newCamera, toCell, toWorld, type View } from '../src/client/camera.ts';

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
    expect(v.cellW).toBeLessThanOrEqual(CELL_PX_MAX);
  });

  it('puts the extra height of a tall screen on top', () => {
    const screen = { w: 1000, h: 2000 };
    const v = follow(newCamera(), [{ x: 100, y: 100 }, { x: 140, y: 100 }], screen, 1 / 60);
    expect(v.y).toBeLessThan(0);
    expect(edges(v, screen).y1).toBeCloseTo(ARENA.h, 9);
  });

  it('frames the mages with a 24 wu margin when the cell is not capped', () => {
    const feet = [{ x: 60, y: 100 }, { x: 180, y: 100 }];
    const v = follow(newCamera(), feet, FULL_HD, 1 / 60);
    const fitW = FULL_HD.w / ((180 - 60 + MAGE_BOX.w + 48) / CELL_WU.x);
    const fitH = FULL_HD.h / ((MAGE_BOX.h + 32) / CELL_WU.y) / CELL_ASPECT;
    expect(v.cellW).toBeCloseTo(Math.min(fitW, fitH), 9);
  });

  it('eases zoom and both axes, then stops exactly on the target', () => {
    const cam = newCamera();
    const start = { ...follow(cam, [{ x: 110, y: 90 }, { x: 130, y: 90 }], FULL_HD, 1 / 60) };
    const feet = [{ x: 80, y: 70 }, { x: 160, y: 70 }];
    const goal = follow(newCamera(), feet, FULL_HD, 1 / 60);
    expect(goal.cellW).toBeLessThan(start.cellW);
    const one = { ...follow(cam, feet, FULL_HD, 1 / 60) };
    expect(one.cellW).toBeLessThan(start.cellW);
    expect(one.cellW).toBeGreaterThan(goal.cellW + (start.cellW - goal.cellW) * 0.5);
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
    expect(v.cellW).toBeCloseTo(FULL_HD.w / (ARENA.w / CELL_WU.x), 9);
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
    expect(empty.cols).toBe(0);
    expect(Number.isFinite(toWorld(empty, 10, 10).x)).toBe(true);
  });

  it('maps a world point to a cell and back', () => {
    const v = follow(newCamera(), [{ x: 100, y: 100 }, { x: 140, y: 100 }], FULL_HD, 1 / 60);
    const c = toCell(v, 123.4, 56.7);
    const w = toWorld(v, c.col * v.cellW, c.row * v.cellH);
    expect(w.x).toBeCloseTo(123.4, 9);
    expect(w.y).toBeCloseTo(56.7, 9);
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
