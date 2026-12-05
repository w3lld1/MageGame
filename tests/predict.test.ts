import { describe, expect, it } from 'vitest';
import { predict } from '../src/client/net.ts';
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
    const left = Array.from({ length: 20 }, () => ({ input: { ...still(), mx: -1 } }));
    const p = predict(auth, left);
    expect(p.mages[1].x).toBeLessThan(x0 - 3);
    expect(auth.mages[1].x).toBe(x0);
    expect(p.tick).toBe(auth.tick + 20);
  });
  it('matches the host exactly when the host saw the same inputs', () => {
    const auth = fight();
    const host = structuredClone(auth);
    const inputs = Array.from({ length: 30 }, (_, i) => ({ input: { ...still(), mx: i < 15 ? 1 : -1, jump: i === 3 } }));
    for (const u of inputs) step(host, [still(), u.input]);
    const p = predict(auth, inputs);
    expect(p.mages[1].x).toBeCloseTo(host.mages[1].x, 9);
    expect(p.mages[1].y).toBeCloseTo(host.mages[1].y, 9);
  });
  it('with nothing unconfirmed it is a copy of the snapshot', () => {
    const auth = fight();
    const p = predict(auth, []);
    expect(p).toEqual(auth);
    expect(p).not.toBe(auth);
  });
});
