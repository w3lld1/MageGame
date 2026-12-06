// A character buffer: one ASCII character, a colour and an optional background per cell, plus additive light that
// `resolve` turns into density characters. No DOM: the scene builds frames in it, the grid draws them.

const RAMP = ' .,:-=+*#%@';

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

  put(x: number, y: number, ch: string, color: string): void {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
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
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    this.bg[y * this.cols + x] = color;
  }

  addLight(x: number, y: number, amount: number, color: string): void {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
    if (amount > this.light[i] * 0.5) this.lightColor[i] = color;
    this.light[i] += amount;
  }

  /** Applies the light: an empty lit cell, or any cell under strong light, gets a density character in the light
   * colour. The light is used up, so a second call without new light changes nothing. */
  resolve(): void {
    for (let i = 0; i < this.light.length; i++) {
      const l = this.light[i];
      if (l > 0.06 && (this.ch[i] === ' ' || l > 1.4)) {
        this.ch[i] = RAMP[Math.min(RAMP.length - 1, Math.max(1, Math.floor(l * 3.2)))];
        this.fg[i] = this.lightColor[i];
      }
    }
    this.light.fill(0);
  }
}
