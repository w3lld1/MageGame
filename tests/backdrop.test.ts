import { describe, expect, it } from 'vitest';
import { ARENAS } from '../src/rules/arena.ts';
import { arenaLook, backdropLayers } from '../src/client/backdrop.ts';
import { CELL_WU, type View } from '../src/client/camera.ts';
import { Cells } from '../src/client/cells.ts';

const VIEW: View = { x: 0, y: -14, cols: 134, rows: 44, cellW: 14.4, cellH: 24.8 };

const drawn = (arena: number, v: View, t: number): Cells => {
  const c = new Cells(v.cols, v.rows);
  for (const layer of backdropLayers(arena)) layer.draw(c, v, t);
  return c;
};

describe('backdrop', () => {
  it('draws the same layers for the same view and time', () => {
    expect(drawn(0, VIEW, 0).ch).toEqual(drawn(0, VIEW, 0).ch);
  });

  it('gives at least three layers far to near, each inside (0, 1)', () => {
    const depths = backdropLayers(0).map((l) => l.depth);
    expect(depths.length).toBeGreaterThanOrEqual(3);
    expect([...depths].sort((a, b) => a - b)).toEqual(depths);
    expect(depths.every((d) => d > 0 && d < 1)).toBe(true);
  });

  it('shifts a layer by depth times the camera shift', () => {
    const [, , near] = backdropLayers(0);
    const a = new Cells(VIEW.cols, VIEW.rows);
    const b = new Cells(VIEW.cols, VIEW.rows);
    near.draw(a, VIEW, 0);
    near.draw(b, { ...VIEW, x: VIEW.x + 10 * CELL_WU.x }, 0);
    const s = Math.round(10 * near.depth);
    for (let row = 0; row < VIEW.rows; row++) {
      for (let col = 0; col + s < VIEW.cols; col++) expect(b.ch[row * VIEW.cols + col]).toBe(a.ch[row * VIEW.cols + col + s]);
    }
  });

  it('twinkles only by character, never by place', () => {
    const a = drawn(0, VIEW, 0).ch;
    const b = drawn(0, VIEW, 1.7).ch;
    expect(a.map((ch) => ch === ' ')).toEqual(b.map((ch) => ch === ' '));
  });

  it('reads an index that is not an arena as the first one', () => {
    expect(arenaLook(ARENAS.length)).toEqual(arenaLook(0));
    expect(arenaLook(-1)).toEqual(arenaLook(0));
    expect(() => drawn(99, VIEW, 0)).not.toThrow();
  });
});
