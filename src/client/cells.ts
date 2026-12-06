// A character buffer: one ASCII character, a colour and an optional background per cell, plus additive light that
// `resolve` turns into density characters. No DOM: the scene builds frames in it, the grid draws them.

import { CELL_ASPECT } from './camera.ts';

const RAMP = ' .,:-=+*#%@';
// Light tints in a few steps: every distinct colour is a new glyph in the renderer's atlas.
export const MIX_STEPS = 8;

/** '#rgb' or '#rrggbb' as [r, g, b]. */
const parsed = new Map<string, number[]>(); // a frame mixes the same few palette colours thousands of times
function rgb(hex: string): number[] {
  let c = parsed.get(hex);
  if (c) return c;
  const h = hex.length === 4 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1, 7);
  c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  if (parsed.size < 4096) parsed.set(hex, c);
  return c;
}

/** Colour `a` moved the share `t` (0..1) towards colour `b`. */
function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  if ([...x, ...y].some(Number.isNaN)) return a; // not '#rgb' / '#rrggbb': leave the colour as it was
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

export class Cells {
  readonly cols: number;
  readonly rows: number;
  readonly ch: string[];
  readonly fg: string[];
  readonly bg: (string | null)[];
  /** Additive light from particles, 0..n, turned into characters by density in `resolve`. */
  readonly light: Float32Array;
  readonly lightColor: string[];

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    const n = cols * rows;
    this.ch = new Array<string>(n).fill(' ');
    this.fg = new Array<string>(n).fill('#fff');
    this.bg = new Array<string | null>(n).fill(null);
    this.light = new Float32Array(n);
    this.lightColor = new Array<string>(n).fill('#fff');
  }

  clear(): void {
    this.ch.fill(' ');
    this.fg.fill('#fff');
    this.light.fill(0);
    this.bg.fill(null);
  }

  /** Index of the cell at (floored) x, y; -1 off the buffer. */
  private at(x: number, y: number): number {
    x = Math.floor(x);
    y = Math.floor(y);
    return x < 0 || y < 0 || x >= this.cols || y >= this.rows ? -1 : y * this.cols + x;
  }

  put(x: number, y: number, ch: string, color: string): void {
    const i = this.at(x, y);
    if (i < 0) return;
    this.ch[i] = ch;
    this.fg[i] = color;
  }

  text(x: number, y: number, s: string, color: string): void {
    for (let i = 0; i < s.length; i++) if (s[i] !== ' ') this.put(x + i, y, s[i], color);
  }

  /** Text that also overwrites spaces (for HUD panels). */
  textSolid(x: number, y: number, s: string, color: string, bg: string | null = null): void {
    for (let i = 0; i < s.length; i++) {
      this.put(x + i, y, s[i], color);
      this.setBg(x + i, y, bg);
    }
  }

  setBg(x: number, y: number, color: string | null): void {
    const i = this.at(x, y);
    if (i >= 0) this.bg[i] = color;
  }

  addLight(x: number, y: number, amount: number, color: string): void {
    const i = this.at(x, y);
    if (i < 0) return;
    if (amount > this.light[i] * 0.5) this.lightColor[i] = color;
    this.light[i] += amount;
  }

  /** Light on a round spot of `radius` rows around (x, y), fading to nothing at the edge. Columns reach
   * `CELL_ASPECT` times further, since a cell is that much taller than wide. */
  addGlow(x: number, y: number, radius: number, amount: number, color: string): void {
    const rx = radius * CELL_ASPECT;
    for (let dy = -Math.floor(radius); dy <= radius; dy++) {
      for (let dx = -Math.floor(rx); dx <= rx; dx++) {
        const d = Math.hypot(dx / CELL_ASPECT, dy) / radius;
        if (d < 1) this.addLight(x + dx, y + dy, amount * (1 - d), color);
      }
    }
  }

  /** Applies the light: an empty lit cell, or any cell under strong light, gets a density character in the light
   * colour; a lit char keeps its shape and has its colour mixed towards the light colour. The light is used up, so
   * a second call without new light changes nothing. */
  resolve(): void {
    for (let i = 0; i < this.light.length; i++) {
      const l = this.light[i];
      if (l <= 0.06) continue;
      if (this.ch[i] === ' ' || l > 1.4) {
        this.ch[i] = RAMP[Math.min(RAMP.length - 1, Math.max(1, Math.floor(l * 3.2)))];
        this.fg[i] = this.lightColor[i];
      } else this.fg[i] = mix(this.fg[i], this.lightColor[i], Math.min(0.7, Math.round(l * 0.5 * MIX_STEPS) / MIX_STEPS));
    }
    this.light.fill(0);
  }
}
