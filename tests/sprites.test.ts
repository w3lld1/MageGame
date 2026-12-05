import { describe, expect, it } from 'vitest';
import { SPRITE_H, SPRITE_W, mageFrame, mirror, type Pose } from '../src/client/sprites.ts';

const POSES: Pose[] = ['idle', 'run', 'jump', 'fall', 'hover', 'cast', 'castUp', 'hurt', 'wall', 'land', 'dash'];

describe('mage sprite', () => {
  it('every pose and frame is strict printable ASCII inside 16 x 20', () => {
    for (const pose of [...POSES, 'dead' as Pose]) {
      for (let f = 0; f < 16; f++) {
        for (const frame of [mageFrame({ pose, frame: f, blink: f % 2 === 0 }), mirror(mageFrame({ pose, frame: f, blink: false }))]) {
          expect(frame).toHaveLength(SPRITE_H);
          for (const row of frame) {
            expect(row).toHaveLength(SPRITE_W);
            for (const c of row) if (c) expect(c.ch).toMatch(/^[\x21-\x7e]$/);
          }
        }
      }
    }
  });
  it('the robe reaches the legs and the boots stand on the bottom row (no floating gap)', () => {
    for (const pose of POSES) {
      for (let f = 0; f < 16; f++) {
        const frame = mageFrame({ pose, frame: f, blink: false });
        const filled = frame.map((row) => row.some(Boolean));
        expect(filled[SPRITE_H - 1], `${pose} ${f}: boots`).toBe(true);
        // From the hat brim down every row has something drawn.
        expect(filled.slice(6).every(Boolean), `${pose} ${f}: gap`).toBe(true);
      }
    }
  });
});
