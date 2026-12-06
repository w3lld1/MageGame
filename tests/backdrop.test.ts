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

  it.each([
    ['x', { x: 20 * CELL_WU.x, y: 0 }],
    ['y', { x: 0, y: 20 * CELL_WU.y }],
  ] as const)('shifts every layer by depth times a camera shift along %s', (axis, d) => {
    for (const layer of backdropLayers(0)) {
      const a = new Cells(VIEW.cols, VIEW.rows);
      const b = new Cells(VIEW.cols, VIEW.rows);
      layer.draw(a, VIEW, 0);
      layer.draw(b, { ...VIEW, x: VIEW.x + d.x, y: VIEW.y + d.y }, 0);
      // 20 * depth is a whole number of cells for every layer.
      const s = Math.round(20 * layer.depth);
      const [sx, sy] = axis === 'x' ? [s, 0] : [0, s];
      for (let row = 0; row + sy < VIEW.rows; row++) {
        for (let col = 0; col + sx < VIEW.cols; col++) {
          expect(b.ch[row * VIEW.cols + col], `depth ${layer.depth}, cell ${col},${row}`).toBe(a.ch[(row + sy) * VIEW.cols + col + sx]);
        }
      }
    }
  });

  it('twinkles only by swapping . and +, never by place or colour', () => {
    const a = drawn(0, VIEW, 0);
    const b = drawn(0, VIEW, 1.7);
    const changed = a.ch.flatMap((ch, i) => (ch === b.ch[i] ? [] : [[ch, b.ch[i]].sort().join('')]));
    expect(changed.length).toBeGreaterThan(0);
    expect(new Set(changed)).toEqual(new Set(['+.']));
    expect(a.fg).toEqual(b.fg);
  });

  it('makes nearer silhouettes hide the layers behind them', () => {
    const [stars, , near] = backdropLayers(0);
    const behind = new Cells(VIEW.cols, VIEW.rows);
    stars.draw(behind, VIEW, 0);
    const both = new Cells(VIEW.cols, VIEW.rows);
    stars.draw(both, VIEW, 0);
    near.draw(both, VIEW, 0);
    const alone = new Cells(VIEW.cols, VIEW.rows);
    near.draw(alone, VIEW, 0);
    // The bottom row lies inside the ruins: there the stars are gone wherever the ruins leave a blank.
    const row = VIEW.rows - 1;
    for (let col = 0; col < VIEW.cols; col++) expect(both.ch[row * VIEW.cols + col]).toBe(alone.ch[row * VIEW.cols + col]);
    expect(behind.ch.slice(row * VIEW.cols).some((ch) => ch !== ' ')).toBe(true);
  });

  it('gives every arena its own sky, ground and backdrop', () => {
    const looks = ARENAS.map((_, i) => arenaLook(i));
    expect(new Set(looks.map((l) => l.sky)).size).toBe(ARENAS.length);
    expect(new Set(looks.map((l) => l.ground[0])).size).toBe(ARENAS.length);
    const a = drawn(0, VIEW, 0);
    const b = drawn(1, VIEW, 0);
    expect(a.fg).not.toEqual(b.fg);
    // Not only recoloured: each arena shows another stretch of the silhouettes.
    expect(a.ch).not.toEqual(b.ch);
  });

  it('reads an index that is not an arena as the first one', () => {
    expect(arenaLook(ARENAS.length)).toEqual(arenaLook(0));
    expect(arenaLook(-1)).toEqual(arenaLook(0));
    expect(drawn(99, VIEW, 0).ch).toEqual(drawn(0, VIEW, 0).ch);
    expect(drawn(-1, VIEW, 0).fg).toEqual(drawn(0, VIEW, 0).fg);
  });
});
