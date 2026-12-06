// Draws a frame of character cells on a canvas; glyphs are cached in an atlas so a full frame costs a few
// thousand drawImage calls.
import type { Frame, View } from './scene.ts';
import { CELL_ASPECT } from './camera.ts';
import type { Cells } from './cells.ts';

const FONT = "'DejaVu Sans Mono', 'Cascadia Mono', Consolas, Menlo, 'Liberation Mono', monospace";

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

  /** A cached glyph of `w` x `h` device px: the world and the HUD layers share the atlas with their own sizes. */
  private glyph(ch: string, color: string, w: number, h: number): HTMLCanvasElement {
    const key = `${w}x${h}${color}${ch}`;
    let g = this.atlas.get(key);
    if (g) return g;
    g = document.createElement('canvas');
    g.width = w;
    g.height = h;
    const c = g.getContext('2d');
    if (c) {
      c.font = `${Math.round(h * 0.86)}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = color;
      c.fillText(ch, w / 2, h * 0.54);
    }
    this.atlas.set(key, g);
    return g;
  }

  /** Draws a frame's world layer with its shake, then the HUD layer over it, unshaken; returns the CSS size of one cell as drawn (the mouse aim uses it). */
  present(frame: Frame, background: string): { cellW: number; cellH: number } {
    this.fit(frame.view);
    const { ctx, cw, chh } = this;
    const w = frame.world;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const dpr = window.devicePixelRatio || 1;
    this.layer(w, cw, chh, Math.round(frame.shake.x * cw), Math.round(frame.shake.y * chh));
    // The HUD cell keeps its CSS size whatever the zoom: device px from the frame's hudCellW.
    const hw = Math.max(2, Math.floor(frame.hudCellW * dpr));
    this.layer(frame.hud, hw, Math.max(3, Math.round(hw * CELL_ASPECT)), 0, 0);
    return { cellW: cw / dpr, cellH: chh / dpr };
  }

  /** Draws one layer of cells `cw` x `chh` device px, offset by `ox`, `oy`. */
  private layer(l: Cells, cw: number, chh: number, ox: number, oy: number): void {
    const { ctx } = this;
    for (let y = 0; y < l.rows; y++) {
      for (let x = 0; x < l.cols; x++) {
        const i = y * l.cols + x;
        const b = l.bg[i];
        if (b) {
          ctx.fillStyle = b;
          ctx.fillRect(x * cw + ox, y * chh + oy, cw, chh);
        }
        const ch = l.ch[i];
        if (ch !== ' ') ctx.drawImage(this.glyph(ch, l.fg[i], cw, chh), x * cw + ox, y * chh + oy);
      }
    }
  }
}
