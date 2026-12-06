import { describe, expect, it, vi } from 'vitest';
import { MAX_UNACKED, fade, localInput, newPrediction, ownMage, snapshot } from '../src/client/prediction.ts';
import { DT, ROUND } from '../src/rules/data.ts';
import { NO_INPUT, createGame, step, type Input, type State } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';

const still = (): Input => ({ ...NO_INPUT, cast: [false, false, false, false] });
const fight = (): State => {
  const s = createGame([PRESETS[0], PRESETS[1]]);
  for (let i = 0; i < Math.ceil(ROUND.introTime / DT) + 1; i++) step(s, [still(), still()]);
  return s;
};

describe('guest prediction state', () => {
  it('local inputs move the predicted mage at once and are numbered', () => {
    const p = newPrediction();
    const auth = fight();
    snapshot(p, auth, 0, undefined);
    const x0 = p.state!.mages[1].x;
    expect(localInput(p, { ...still(), mx: -1 }, still())).toBe(1);
    for (let i = 0; i < 9; i++) localInput(p, { ...still(), mx: -1 }, still());
    expect(p.state!.mages[1].x).toBeLessThan(x0);
    expect(p.unacked).toHaveLength(10);
  });
  it('in seat 0 local inputs move mage 0 and ownMage draws mage 0', () => {
    const p = newPrediction(0);
    const auth = fight();
    snapshot(p, auth, 0, undefined);
    const x0 = auth.mages[0].x;
    for (let i = 0; i < 10; i++) localInput(p, { ...still(), mx: -1 }, still());
    expect(p.state!.mages[0].x).toBeLessThan(x0);
    expect(p.state!.mages[1].x).toBe(auth.mages[1].x);
    const own = ownMage(p, { ...auth.mages[0], hp: 9 }, 1)!;
    expect(own.hp).toBe(9);
    expect(own.x).toBeCloseTo(p.state!.mages[0].x, 9);
  });
  it('in seat 0 a correction fades from where mage 0 is drawn and a step slides', () => {
    const p = newPrediction(0);
    const auth = fight();
    const m = auth.mages[0];
    snapshot(p, auth, 0, { x: m.x + 2, y: m.y });
    expect(p.offset.x).toBeCloseTo(2, 9);
    expect(p.offset.y).toBeCloseTo(0, 9);
    snapshot(p, auth, 0, undefined);
    for (let i = 0; i < 5; i++) localInput(p, { ...still(), mx: -1 }, still());
    const before = p.state!.mages[0].x;
    localInput(p, { ...still(), mx: -1 }, still());
    const after = p.state!.mages[0].x;
    expect(after).toBeLessThan(before);
    expect(ownMage(p, m, 0)!.x).toBeCloseTo(before, 9);
    const mid = ownMage(p, m, 0.5)!.x;
    expect(mid).toBeLessThan(before);
    expect(mid).toBeGreaterThan(after);
  });
  it('a snapshot keeps the mage where it is drawn and lets the difference fade; a respawn-size jump does not fade', () => {
    const p = newPrediction();
    const auth = fight();
    const m = auth.mages[1];
    snapshot(p, auth, 0, { x: m.x + 4, y: m.y });
    expect(ownMage(p, m, 1)!.x).toBeCloseTo(m.x + 4, 9);
    fade(p, 1);
    expect(Math.abs(ownMage(p, m, 1)!.x - m.x)).toBeLessThan(0.01);
    snapshot(p, auth, 0, { x: m.x + 80, y: m.y });
    expect(ownMage(p, m, 1)!.x).toBe(m.x);
  });
  it('health, mana and statuses come from the host, not the prediction', () => {
    const p = newPrediction();
    const auth = fight();
    snapshot(p, auth, 0, undefined);
    p.state!.mages[1].hp = 1;
    const host = { ...auth.mages[1], hp: 77, mana: 5, burnT: 1 };
    const own = ownMage(p, host, 1)!;
    expect([own.hp, own.mana, own.burnT]).toEqual([77, 5, 1]);
  });
  it('too many unconfirmed inputs switch to the host view until the next snapshot', () => {
    const p = newPrediction();
    snapshot(p, fight(), 0, undefined);
    for (let i = 0; i <= MAX_UNACKED; i++) localInput(p, still(), still());
    expect(p.state).toBeNull();
    expect(p.unacked).toHaveLength(0);
  });
  it('a snapshot the rules cannot step falls back to the host view and warns once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = newPrediction();
    const broken = { ...fight(), mages: [null, null] } as unknown as State;
    localInput(p, still(), still());
    snapshot(p, broken, 0, undefined);
    snapshot(p, broken, 0, undefined);
    expect(p.state).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    // Nothing unconfirmed: the copy is stepped on the next local input, which must not throw either.
    const q = newPrediction();
    snapshot(q, broken, 0, undefined);
    expect(() => localInput(q, still(), still())).not.toThrow();
    expect(q.state).toBeNull();
    warn.mockRestore();
  });
});
