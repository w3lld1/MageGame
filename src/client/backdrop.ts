// The look of an arena and its background layers. A layer is a pattern keyed on its own cells: a layer of depth `d`
// sees the view's top-left at (view.x * d, view.y * d), so a camera shift of Δ wu moves it by Δ * d. No DOM, no
// Math.random: the patterns are formulas of the cell.
import { ARENA } from '../rules/data.ts';
import { CELL_WU, type View } from './camera.ts';
import type { Cells } from './cells.ts';

export interface ArenaLook {
  /** Background colour of the view. */
  sky: string;
  /** Colours of the far layers: stars (two), mountains, ruins. */
  far: string[];
  /** Colours of platform bodies, light to dark. */
  ground: string[];
  /** Colour of platform top edges. */
  edge: string;
  /** Colours of pillars and walls. */
  wall: string[];
}

export interface BackdropLayer {
  /** 0 < depth < 1: the layer is drawn as if the view's top-left were at (view.x * depth, view.y * depth). */
  depth: number;
  draw(cells: Cells, view: View, t: number): void;
}

const LOOK: ArenaLook = {
  sky: '#06070b',
  far: ['#1c2233', '#2a3148', '#121622', '#0d1019'],
  ground: ['#b8c0d0', '#4a5163'],
  edge: '#b8c0d0',
  wall: ['#9aa3b5', '#4a5163'],
};

/** The look of an arena; an index that is not an arena reads as the first one. */
// shortcut: `arena` is unused until each arena has its own look (the m4-look-arenas slice).
export function arenaLook(_arena: number): ArenaLook {
  return LOOK;
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** A number in [0, 1) from a cell of a layer. */
function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Calls `cell(col, row, gx, gy, bottom)` for every cell of the view; (gx, gy) is the layer's own cell and `bottom` is
 * the layer row that sits at the bottom of the view when the camera is down at the arena floor. */
function layer(depth: number, cell: (cells: Cells, col: number, row: number, gx: number, gy: number, bottom: number, t: number) => void): BackdropLayer {
  return {
    depth,
    draw(cells, view, t) {
      // Whole layer cells: a shift snaps to a cell, so the drawing moves as one piece.
      const ox = Math.round((view.x * depth) / CELL_WU.x);
      const oy = Math.round((view.y * depth) / CELL_WU.y);
      const bottom = Math.round((ARENA.h * depth) / CELL_WU.y + view.rows * (1 - depth));
      for (let row = 0; row < cells.rows; row++) {
        for (let col = 0; col < cells.cols; col++) cell(cells, col, row, ox + col, oy + row, bottom, t);
      }
    },
  };
}

/** Background layers of an arena, far to near; platforms are not a layer (depth 1, drawn by the scene). */
export function backdropLayers(arena: number): BackdropLayer[] {
  const look = arenaLook(arena);
  const [dim, bright, hills, ruins] = look.far;
  const stars = layer(0.15, (c, col, row, gx, gy, _b, t) => {
    const r = hash(gx, gy);
    if (r >= 0.05) return;
    const ch = r < 0.04 ? '.' : r < 0.045 ? '+' : '*';
    // Twinkling changes the character, never the place.
    const tw = (Math.sin(t * 1.3 + gx * 0.7) + 1) / 2;
    c.put(col, row, tw > 0.85 && ch === '.' ? '+' : ch, r < 0.025 ? dim : bright);
  });
  const mountains = layer(0.35, (c, col, row, gx, gy, bottom) => {
    const height = (x: number): number => Math.round(c.rows * (0.3 + 0.08 * Math.sin(x / 7) + 0.05 * Math.sin(x / 2.3)));
    const top = bottom - height(gx);
    if (gy < top) return;
    if (gy === top) {
      const l = height(gx - 1);
      const r = height(gx + 1);
      c.put(col, row, l < height(gx) && r < height(gx) ? '^' : l < r ? '\\' : '/', hills);
    } else if (mod(gx * 7 + gy, 5) === 0) c.put(col, row, '.', hills);
    else if (mod(gx + gy * 3, 11) === 0) c.put(col, row, ':', hills);
  });
  const towers = layer(0.6, (c, col, row, gx, gy, bottom) => {
    // Distant ruined towers over a broken wall.
    const tower = Math.abs(mod(gx * 37, 53) - 26) < 4 ? 18 + mod(gx * 13, 9) : 0;
    const h = Math.max(tower, Math.round(8 + 4 * Math.sin(gx / 9) + 3 * Math.sin(gx / 3.7)));
    const top = bottom - Math.round(((4 + h) * c.rows) / 70);
    if (gy < top) return;
    const ch = gy === top ? '_' : mod(gx + gy, 7) === 0 ? '|' : mod(gx * 3 + gy, 11) === 0 ? '#' : mod(gx + 2 * gy, 3) === 0 ? '.' : '';
    if (ch) c.put(col, row, ch, ruins);
  });
  return [stars, mountains, towers];
}
