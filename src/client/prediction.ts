// An online player's prediction of its own mage, in either seat (GDD Network): the player runs the same rules on the
// authority's last snapshot plus the inputs it has not stepped yet, so the mage answers the keys at once. Hits, health
// and mana stay the authority's. Pure: no DOM, no network; main.ts feeds it inputs and snapshots.
import { NO_INPUT, step, type Input, type Mage, type State } from '../rules/sim.ts';
import type { Queued } from '../rules/clean.ts';
import type { Seat } from '../server/room.ts';

/** Over this many unconfirmed inputs (one second) the player stops predicting and draws the authority's view; the inputs
 * still in flight are forgotten, and prediction starts again from the next snapshot. */
export const MAX_UNACKED = 60;
/** How fast a correction from a snapshot fades on screen, per second. */
const CORRECTION_FADE = 12;
/** A correction larger than this (respawn, new round) is drawn at once instead of fading, in wu. */
const MAX_CORRECTION = 30;
/** A move larger than this between two local steps is drawn at once instead of sliding, in wu. */
const MAX_STEP_SLIDE = 10;

export interface Prediction {
  /** The own seat: whose mage the local inputs move. */
  seat: Seat;
  /** The number of the last input sent, and the inputs the authority has not stepped yet. */
  seq: number;
  unacked: Queued[];
  /** The predicted state, or null while drawing the authority's view. */
  state: State | null;
  /** The own mage's spot before the last local step, and the on-screen correction that fades out. */
  ownPrev: { x: number; y: number } | null;
  offset: { x: number; y: number };
  warned: boolean;
}

export const newPrediction = (seat: Seat = 1): Prediction => ({ seat, seq: 0, unacked: [], state: null, ownPrev: null, offset: { x: 0, y: 0 }, warned: false });

/** The inputs the authority has not stepped yet, after a snapshot that acknowledges `ack`. */
export function unconfirmed(unacked: Queued[], ack: number): Queued[] {
  return unacked.filter((u) => u.seq > ack);
}

/** Puts the own input into the pair the rules step, in the own seat's place. */
const pair = (seat: Seat, own: Input, other: Input): [Input, Input] => (seat === 0 ? [own, other] : [other, own]);

/** The authority's snapshot plus the own inputs it has not applied yet, run through the same rules (the opponent is
 * assumed idle). Only the own mage is drawn from it, so it answers the keys at once instead of a round trip later.
 * The snapshot is not changed. */
export function predict(auth: State, unacked: Queued[], seat: Seat): State {
  const p = structuredClone(auth);
  const idle: Input = { ...NO_INPUT, cast: [false, false, false, false] };
  for (const u of unacked) step(p, pair(seat, u.input, idle));
  return p;
}

/** Drops prediction when the rules cannot step the state (a broken snapshot): the authority's view is drawn instead. */
function guard(p: Prediction, run: () => void): void {
  try {
    run();
  } catch (e) {
    if (!p.warned) console.warn('Glyph: cannot predict from the snapshot', e);
    p.warned = true;
    p.state = null;
  }
}

/** A local input: numbers it, keeps it until acknowledged and steps the prediction. Returns the input's number. */
export function localInput(p: Prediction, input: Input, opponentIdle: Input): number {
  const seq = ++p.seq;
  p.unacked.push({ seq, input });
  if (p.unacked.length > MAX_UNACKED) { p.unacked = []; p.state = null; }
  const own = p.state?.mages[p.seat];
  p.ownPrev = own ? { x: own.x, y: own.y } : null;
  guard(p, () => { if (p.state) step(p.state, pair(p.seat, input, opponentIdle)); });
  return seq;
}

/** An authority snapshot: rebuilds the prediction from it. `drawn` is where the own mage is on screen now; the mage stays
 * there and the difference fades, so a correction is never a jump. */
export function snapshot(p: Prediction, auth: State, ack: number, drawn: { x: number; y: number } | undefined): void {
  p.unacked = unconfirmed(p.unacked, ack);
  guard(p, () => { p.state = predict(auth, p.unacked, p.seat); });
  const now = p.state?.mages[p.seat];
  const dx = drawn && now ? drawn.x - now.x : 0;
  const dy = drawn && now ? drawn.y - now.y : 0;
  p.offset = Math.abs(dx) < MAX_CORRECTION && Math.abs(dy) < MAX_CORRECTION ? { x: dx, y: dy } : { x: 0, y: 0 };
  p.ownPrev = null;
}

/** Lets the correction fade over `dt` seconds. */
export function fade(p: Prediction, dt: number): void {
  const k = Math.exp(-CORRECTION_FADE * dt);
  p.offset = { x: p.offset.x * k, y: p.offset.y * k };
}

/** The own mage as drawn at `t` (0..1) of the current local step: movement from the prediction, health, mana and
 * statuses from the authority's mage `auth`. Undefined while there is no prediction. */
export function ownMage(p: Prediction, auth: Mage | undefined, t: number): Mage | undefined {
  const pm = p.state?.mages[p.seat];
  if (!pm || !auth) return undefined;
  const prev = p.ownPrev;
  const from = prev && Math.abs(prev.x - pm.x) < MAX_STEP_SLIDE && Math.abs(prev.y - pm.y) < MAX_STEP_SLIDE ? prev : pm;
  const k = Math.min(1, Math.max(0, t));
  const x = from.x + (pm.x - from.x) * k + p.offset.x;
  const y = from.y + (pm.y - from.y) * k + p.offset.y;
  return { ...pm, x, y, hp: auth.hp, mana: auth.mana, cooldowns: auth.cooldowns, hurtT: auth.hurtT, burnT: auth.burnT, slowT: auth.slowT, shockT: auth.shockT };
}
