import { afterEach, describe, expect, it, vi } from 'vitest';
import { HEAVY_HIT, HIT_STOP, Sound, hitStopFor } from '../src/client/audio.ts';
import type { GameEvent } from '../src/rules/sim.ts';

const hit = (damage: number, element: 'fire' | 'lava' = 'fire'): GameEvent => ({ type: 'hit', mage: 0, damage, element, x: 0, y: 0 });

/** A minimal Web Audio stand-in: counts the sources started and keeps the master gain. */
class FakeContext {
  currentTime = 0;
  sampleRate = 100;
  state = 'running';
  destination = {};
  started = 0;
  gains: { gain: { value: number; setValueAtTime: (v: number) => void } }[] = [];
  private node() {
    const n = {
      connect: (x: unknown) => x,
      start: () => { this.started++; },
      stop: () => {},
      type: '',
      buffer: null,
      frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      gain: { value: 1, setValueAtTime(v: number) { this.value = v; }, exponentialRampToValueAtTime: () => {} },
    };
    return n;
  }
  createGain() { const g = this.node(); this.gains.push(g); return g; }
  createOscillator() { return this.node(); }
  createBufferSource() { return this.node(); }
  createBiquadFilter() { return this.node(); }
  createBuffer(_c: number, len: number) { const d = new Float32Array(len); return { getChannelData: () => d }; }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
}

function unlocked(): { s: Sound; ctx: FakeContext } {
  let ctx: FakeContext | null = null;
  vi.stubGlobal('AudioContext', class { constructor() { ctx = new FakeContext(); return ctx; } });
  const s = new Sound();
  s.unlock();
  return { s, ctx: ctx as unknown as FakeContext };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('sound', () => {
  it('mute switches on and off, and playing before the first click (no audio context yet) does nothing', () => {
    const s = new Sound();
    expect(s.toggleMute()).toBe(true);
    expect(s.muted).toBe(true);
    expect(s.toggleMute()).toBe(false);
    expect(() => s.play([hit(20), { type: 'match', winner: null }])).not.toThrow();
  });

  it('a mute saved before the first click starts the master gain at zero, and unmuting raises it', () => {
    let ctx: FakeContext | null = null;
    vi.stubGlobal('AudioContext', class { constructor() { ctx = new FakeContext(); return ctx; } });
    const s = new Sound();
    s.toggleMute();
    s.unlock();
    const master = (ctx as unknown as FakeContext).gains[0];
    expect(master.gain.value).toBe(0);
    s.toggleMute();
    expect(master.gain.value).toBe(1);
  });

  it('lava hisses while a mage burns, but at most four times a second', () => {
    const { s, ctx } = unlocked();
    for (let i = 0; i < 60; i++) { s.play([hit(55 / 60, 'lava')]); ctx.currentTime += 1 / 60; }
    expect(ctx.started).toBe(4);
  });

  it('the match chord schedules its three notes at once on the audio clock', () => {
    const { s, ctx } = unlocked();
    s.play([{ type: 'match', winner: 0 }]);
    expect(ctx.started).toBe(3);
  });
});

describe('hit-stop', () => {
  it('holds the world on a heavy hit and longer on a kill, never for light hits or lava', () => {
    expect(hitStopFor([])).toBe(0);
    expect(hitStopFor([hit(HEAVY_HIT - 1)])).toBe(0);
    expect(hitStopFor([hit(HEAVY_HIT)])).toBe(HIT_STOP.hit);
    expect(hitStopFor([hit(40, 'lava')])).toBe(0);
    expect(hitStopFor([hit(HEAVY_HIT), { type: 'death', mage: 1, x: 0, y: 0 }])).toBe(HIT_STOP.death);
  });
});
