import { describe, expect, it } from 'vitest';
import { Cells } from '../src/client/cells.ts';

describe('Cells', () => {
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
    expect(c.ch[0]).not.toBe(' ');
    expect(c.fg[0]).toBe('#ff0000');
    expect(c.ch[1]).toBe('@');
    expect(c.fg[1]).toBe('#ffffff');
  });

  it('a second resolve without new light changes nothing', () => {
    const c = new Cells(1, 1);
    c.addLight(0, 0, 0.1, '#ff0000');
    c.resolve();
    const once = [c.ch[0], c.fg[0]];
    c.resolve();
    expect([c.ch[0], c.fg[0]]).toEqual(once);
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
  });
});
