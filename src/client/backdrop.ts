// The look of an arena and its background layers. A layer is a pattern keyed on its own cells: a layer of depth `d`
// sees the view's top-left at (view.x * d, view.y * d), so a camera shift of Δ wu moves it by Δ * d. No DOM, no
// Math.random: the patterns are formulas of the cell.
import { ARENA } from '../rules/data.ts';
import { CELL_WU, type View } from './camera.ts';
import type { Cells } from './cells.ts';

export interface ArenaLook {
  /** Background colour of the view. */
  readonly sky: string;
  /** Colours of the far layers: stars (two), mountains, ruins. */
  readonly far: readonly string[];
  /** Colours of platform bodies, light to dark. */
  readonly ground: readonly string[];
  /** Colour of platform top edges. */
  readonly edge: string;
  /** Colours of pillars and walls. */
  readonly wall: readonly string[];
}

export interface BackdropLayer {
  /** 0 < depth < 1: the layer is drawn as if the view's top-left were at (view.x * depth, view.y * depth). */
  readonly depth: number;
  draw(cells: Cells, view: View, t: number): void;
}

/** One look per arena of `ARENAS`, in the same order: night ruins, violet dusk towers, green dawn steps. */
const LOOKS: readonly ArenaLook[] = [
  {
    sky: '#06070b',
    far: ['#1c2233', '#2a3148', '#121622', '#0d1019'],
    ground: ['#6a7385', '#4a5163', '#2c3140'],
    edge: '#b8c0d0',
    wall: ['#9aa3b5', '#4a5163'],
  },
  {
    sky: '#0b0610',
    far: ['#2c1d38', '#4a3560', '#1d1228', '#150c1d'],
    ground: ['#8a6a9c', '#5e4570', '#33243f'],
    edge: '#e0c6ee',
    wall: ['#b394c4', '#5a4168'],
  },
  {
    sky: '#040a09',
    far: ['#173129', '#2e5848', '#0f231c', '#0a1814'],
    ground: ['#9c8a52', '#6e5f36', '#3e3520'],
    edge: '#efdca0',
    wall: ['#c4b07a', '#6a5a32'],
  },
];

/** The look of an arena; an index that is not an arena reads as the first one. */
export function arenaLook(arena: number): ArenaLook {
  return LOOKS[arena] ?? LOOKS[0];
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** A number in [0, 1) from a cell of a layer. */
function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

type Column = (cells: Cells, col: number, gx: number, oy: number, bottom: number, t: number) => void;

/** A layer drawn column by column; `gx` is the layer's own column and `oy` the layer row at the top of the view.
 * `bottom` is the layer row that sits at the bottom of the view when the camera is down at the arena floor: it follows
 * the view's height, so silhouettes stand on the floor at any zoom. */
function layer(depth: number, column: Column): BackdropLayer {
  return {
    depth,
    draw(cells, view, t) {
      // Whole layer cells: a shift snaps to a cell, so the drawing moves as one piece.
      const ox = Math.round((view.x * depth) / CELL_WU.x);
      const oy = Math.round((view.y * depth) / CELL_WU.y);
      const bottom = Math.round((ARENA.h * depth) / CELL_WU.y + view.rows * (1 - depth));
      for (let col = 0; col < cells.cols; col++) column(cells, col, ox + col, oy, bottom, t);
    },
  };
}

/** Writes the cells of a silhouette whose top edge is layer row `top`: `ch(gy)` gives each character, '' for an empty
 * one, which still hides the layers behind. */
function fill(c: Cells, col: number, oy: number, top: number, ch: (gy: number) => string, color: string): void {
  for (let row = Math.max(0, top - oy); row < c.rows; row++) c.put(col, row, ch(oy + row) || ' ', color);
}

const cache = new Map<number, BackdropLayer[]>();

/** Background layers of an arena, far to near; platforms are not a layer (depth 1, drawn by the scene). */
export function backdropLayers(arena: number): BackdropLayer[] {
  const key = LOOKS[arena] ? arena : 0;
  const hit = cache.get(key);
  if (hit) return hit;
  // far: two star colours, then mountains, then ruins.
  const [dim, bright, hills, ruins] = arenaLook(arena).far;
  // Each arena sees another stretch of the same endless layers; an index that is not an arena reads as the first.
  const shift = key * 97;
  const stars = layer(0.15, (c, col, gx, oy, _bottom, t) => {
    // Twinkling changes the character, never the place.
    const twinkle = (Math.sin(t * 1.3 + gx * 0.7) + 1) / 2 > 0.85;
    for (let row = 0; row < c.rows; row++) {
      const r = hash(gx + shift, oy + row);
      if (r >= 0.05) continue;
      const ch = r < 0.04 ? '.' : r < 0.045 ? '+' : '*';
      c.put(col, row, twinkle && ch === '.' ? '+' : ch, r < 0.025 ? dim : bright);
    }
  });
  const mountains = layer(0.35, (c, col, lx, oy, bottom) => {
    const gx = lx + shift;
    const height = (x: number): number => Math.round(c.rows * (0.3 + 0.08 * Math.sin(x / 7) + 0.05 * Math.sin(x / 2.3)));
    const h = height(gx);
    const l = height(gx - 1);
    const r = height(gx + 1);
    const ridge = l < h && r < h ? '^' : l < r ? '/' : l > r ? '\\' : '_';
    fill(c, col, oy, bottom - h, (gy) => (gy === bottom - h ? ridge : mod(gx * 7 + gy, 5) === 0 ? '.' : mod(gx + gy * 3, 11) === 0 ? ':' : ''), hills);
  });
  const towers = layer(0.6, (c, col, lx, oy, bottom) => {
    const gx = lx + shift;
    // Distant ruined towers over a broken wall.
    const tower = Math.abs(mod(gx * 37, 53) - 26) < 4 ? 18 + mod(gx * 13, 9) : 0;
    const h = Math.max(tower, Math.round(8 + 4 * Math.sin(gx / 9) + 3 * Math.sin(gx / 3.7)));
    const top = bottom - Math.round(((4 + h) * c.rows) / 70);
    fill(c, col, oy, top, (gy) => (gy === top ? '_' : mod(gx + gy, 7) === 0 ? '|' : mod(gx * 3 + gy, 11) === 0 ? '#' : mod(gx + 2 * gy, 3) === 0 ? '.' : ''), ruins);
  });
  const layers = [stars, mountains, towers];
  cache.set(key, layers);
  return layers;
}
