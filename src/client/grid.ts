// Draws a frame of character cells on a canvas; glyphs are cached in an atlas so a full frame costs a few
// thousand drawImage calls.
import type { Frame } from './scene.ts';
import type { Cells } from './cells.ts';
import { CELL_ASPECT } from './camera.ts';

const FONT = "'DejaVu Sans Mono', 'Cascadia Mono', Consolas, Menlo, 'Liberation Mono', monospace";
/** Glyphs kept before the atlas starts over: the camera zoom keeps making glyphs of new sizes. */
const ATLAS_MAX = 1500;

export class Grid {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private atlas = new Map<string, HTMLCanvasElement>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
  }

  /** Sizes the canvas to the window in device pixels; both layers are laid out on the window, not on each other. */
  private fit(dpr: number): void {
    const w = Math.round(window.innerWidth * dpr);
    const h = Math.round(window.innerHeight * dpr);
    const cssW = `${w / dpr}px`;
    const cssH = `${h / dpr}px`;
    // Browser zoom changes dpr and the window alike: the device size may stay while the CSS size changes.
    if (w === this.canvas.width && h === this.canvas.height && cssW === this.canvas.style.width && cssH === this.canvas.style.height) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.canvas.style.width = cssW;
    this.canvas.style.height = cssH;
  }

  /** A cached glyph of `w` x `h` device px: the world and the HUD layers share the atlas with their own sizes. */
  private glyph(ch: string, color: string, w: number, h: number): HTMLCanvasElement {
    const key = `${w}x${h}${color}${ch}`;
    let g = this.atlas.get(key);
    if (g) return g;
    if (this.atlas.size >= ATLAS_MAX) this.atlas.clear();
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

  /** Draws a frame's world layer with its shake, then the HUD layer over it, unshaken. Each layer keeps its exact cell
   * pitch in CSS px (cells snap to device pixels), so the scene's mapping from world cells to HUD cells holds. */
  present(frame: Frame, background: string): void {
    const dpr = window.devicePixelRatio || 1;
    this.fit(dpr);
    const { ctx } = this;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const v = frame.view;
    const cw = v.cellW * dpr;
    const chh = v.cellH * dpr;
    this.layer(frame.world, cw, chh, frame.shake.x * cw, frame.shake.y * chh);
    this.layer(frame.hud, frame.hudCellW * dpr, frame.hudCellW * CELL_ASPECT * dpr, 0, 0);
  }

  /** Draws one layer of cells with a pitch of `pw` x `ph` device px, offset by `ox`, `oy`. */
  private layer(l: Cells, pw: number, ph: number, ox: number, oy: number): void {
    const { ctx } = this;
    const gw = Math.max(2, Math.ceil(pw));
    const gh = Math.max(3, Math.ceil(ph));
    for (let y = 0; y < l.rows; y++) {
      const py = Math.round(y * ph + oy);
      const ny = Math.round((y + 1) * ph + oy);
      for (let x = 0; x < l.cols; x++) {
        const i = y * l.cols + x;
        const px = Math.round(x * pw + ox);
        const b = l.bg[i];
        if (b) {
          ctx.fillStyle = b;
          ctx.fillRect(px, py, Math.round((x + 1) * pw + ox) - px, ny - py);
        }
        const ch = l.ch[i];
        if (ch !== ' ') ctx.drawImage(this.glyph(ch, l.fg[i], gw, gh), px, py);
      }
    }
  }
}
