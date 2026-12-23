// Picks how much the renderer draws from how long frames take, so a weak laptop still gets a smooth fight.

export interface Quality {
  /** Upper limit of device pixels per CSS px. */
  readonly pixels: number;
  readonly bloom: boolean;
  readonly shadows: boolean;
}

export const QUALITY: readonly Quality[] = [
  { pixels: 1.5, bloom: true, shadows: true },
  { pixels: 1, bloom: true, shadows: true },
  { pixels: 0.8, bloom: true, shadows: false },
  { pixels: 0.6, bloom: false, shadows: false },
  { pixels: 0.35, bloom: false, shadows: false },
];

const SLOW_MS = 24;
const FRAMES = 45;
/** Longer gaps are a hidden tab or a stall, not the renderer. */
const GAP_MS = 1500;

/** Lowers the quality while frames are slow. Only steps down: going back up would make the picture jump between levels. */
export class Governor {
  level = 0;
  private sum = 0;
  private n = -20; // the first frames compile shaders and say nothing about the speed

  /** Takes the time of one frame; true when the level has just changed. */
  frame(ms: number): boolean {
    if (ms > GAP_MS || this.level >= QUALITY.length - 1) return false;
    if (++this.n <= 0) return false;
    this.sum += ms;
    // A very slow machine should not wait for 45 slow frames.
    if (this.n < FRAMES && this.sum < 1500) return false;
    const mean = this.sum / this.n;
    const slow = mean > SLOW_MS;
    this.sum = 0;
    this.n = slow ? -5 : 0;
    // Far too slow (no GPU at all): do not try the next level just to see it fail.
    if (slow) this.level = Math.min(QUALITY.length - 1, this.level + (mean > SLOW_MS * 4 ? 2 : 1));
    return slow;
  }
}
