import { describe, expect, it } from 'vitest';
import { MAX_QUEUE, cleanSeq, takeInput, type Queued } from '../src/rules/clean.ts';
import { predict, unconfirmed } from '../src/client/prediction.ts';
import { DT, ROUND } from '../src/rules/data.ts';
import { NO_INPUT, createGame, step, type Input } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';

const still = (): Input => ({ ...NO_INPUT, cast: [false, false, false, false] });

describe('guest prediction', () => {
  const fight = () => {
    const s = createGame([PRESETS[0], PRESETS[1]]);
    for (let i = 0; i < Math.ceil(ROUND.introTime / DT) + 1; i++) step(s, [still(), still()]);
    // JSON round trip, like a snapshot that came over the wire.
    return JSON.parse(JSON.stringify(s)) as typeof s;
  };
  it('moves the own mage by the inputs the host has not applied yet, without touching the snapshot', () => {
    const auth = fight();
    const x0 = auth.mages[1].x;
    const left = Array.from({ length: 20 }, (_, i) => ({ seq: i + 1, input: { ...still(), mx: -1 } }));
    const p = predict(auth, left, 1);
    expect(p.mages[1].x).toBeLessThan(x0 - 3);
    expect(auth.mages[1].x).toBe(x0);
    expect(p.tick).toBe(auth.tick + 20);
  });
  it('matches the host exactly when the host saw the same inputs', () => {
    const auth = fight();
    const host = structuredClone(auth);
    const inputs = Array.from({ length: 30 }, (_, i) => ({ seq: i + 1, input: { ...still(), mx: i < 15 ? 1 : -1, jump: i === 3 } }));
    for (const u of inputs) step(host, [still(), u.input]);
    const p = predict(auth, inputs, 1);
    expect(p.mages[1].x).toBeCloseTo(host.mages[1].x, 9);
    expect(p.mages[1].y).toBeCloseTo(host.mages[1].y, 9);
  });
  it('in seat 0 the inputs move mage 0 and the opponent in seat 1 stands', () => {
    const auth = fight();
    const left = Array.from({ length: 20 }, (_, i) => ({ seq: i + 1, input: { ...still(), mx: -1 } }));
    const host = structuredClone(auth);
    for (const u of left) step(host, [u.input, still()]);
    const p = predict(auth, left, 0);
    expect(p.mages[0].x).toBeLessThan(auth.mages[0].x - 3);
    expect(p).toEqual(host);
  });
  it('with nothing unconfirmed it is a copy of the snapshot', () => {
    const auth = fight();
    const p = predict(auth, [], 1);
    expect(p).toEqual(auth);
    expect(p).not.toBe(auth);
  });
});

describe('host input queue and acks', () => {
  const q = (seq: number, over: Partial<Input> = {}): Queued => ({ seq, input: { ...still(), ...over } });
  it('steps one guest input per rules step and acknowledges exactly that one', () => {
    const first = q(1, { mx: 1 });
    const queue = [first, q(2, { mx: -1 })];
    expect(takeInput(queue, still())).toEqual({ input: first.input, seq: 1 });
    expect(takeInput(queue, still()).seq).toBe(2);
    expect(queue).toHaveLength(0);
  });
  it('holds the last input without acknowledging anything when none waits', () => {
    const last = { ...still(), mx: 1, jump: true };
    expect(takeInput([], last)).toEqual({ input: last, seq: null });
  });
  it('merges the oldest inputs of a burst but keeps their presses', () => {
    const queue = [q(1, { dash: true }), ...Array.from({ length: MAX_QUEUE }, (_, i) => q(i + 2))];
    const first = takeInput(queue, still());
    expect(first.seq).toBe(2);
    expect(first.input.dash).toBe(true);
    expect(queue).toHaveLength(MAX_QUEUE - 1);
  });
  it('the guest keeps only inputs after the ack', () => {
    expect(unconfirmed([q(3), q(4), q(5)], 4).map((u) => u.seq)).toEqual([5]);
    expect(unconfirmed([q(3), q(4)], 0).map((u) => u.seq)).toEqual([3, 4]);
  });
  it('input numbers from the other side are positive safe integers or 0', () => {
    for (const bad of [NaN, Infinity, -3, 0, 1.5, '7', null, undefined, Number.MAX_SAFE_INTEGER + 2]) expect(cleanSeq(bad)).toBe(0);
    expect(cleanSeq(42)).toBe(42);
  });
  it('host queue plus guest replay agree even when inputs arrive in bursts', () => {
    // The guest sends 30 inputs; the host gets them in uneven bursts but steps one per tick, acking as it goes.
    const auth0 = (() => {
      const s = createGame([PRESETS[0], PRESETS[1]]);
      for (let i = 0; i < Math.ceil(ROUND.introTime / DT) + 1; i++) step(s, [still(), still()]);
      return s;
    })();
    const sent = Array.from({ length: 30 }, (_, i) => q(i + 1, { mx: i < 20 ? 1 : 0, jump: i === 5 || i === 6 }));
    const host = structuredClone(auth0);
    const queue: Queued[] = [];
    let last = still();
    let ack = 0;
    const bursts = [3, 0, 1, 2, 0, 0, 3, 1, 1, 2];
    let k = 0;
    for (const n of bursts) {
      queue.push(...sent.slice(k, k + n));
      k += n;
      const t = takeInput(queue, last);
      last = t.input;
      if (t.seq !== null) ack = t.seq;
      step(host, [still(), t.input]);
    }
    // The guest has sent the first k inputs; it predicts from the host state and what was not acked.
    const p = predict(host, unconfirmed(sent.slice(0, k), ack), 1);
    const guest = structuredClone(auth0);
    for (const u of sent.slice(0, k)) step(guest, [still(), u.input]);
    // Held-input repeats while the queue was empty put the host ahead by those steps; they hold the last input.
    expect(Math.abs(p.mages[1].x - guest.mages[1].x)).toBeLessThan(6);
  });
});
