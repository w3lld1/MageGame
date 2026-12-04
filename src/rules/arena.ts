import { ARENA, ROW } from './data.ts';

/** An axis-aligned rectangle in world units (x, y = top-left corner). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The first arena: floating platforms over lava, two pillars to wall-jump from. Heights are given in rows. */
export const PLATFORMS: Rect[] = [
  { x: 8, y: 54 * ROW, w: 42, h: 3 * ROW },
  { x: 190, y: 54 * ROW, w: 42, h: 3 * ROW },
  { x: 100, y: 50 * ROW, w: 40, h: 3 * ROW },
  { x: 38, y: 36 * ROW, w: 30, h: 3 * ROW },
  { x: 172, y: 36 * ROW, w: 30, h: 3 * ROW },
  { x: 104, y: 24 * ROW, w: 32, h: 3 * ROW },
  { x: 6, y: 19 * ROW, w: 22, h: 3 * ROW },
  { x: 212, y: 19 * ROW, w: 22, h: 3 * ROW },
  { x: 80, y: 12 * ROW, w: 4, h: 26 * ROW },
  { x: 156, y: 12 * ROW, w: 4, h: 26 * ROW },
];

/** Feet positions where the two mages start a round. */
export const SPAWNS = [
  { x: 28, y: 54 * ROW },
  { x: 212, y: 54 * ROW },
];

export const BOUNDS: Rect = { x: 0, y: 0, w: ARENA.w, h: ARENA.h };

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function pointIn(px: number, py: number, r: Rect): boolean {
  return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;
}
