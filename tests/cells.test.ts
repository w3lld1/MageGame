import { describe, expect, it } from 'vitest';
import { Cells, MIX_STEPS } from '../src/client/cells.ts';

describe('Cells', () => {
  it('light tints a char in a few colour steps, so the glyph atlas stays small', () => {
    const colours = new Set<string>();
    for (let k = 1; k <= 200; k++) {
      const c = new Cells(1, 1);
      c.put(0, 0, '#', '#204080');
      c.addLight(0, 0, (k / 200) * 1.4, '#ffaa00');
      c.resolve();
      colours.add(c.fg[0]);
    }
    expect(colours.size).toBeLessThanOrEqual(MIX_STEPS + 1);
  });

  it('put outside the buffer writes nothing', () => {
    const c = new Cells(4, 3);
    c.put(-1, 0, 'x', '#fff');
    c.put(4, 0, 'x', '#fff');
    c.put(0, 3, 'x', '#fff');
    expect(c.ch.every((ch) => ch === ' ')).toBe(true);
  });

  it('text skips spaces and textSolid does not', () => {
    const c = new Cells(5, 1);
    c.put(1, 0, 'o', '#fff');
    c.text(0, 0, 'a b', '#f00');
    expect(c.ch.join('')).toBe('aob  ');
    c.textSolid(0, 0, 'c d', '#f00', '#000');
    expect(c.ch.join('')).toBe('c d  ');
    expect(c.bg[1]).toBe('#000');
  });

  it('resolve turns light in an empty cell into a ramp char and keeps a char under weak light', () => {
    const c = new Cells(2, 1);
    c.addLight(0, 0, 1, '#ff0000');
    c.put(1, 0, '@', '#ffffff');
    c.addLight(1, 0, 0.5, '#ff0000');
    c.resolve();
    expect(c.ch[0]).toBe(':');
    expect(c.fg[0]).toBe('#ff0000');
    expect(c.ch[1]).toBe('@');
  });

  it('light mixes the colour of a lit char towards the light colour, more light mixes more', () => {
    const c = new Cells(3, 1);
    c.put(0, 0, '@', '#ffffff');
    c.put(1, 0, '@', '#fff');
    c.put(2, 0, '@', '#ffffff');
    c.addLight(0, 0, 0.2, '#000000');
    c.addLight(1, 0, 1, '#000000');
    c.resolve();
    expect(c.ch.join('')).toBe('@@@');
    const red = (fg: string) => parseInt(fg.slice(1, 3), 16);
    expect(red(c.fg[0])).toBeLessThan(255);
    expect(red(c.fg[1])).toBeLessThan(red(c.fg[0]));
    expect(c.fg[2]).toBe('#ffffff');
  });

  it('mix pins exact channels, expands #rgb, caps at 0.7 and leaves a colour it cannot parse', () => {
    const c = new Cells(4, 1);
    c.put(0, 0, '@', '#f80');
    c.put(1, 0, '@', '#ffffff');
    c.put(2, 0, '@', '#ffffff');
    c.put(3, 0, '@', 'gold');
    c.addLight(0, 0, 1, '#000000');
    c.addLight(1, 0, 1.4, '#000');
    c.addLight(2, 0, 0.06, '#000000');
    c.addLight(3, 0, 1, '#000000');
    c.resolve();
    expect(c.ch.join('')).toBe('@@@@');
    expect(c.fg).toEqual(['#804400', '#4d4d4d', '#ffffff', 'gold']);
  });

  it('addGlow at the corner lights only inside the buffer', () => {
    const c = new Cells(10, 5);
    c.addGlow(0, 0, 3, 1, '#ff0000');
    expect(c.light[0]).toBeCloseTo(1);
    expect(c.light[c.cols - 1]).toBe(0);
    expect(c.light[(c.rows - 1) * c.cols]).toBe(0);
  });

  it('addGlow lights a round spot that fades with distance', () => {
    const c = new Cells(21, 9);
    c.addGlow(10, 4, 3, 1, '#ff0000');
    const at = (x: number, y: number) => c.light[y * c.cols + x];
    expect(at(10, 4)).toBeCloseTo(1);
    expect(at(10, 3)).toBeGreaterThan(at(10, 2));
    expect(at(10, 2)).toBeGreaterThan(0);
    expect(at(10, 0)).toBe(0);
    // A cell is about twice as tall as wide, so the spot reaches further across than up.
    expect(at(14, 4)).toBeGreaterThan(0);
    expect(at(10, 7)).toBe(0);
    expect(at(9, 4)).toBeCloseTo(at(11, 4));
    expect(c.lightColor[11 + 4 * c.cols]).toBe('#ff0000');
  });

  it('strong light replaces a char, faint light stays dark, the dimmest lit cell is a dot', () => {
    const c = new Cells(3, 1);
    c.put(0, 0, '@', '#ffffff');
    c.addLight(0, 0, 2, '#ff0000');
    c.addLight(1, 0, 0.05, '#ff0000');
    c.addLight(2, 0, 0.07, '#ff0000');
    c.resolve();
    expect(c.ch.join('')).toBe('+ .');
    expect(c.fg[0]).toBe('#ff0000');
  });

  it('resolve uses the light up, so a second resolve without new light changes nothing', () => {
    const c = new Cells(1, 1);
    c.put(0, 0, '@', '#ffffff');
    c.addLight(0, 0, 2, '#ff0000');
    c.resolve();
    expect(c.light[0]).toBe(0);
    const once = [c.ch[0], c.fg[0]];
    c.resolve();
    expect([c.ch[0], c.fg[0]]).toEqual(once);
  });

  it('a new light takes the colour only when it is more than half the light already there', () => {
    const c = new Cells(2, 1);
    c.addLight(0, 0, 1, '#ff0000');
    c.addLight(0, 0, 0.4, '#0000ff');
    c.addLight(1, 0, 1, '#ff0000');
    c.addLight(1, 0, 0.6, '#0000ff');
    expect(c.lightColor).toEqual(['#ff0000', '#0000ff']);
  });

  it('put floors fractional coordinates', () => {
    const c = new Cells(3, 1);
    c.put(1.9, 0, 'a', '#fff');
    c.put(-0.5, 0, 'b', '#fff');
    expect(c.ch.join('')).toBe(' a ');
  });

  it('clear empties chars, light and backgrounds', () => {
    const c = new Cells(1, 1);
    c.put(0, 0, '#', '#fff');
    c.setBg(0, 0, '#000');
    c.addLight(0, 0, 1, '#fff');
    c.clear();
    c.resolve();
    expect(c.ch[0]).toBe(' ');
    expect(c.bg[0]).toBeNull();
    expect(c.fg[0]).toBe('#fff');
  });
});
