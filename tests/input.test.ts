import { afterEach, describe, expect, it } from 'vitest';
import { Keys } from '../src/client/input.ts';
import { toWorld, type View } from '../src/client/camera.ts';

describe('Keys', () => {
  const saved = (globalThis as { window?: unknown }).window;
  afterEach(() => { (globalThis as { window?: unknown }).window = saved; });

  it('player 1 aims at the world point under the mouse through the camera view', () => {
    (globalThis as { window?: unknown }).window = new EventTarget();
    const canvas = new EventTarget() as unknown as HTMLElement;
    const keys = new Keys(canvas);
    canvas.dispatchEvent(Object.assign(new Event('mousemove'), { offsetX: 300, offsetY: 200 }));
    const view: View = { x: 37, y: 12, cols: 90, rows: 40, cellW: 20, cellH: 34 };
    const want = toWorld(view, 300, 200);
    const input = keys.player1(view);
    expect([input.aimX, input.aimY]).toEqual([want.x, want.y]);
    expect(input.aimX).not.toBe(toWorld({ ...view, x: 0 }, 300, 200).x);
  });
});
