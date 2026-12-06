// Checks of untrusted data from the other side (a room client on the server, the server on the client) and the input queue.
// Shared by the client and the room server, so it is pure like the rest of src/rules/.
import { ARENA } from './data.ts';
import type { Input } from './sim.ts';
import { validateBuild, type Build } from './spell.ts';

const num = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);

/** The input number from an untrusted message: a positive safe integer, or 0 for anything else. */
export function cleanSeq(raw: unknown): number {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
}

/** The other side is not trusted: an input is rebuilt field by field, out-of-range numbers are clamped. */
export function cleanInput(raw: unknown): Input {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const cast = Array.isArray(r.cast) ? r.cast : [];
  return {
    mx: num(r.mx, -1, 1),
    jump: r.jump === true,
    dash: r.dash === true,
    aimX: num(r.aimX, -ARENA.w, 2 * ARENA.w),
    aimY: num(r.aimY, -ARENA.h, 2 * ARENA.h),
    cast: [cast[0] === true, cast[1] === true, cast[2] === true, cast[3] === true],
  };
}

/** A build from the other side, or null when it breaks the rules (over budget, unknown parts). */
export function cleanBuild(raw: unknown): Build | null {
  if (validateBuild(raw).length) return null;
  const b = raw as Build;
  return { name: b.name.slice(0, 24), movement: b.movement, spells: b.spells.map((s) => ({ form: s.form, element: s.element, mods: [...s.mods] })) };
}

export interface Queued {
  seq: number;
  input: Input;
}

/** Server: past this many waiting client inputs the oldest are merged. Late inputs are queued, not dropped, so without
 * a small cap every network hiccup would add a step of delay for good. */
export const MAX_QUEUE = 2;

const orPresses = (a: Input, b: Input): Input => ({
  ...b, jump: a.jump || b.jump, dash: a.dash || b.dash, cast: [a.cast[0] || b.cast[0], a.cast[1] || b.cast[1], a.cast[2] || b.cast[2], a.cast[3] || b.cast[3]],
});

/** Merges the oldest waiting inputs into the next until at most MAX_QUEUE wait; presses are kept. Changes `queue`. */
export function trimQueue(queue: Queued[]): void {
  while (queue.length > MAX_QUEUE) {
    const old = queue.shift() as Queued;
    queue[0] = { seq: queue[0].seq, input: orPresses(old.input, queue[0].input) };
  }
}

/** Server: a client input for one rules step, one queued input per step so the server steps what the client predicted.
 * `seq` is what the snapshot acknowledges; null when the queue was empty and the last input is held again (presses
 * only fire on a change, so holding repeats nothing). Changes `queue`. */
export function takeInput(queue: Queued[], last: Input): { input: Input; seq: number | null } {
  trimQueue(queue);
  const next = queue.shift();
  return next ? { input: next.input, seq: next.seq } : { input: last, seq: null };
}

/**
 * A 6-letter room code from random bytes (crypto on the caller's side: the rules take no randomness of their own).
 * No 0/o, 1/l/i. Bytes from 248 up are skipped, so all 31 letters are equally likely.
 */
export function roomCode(randomByte: () => number): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  while (s.length < 6) {
    const b = randomByte();
    if (b < 248) s += abc[b % abc.length];
  }
  return s;
}
