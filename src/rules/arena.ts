import { ARENA, ROW } from './data.ts';

/** An axis-aligned rectangle in world units (x, y = top-left corner). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Arena {
  readonly name: string;
  readonly platforms: readonly Rect[];
  /** Feet positions where the two mages start a round. */
  spawns: [{ x: number; y: number }, { x: number; y: number }];
}

/** A left-right symmetric arena: `left` is mirrored to the right half, `middle` is used as is. Heights in rows. */
function symmetric(name: string, left: Rect[], middle: Rect[], spawn: { x: number; y: number }): Arena {
  const rows = (r: Rect): Rect => ({ x: r.x, y: r.y * ROW, w: r.w, h: r.h * ROW });
  const mirror = (r: Rect): Rect => ({ ...r, x: ARENA.w - r.x - r.w });
  const half = left.map(rows);
  return {
    name,
    platforms: [...half, ...half.map(mirror), ...middle.map(rows)],
    spawns: [{ x: spawn.x, y: spawn.y * ROW }, { x: ARENA.w - spawn.x, y: spawn.y * ROW }],
  };
}

/** The arenas (GDD scope tier Alpha: 3 arenas). All of them are mirror images left to right, so neither side is
 * favoured. Platforms are 3 rows thick; a mage needs about 16 rows of headroom. Floors stay above row 57: the bot
 * reads anything lower as "the lava is close" (src/bot/bot.ts) and would hop all the time. */
export const ARENAS: readonly Arena[] = [
  // Floating platforms over lava, two pillars to wall-jump from.
  symmetric('Руины', [
    { x: 8, y: 54, w: 42, h: 3 },
    { x: 38, y: 36, w: 30, h: 3 },
    { x: 6, y: 19, w: 22, h: 3 },
    { x: 80, y: 12, w: 4, h: 26 },
  ], [
    { x: 100, y: 50, w: 40, h: 3 },
    { x: 104, y: 24, w: 32, h: 3 },
  ], { x: 28, y: 54 }),
  // Two hanging towers with lookouts on top (walk under them, wall-jump up them), a long bridge between them and a low
  // island in the middle.
  symmetric('Башни', [
    { x: 8, y: 56, w: 38, h: 3 },
    { x: 56, y: 22, w: 6, h: 16 },
    { x: 46, y: 19, w: 26, h: 3 },
    { x: 4, y: 34, w: 20, h: 3 },
  ], [
    { x: 96, y: 57, w: 48, h: 3 },
    { x: 92, y: 38, w: 56, h: 3 },
    { x: 110, y: 18, w: 20, h: 3 },
  ], { x: 26, y: 56 }),
  // A staircase of ledges up to one high platform in the middle; open sky above.
  symmetric('Ступени', [
    { x: 4, y: 56, w: 30, h: 3 },
    { x: 40, y: 46, w: 24, h: 3 },
    { x: 72, y: 36, w: 22, h: 3 },
    { x: 8, y: 26, w: 24, h: 3 },
  ], [
    { x: 104, y: 26, w: 32, h: 3 },
    { x: 100, y: 57, w: 40, h: 3 },
  ], { x: 19, y: 56 }),
];

/** The arena of a state; an index that is not an arena reads as the first one, so the rules never throw on it. */
export function arenaOf(s: { arena: number }): Arena {
  return ARENAS[s.arena] ?? ARENAS[0];
}

export const BOUNDS: Rect = { x: 0, y: 0, w: ARENA.w, h: ARENA.h };

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function pointIn(px: number, py: number, r: Rect): boolean {
  return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;
}
