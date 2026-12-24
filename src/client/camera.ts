// The camera: which part of the arena a frame shows, and the projection that puts the battle plane (z = 0) on the screen.
// Pure, no DOM. Rules space has y down; the 3D scene uses Y up = ARENA.h - y and z towards the viewer.
import type { Matrix4 } from 'three';
import { ARENA } from '../rules/data.ts';

/** The closest zoom, CSS px per world unit. */
export const SCALE_MAX = 13;
/** The box around a mage's feet (x, y) that the camera keeps in frame, wu: x ± w / 2, from y - h to y. */
export const MAGE_BOX = { w: 18, h: 36 } as const;
/** The hat of a mage that hovers at the ceiling sticks out above the arena by this much, wu; there is sky to show. */
const SKY = 10;
/** Room the camera leaves around the mages' boxes on each side, wu. */
const MARGIN = { x: 24, y: 16 } as const;
/** Time constants of the camera's easing towards its target, s. Zooming in waits longest: a jump or a dash that comes
 * right back must not pump the picture. */
const EASE_S = { pan: 0.25, zoomOut: 0.25, zoomIn: 1 } as const;

/** CSS px of the drawing area. The top `top` px lie under the HUD: the camera shows only sky there. */
export interface Screen { w: number; h: number; top?: number }

/** The part of the battle plane a frame shows: its top-left world point, its size in wu and the CSS px of one wu. */
export interface View { x: number; y: number; w: number; h: number; scale: number }

interface Box { x0: number; x1: number; y0: number; y1: number }
/** The centre of a view, wu, and its scale: what the camera eases. */
export interface Aim { cx: number; cy: number; scale: number }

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
  const c = { x0: Math.max(0, b.x0), x1: Math.min(ARENA.w, b.x1), y0: Math.max(-SKY, b.y0), y1: Math.min(ARENA.h, b.y1) };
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

/** The largest scale at which a box of w x h wu fits on the screen. */
const fitScale = (w: number, h: number, screen: Screen): number => Math.min(screen.w / w, screen.h / h);

function target(u: Box, screen: Screen): Aim {
  const b = clip({ x0: u.x0 - MARGIN.x, x1: u.x1 + MARGIN.x, y0: u.y0 - MARGIN.y, y1: u.y1 + MARGIN.y }) ?? u;
  return { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, scale: Math.min(SCALE_MAX, fitScale(b.x1 - b.x0, b.y1 - b.y0, screen)) };
}

/** The view around a centre, kept inside the arena: a too wide view centres it, a too tall one puts the extra on top. */
function place(a: Aim, screen: Screen): View {
  const w = screen.w / a.scale;
  const h = screen.h / a.scale;
  const x = w >= ARENA.w ? (ARENA.w - w) / 2 : Math.min(Math.max(a.cx - w / 2, 0), ARENA.w - w);
  const y = h >= ARENA.h + SKY ? ARENA.h - h : Math.min(Math.max(a.cy - h / 2, -SKY), ARENA.h - h);
  return { x, y, w, h, scale: a.scale };
}

/** How far a view [v0, v0 + len] must move to hold [b0, b1], which is no longer than it. */
const nudge = (v0: number, len: number, b0: number, b1: number): number =>
  b0 < v0 ? b0 - v0 : b1 > v0 + len ? b1 - v0 - len : 0;

/** The aim of the view actually placed: at an arena edge the eased centre must not run on past what is shown. */
function placed(a: Aim, screen: Screen): Aim {
  const v = place(a, screen);
  return { cx: v.x + v.w / 2, cy: v.y + v.h / 2, scale: a.scale };
}

/** One frame of the camera: moves towards framing both mages and returns the view. The first call snaps. A screen
 * with no area (a hidden window) changes nothing and gives the last view, or an empty one. */
export function follow(cam: Camera, mages: readonly { x: number; y: number }[], full: Screen, dt: number): View {
  if (!(full.w >= 1 && full.h >= 1)) {
    return cam.view ?? { x: 0, y: 0, w: 0, h: 0, scale: SCALE_MAX };
  }
  // The mages are framed in the part below the HUD; at most half of a tiny window goes to the HUD.
  const top = Math.min(full.top ?? 0, full.h / 2);
  const screen = { w: full.w, h: full.h - top };
  const u = mageUnion(mages);
  const t = placed(target(u, screen), screen);
  let a = t;
  if (cam.aim) {
    const p = cam.aim;
    const ease = (s: number): number => 1 - Math.exp(-(Number.isFinite(dt) ? Math.max(0, dt) : 0) / s);
    const k = ease(EASE_S.pan);
    const kz = ease(t.scale < p.scale ? EASE_S.zoomOut : EASE_S.zoomIn);
    const near = Math.abs(t.cx - p.cx) < 0.05 && Math.abs(t.cy - p.cy) < 0.05 && Math.abs(t.scale - p.scale) < 0.05;
    if (!near) a = { cx: p.cx + (t.cx - p.cx) * k, cy: p.cy + (t.cy - p.cy) * k, scale: p.scale + (t.scale - p.scale) * kz };
  }
  // Both mages in frame in this very frame: zoom out until their boxes fit, then shift by what is still outside.
  a = { ...a, scale: Math.min(a.scale, fitScale(u.x1 - u.x0, u.y1 - u.y0, screen)) };
  let v = place(a, screen);
  const { w, h } = v;
  const dx = w >= ARENA.w ? 0 : nudge(v.x, w, u.x0, u.x1);
  const dy = h >= ARENA.h + SKY ? 0 : nudge(v.y, h, u.y0, u.y1);
  if (dx || dy) {
    a = { ...a, cx: v.x + w / 2 + dx, cy: v.y + h / 2 + dy };
    v = place(a, screen);
  }
  cam.aim = placed(a, screen);
  cam.view = { ...v, y: v.y - top / v.scale, h: full.h / v.scale };
  return cam.view;
}

/** World point to CSS px from the top-left of the drawing area. */
export function toScreen(v: View, x: number, y: number): { x: number; y: number } {
  return { x: (x - v.x) * v.scale, y: (y - v.y) * v.scale };
}

/** CSS px from the top-left of the drawing area to a world point (mouse aim). */
export function toWorld(v: View, px: number, py: number): { x: number; y: number } {
  return { x: v.x + px / v.scale, y: v.y + py / v.scale };
}

/** Distance of the eye from the battle plane, in view heights: a longer lens flattens the depth. */
const EYE_DIST = 1.55;
/** How far the eye sits above the middle of the view, in view heights: shows the tops of the lower platforms. */
const EYE_LIFT = 0.16;

/** The eye of a view in scene space (Y up). It stays above the lava surface. */
export function eyeOf(v: View, lavaY: number): { x: number; y: number; z: number } {
  const mid = ARENA.h - (v.y + v.h / 2);
  return { x: v.x + v.w / 2, y: Math.max(mid + v.h * EYE_LIFT, ARENA.h - lavaY + 7), z: Math.max(1, v.h * EYE_DIST) };
}

const NEAR = 4;
const FAR = 2600;

/** A shifted-lens perspective: the eye looks straight along -z and the battle plane fills the screen exactly, so
 * `toWorld` stays linear while everything nearer or farther moves with real perspective. */
export function projection(out: Matrix4, v: View, eye: { x: number; y: number; z: number }): Matrix4 {
  const k = NEAR / eye.z;
  const top = ARENA.h - v.y;
  return out.makePerspective((v.x - eye.x) * k, (v.x + v.w - eye.x) * k, (top - eye.y) * k, (top - v.h - eye.y) * k, NEAR, FAR);
}
