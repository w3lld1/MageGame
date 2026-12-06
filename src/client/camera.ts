// The camera: which part of the arena a frame shows and how big a character cell is. Pure, no DOM (PRD m4-look).
import { ARENA } from '../rules/data.ts';

/** World units per character cell: a column is 1.8 wu wide, a row 1.8 * 12 / 7 wu tall. */
export const CELL_WU = { x: 1.8, y: (1.8 * 12) / 7 } as const;
/** Height / width of a character cell on screen (the font's aspect). */
export const CELL_ASPECT = 1.72;
/** The largest cell the camera zooms in to, CSS px of cell width. */
export const CELL_PX_MAX = 24;
/** The box around a mage's feet (x, y) that the camera keeps in frame, wu: x ± w / 2, from y - h to y. */
export const MAGE_BOX = { w: 18, h: 36 } as const;
/** Room the camera leaves around the mages' boxes on each side, wu. */
const MARGIN = { x: 24, y: 16 } as const;
/** Time constant of the camera's easing towards its target, s. */
const EASE_S = 0.15;

/** CSS px of the drawing area. */
export interface Screen { w: number; h: number }

/** The part of the world a frame shows: its top-left world point, its size in cells and the CSS px of one cell. */
export interface View { x: number; y: number; cols: number; rows: number; cellW: number; cellH: number }

interface Box { x0: number; x1: number; y0: number; y1: number }
/** The centre of a view, wu, and its cell width, px: what the camera eases. */
export interface Aim { cx: number; cy: number; cellW: number }

/** A camera's state. Callers read `view` only; `aim` is the camera's own eased state. */
export interface Camera {
  view: View | null;
  aim?: Aim;
}

/** A camera that has not framed anything yet: its first `follow` snaps. */
export function newCamera(): Camera {
  return { view: null };
}

const clip = (b: Box): Box | null => {
  const c = { x0: Math.max(0, b.x0), x1: Math.min(ARENA.w, b.x1), y0: Math.max(0, b.y0), y1: Math.min(ARENA.h, b.y1) };
  return c.x0 < c.x1 && c.y0 < c.y1 ? c : null;
};

/** Union of the mages' boxes cut by the arena; the whole arena when no box is in it. */
function mageUnion(mages: readonly { x: number; y: number }[]): Box {
  let u: Box | null = null;
  for (const m of mages) {
    const b = clip({ x0: m.x - MAGE_BOX.w / 2, x1: m.x + MAGE_BOX.w / 2, y0: m.y - MAGE_BOX.h, y1: m.y });
    if (b) u = u ? { x0: Math.min(u.x0, b.x0), x1: Math.max(u.x1, b.x1), y0: Math.min(u.y0, b.y0), y1: Math.max(u.y1, b.y1) } : b;
  }
  return u ?? { x0: 0, x1: ARENA.w, y0: 0, y1: ARENA.h };
}

/** The largest cell at which a box of w x h wu fits on the screen. */
const fitCell = (w: number, h: number, screen: Screen): number =>
  Math.min(screen.w / (w / CELL_WU.x), screen.h / (h / CELL_WU.y) / CELL_ASPECT);

function target(u: Box, screen: Screen): Aim {
  const b = clip({ x0: u.x0 - MARGIN.x, x1: u.x1 + MARGIN.x, y0: u.y0 - MARGIN.y, y1: u.y1 + MARGIN.y }) ?? u;
  return { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, cellW: Math.min(CELL_PX_MAX, fitCell(b.x1 - b.x0, b.y1 - b.y0, screen)) };
}

/** World size of the screen at a cell width, wu. */
const span = (cellW: number, screen: Screen): { w: number; h: number } =>
  ({ w: (screen.w / cellW) * CELL_WU.x, h: (screen.h / (cellW * CELL_ASPECT)) * CELL_WU.y });

/** The view around a centre, kept inside the arena: a too wide view centres it, a too tall one puts the extra on top. */
function place(a: Aim, screen: Screen): View {
  const { w, h } = span(a.cellW, screen);
  const x = w >= ARENA.w ? (ARENA.w - w) / 2 : Math.min(Math.max(a.cx - w / 2, 0), ARENA.w - w);
  const y = h >= ARENA.h ? ARENA.h - h : Math.min(Math.max(a.cy - h / 2, 0), ARENA.h - h);
  const cellH = a.cellW * CELL_ASPECT;
  return { x, y, cols: Math.ceil(screen.w / a.cellW), rows: Math.ceil(screen.h / cellH), cellW: a.cellW, cellH };
}

/** How far a view [v0, v0 + len] must move to hold [b0, b1], which is no longer than it. */
const nudge = (v0: number, len: number, b0: number, b1: number): number =>
  b0 < v0 ? b0 - v0 : b1 > v0 + len ? b1 - v0 - len : 0;

/** The aim of the view actually placed: at an arena edge the eased centre must not run on past what is shown. */
function placed(a: Aim, screen: Screen): Aim {
  const v = place(a, screen);
  const { w, h } = span(a.cellW, screen);
  return { cx: v.x + w / 2, cy: v.y + h / 2, cellW: a.cellW };
}

/** One frame of the camera: moves towards framing both mages and returns the view. The first call snaps. A screen
 * with no area (a hidden window) changes nothing and gives the last view, or an empty one. */
export function follow(cam: Camera, mages: readonly { x: number; y: number }[], screen: Screen, dt: number): View {
  if (!(screen.w >= 1 && screen.h >= 1)) {
    return cam.view ?? { x: 0, y: 0, cols: 0, rows: 0, cellW: CELL_PX_MAX, cellH: CELL_PX_MAX * CELL_ASPECT };
  }
  const u = mageUnion(mages);
  const t = placed(target(u, screen), screen);
  let a = t;
  if (cam.aim) {
    const k = 1 - Math.exp(-(Number.isFinite(dt) ? Math.max(0, dt) : 0) / EASE_S);
    const p = cam.aim;
    const near = Math.abs(t.cx - p.cx) < 0.05 && Math.abs(t.cy - p.cy) < 0.05 && Math.abs(t.cellW - p.cellW) < 0.05;
    if (!near) a = { cx: p.cx + (t.cx - p.cx) * k, cy: p.cy + (t.cy - p.cy) * k, cellW: p.cellW + (t.cellW - p.cellW) * k };
  }
  // Both mages in frame in this very frame: zoom out until their boxes fit, then shift by what is still outside.
  a = { ...a, cellW: Math.min(a.cellW, fitCell(u.x1 - u.x0, u.y1 - u.y0, screen)) };
  let v = place(a, screen);
  const { w, h } = span(a.cellW, screen);
  const dx = w >= ARENA.w ? 0 : nudge(v.x, w, u.x0, u.x1);
  const dy = h >= ARENA.h ? 0 : nudge(v.y, h, u.y0, u.y1);
  if (dx || dy) {
    a = { ...a, cx: v.x + w / 2 + dx, cy: v.y + h / 2 + dy };
    v = place(a, screen);
  }
  cam.aim = placed(a, screen);
  cam.view = v;
  return v;
}

/** World point to cell coordinates (floats; the scene floors them). */
export function toCell(v: View, x: number, y: number): { col: number; row: number } {
  return { col: (x - v.x) / CELL_WU.x, row: (y - v.y) / CELL_WU.y };
}

/** CSS px from the top-left of the drawing area to a world point (mouse aim). */
export function toWorld(v: View, px: number, py: number): { x: number; y: number } {
  return { x: v.x + (px / v.cellW) * CELL_WU.x, y: v.y + (py / v.cellH) * CELL_WU.y };
}
