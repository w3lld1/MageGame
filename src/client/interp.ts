// Smooth drawing between rules states: the rules step at 60 Hz (online clients get 30 snapshots a second), the screen
// refreshes at 60 to 240 Hz. Drawing a blend of the last two states removes the stutter at the cost of one step of delay.
import type { State } from '../rules/sim.ts';

/** A jump longer than this (respawn, new round) is drawn at once instead of sliding across the arena. A dash (16 wu)
 * covers less than this in one snapshot, so it still slides. Client-only drawing number, not balance. */
const TELEPORT = 30;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const near = (ax: number, ay: number, bx: number, by: number): boolean => Math.abs(ax - bx) < TELEPORT && Math.abs(ay - by) < TELEPORT;

/** Positions of mages and projectiles from `prev` to `cur` at `t` (0..1); everything else comes from `cur`. */
export function blend(prev: State | null, cur: State, t: number): State {
  if (!prev || prev === cur || t >= 1) return cur;
  const k = Math.max(0, t);
  const old = new Map(prev.projectiles.map((p) => [p.id, p]));
  return {
    ...cur,
    mages: cur.mages.map((m, i) => {
      const o = prev.mages[i];
      return o && near(o.x, o.y, m.x, m.y) ? { ...m, x: lerp(o.x, m.x, k), y: lerp(o.y, m.y, k) } : m;
    }),
    projectiles: cur.projectiles.map((p) => {
      const o = old.get(p.id);
      return o && near(o.x, o.y, p.x, p.y) ? { ...p, x: lerp(o.x, p.x, k), y: lerp(o.y, p.y, k) } : p;
    }),
  };
}

/** The part of a state that `blend` reads, copied so the next rules step does not change it. */
export function positions(s: State): State {
  return { ...s, mages: s.mages.map((m) => ({ ...m })), projectiles: s.projectiles.map((p) => ({ ...p })) };
}
