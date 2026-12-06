// Draws a frame of character cells on a canvas; glyphs are cached in an atlas so a full 240 x 70 frame costs a few
// thousand drawImage calls.
import type { Frame, View } from './scene.ts';

const FONT = "'DejaVu Sans Mono', 'Cascadia Mono', Consolas, Menlo, 'Liberation Mono', monospace";
/** The reference render grid (GDD, Screen and Graphics). The arena is mapped onto it. */
export const GRID = { cols: 240, rows: 70 } as const;

/** Character cell height / width. */
export const CELL_ASPECT = 1.72;

export class Grid {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private atlas = new Map<string, HTMLCanvasElement>();
  private cw = 8;
  private chh = 14;
  private cols = 0;
  private rows = 0;
  private dpr = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
  }

  /** Sizes the canvas for the view in device pixels; resizing only when the view changes keeps the atlas. */
  private fit(view: View): void {
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.max(2, Math.floor(view.cellW * dpr));
    const chh = Math.max(3, Math.round(cw * CELL_ASPECT));
    // Browser zoom changes dpr and the window alike, so the same device cell still needs a new CSS size.
    if (cw === this.cw && chh === this.chh && dpr === this.dpr && view.cols === this.cols && view.rows === this.rows) return;
    if (cw !== this.cw || chh !== this.chh) this.atlas.clear();
    this.cw = cw;
    this.chh = chh;
    this.cols = view.cols;
    this.rows = view.rows;
    this.dpr = dpr;
    this.canvas.width = cw * this.cols;
    this.canvas.height = chh * this.rows;
    this.canvas.style.width = `${(cw * this.cols) / dpr}px`;
    this.canvas.style.height = `${(chh * this.rows) / dpr}px`;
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

  /** Draws a frame's world layer with its shake; returns the CSS size of one cell as drawn (the mouse aim uses it). */
  present(frame: Frame, background: string): { cellW: number; cellH: number } {
    this.fit(frame.view);
    const { ctx, cw, chh } = this;
    const w = frame.world;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const ox = Math.round(frame.shake.x * cw);
    const oy = Math.round(frame.shake.y * chh);
    for (let y = 0; y < w.rows; y++) {
      for (let x = 0; x < w.cols; x++) {
        const i = y * w.cols + x;
        const b = w.bg[i];
        if (b) {
          ctx.fillStyle = b;
          ctx.fillRect(x * cw + ox, y * chh + oy, cw, chh);
        }
        const ch = w.ch[i];
        if (ch !== ' ') ctx.drawImage(this.glyph(ch, w.fg[i]), x * cw + ox, y * chh + oy);
      }
    }
    const dpr = window.devicePixelRatio || 1;
    return { cellW: cw / dpr, cellH: chh / dpr };
  }
}
