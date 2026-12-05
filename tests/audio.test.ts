import { describe, expect, it } from 'vitest';
import { Sound } from '../src/client/audio.ts';

describe('sound', () => {
  it('mute switches on and off, and playing before the first click (no audio context yet) does nothing', () => {
    const s = new Sound();
    expect(s.toggleMute()).toBe(true);
    expect(s.muted).toBe(true);
    expect(s.toggleMute()).toBe(false);
    expect(() => s.play([{ type: 'hit', mage: 0, damage: 20, element: 'fire', x: 0, y: 0 }, { type: 'match', winner: null }])).not.toThrow();
  });
});
