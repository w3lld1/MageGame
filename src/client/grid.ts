// A character grid drawn on a canvas. Each cell holds one ASCII character and a colour; glyphs are cached in an
// atlas so a full 240 x 70 frame costs a few thousand drawImage calls.

const FONT = "'DejaVu Sans Mono', 'Cascadia Mono', Consolas, Menlo, 'Liberation Mono', monospace";
/** The reference render grid (GDD, Screen and Graphics). The arena is mapped onto it. */
export const GRID = { cols: 240, rows: 70 } as const;

/** Character cell height / width. */
export const CELL_ASPECT = 1.72;

export class Grid {
  readonly cols: number;
  readonly rows: number;
  readonly ch: string[];
  readonly fg: string[];
  /** Additive light from particles, 0..n, turned into characters by density. */
  readonly light: Float32Array;
  readonly lightColor: string[];
  readonly bg: (string | null)[];
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private atlas = new Map<string, HTMLCanvasElement>();
  cw = 8;
  chh = 14;

  constructor(canvas: HTMLCanvasElement, cols: number, rows: number) {
    this.canvas = canvas;
    this.cols = cols;
    this.rows = rows;
    const n = cols * rows;
    this.ch = new Array<string>(n).fill(' ');
    this.fg = new Array<string>(n).fill('#fff');
    this.light = new Float32Array(n);
    this.lightColor = new Array<string>(n).fill('#fff');
    this.bg = new Array<string | null>(n).fill(null);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
  }

  /** Fits the grid into the given CSS box; returns the CSS size of one cell. */
  fit(maxW: number, maxH: number): { cellW: number; cellH: number } {
    const dpr = window.devicePixelRatio || 1;
    const cssW = Math.min(maxW / this.cols, maxH / (this.rows * CELL_ASPECT));
    const cw = Math.max(2, Math.floor(cssW * dpr));
    const chh = Math.max(3, Math.round(cw * CELL_ASPECT));
    if (cw !== this.cw || chh !== this.chh) this.atlas.clear();
    this.cw = cw;
    this.chh = chh;
    this.canvas.width = cw * this.cols;
    this.canvas.height = chh * this.rows;
    this.canvas.style.width = `${(cw * this.cols) / dpr}px`;
    this.canvas.style.height = `${(chh * this.rows) / dpr}px`;
    return { cellW: cw / dpr, cellH: chh / dpr };
  }

  clear(): void {
    this.ch.fill(' ');
    this.light.fill(0);
    this.bg.fill(null);
  }

  idx(x: number, y: number): number {
    return y * this.cols + x;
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

  private glyph(ch: string, color: string): HTMLCanvasElement {
    const key = `${color}${ch}`;
    let g = this.atlas.get(key);
    if (g) return g;
    g = document.createElement('canvas');
    g.width = this.cw;
    g.height = this.chh;
    const c = g.getContext('2d');
    if (c) {
      c.font = `${Math.round(this.chh * 0.86)}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = color;
      c.fillText(ch, this.cw / 2, this.chh * 0.54);
    }
    this.atlas.set(key, g);
    return g;
  }

  /** Draws the frame. Light turns into density characters where no solid character sits. */
  present(background: string, shakeX = 0, shakeY = 0): void {
    const { ctx, cw, chh } = this;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const ramp = ' .,:-=+*#%@';
    const ox = Math.round(shakeX * cw);
    const oy = Math.round(shakeY * chh);
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const i = y * this.cols + x;
        const b = this.bg[i];
        if (b) {
          ctx.fillStyle = b;
          ctx.fillRect(x * cw + ox, y * chh + oy, cw, chh);
        }
        let ch = this.ch[i];
        let color = this.fg[i];
        const l = this.light[i];
        if (l > 0.06 && (ch === ' ' || l > 1.4)) {
          ch = ramp[Math.min(ramp.length - 1, Math.max(1, Math.floor(l * 3.2)))];
          color = this.lightColor[i];
        }
        if (ch === ' ') continue;
        ctx.drawImage(this.glyph(ch, color), x * cw + ox, y * chh + oy);
      }
    }
  }
}
