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

/**
 * Lowers the quality while frames are slow, judging by the median, so that one stall decides nothing. When even the last
 * level is no faster than the first, drawing is not what takes the time (a 30 fps screen, battery saver): the good picture
 * comes back for good.
 */
export class Governor {
  level = 0;
  private times: number[] = [];
  /** Frames and time still to ignore; whichever ends first. */
  private skip = 20;
  private skipMs = 1000;
  /** Median frame time at the best quality. */
  private first = 0;
  private done = false;

  /** The next frames build and compile something, and say nothing about the speed. */
  rest(): void {
    this.skip = 20;
    this.skipMs = 1000;
    this.times = [];
  }

  /** Takes the time of one frame; true when the level has just changed. */
  frame(ms: number): boolean {
    if (this.done) return false;
    if (this.skip > 0 && this.skipMs > 0) {
      this.skip--;
      this.skipMs -= ms;
      return false;
    }
    const { times } = this;
    times.push(ms);
    // A very slow machine should not wait for 45 slow frames.
    if (times.length < FRAMES && !(times.length >= 5 && times.reduce((a, b) => a + b, 0) > 1500)) return false;
    const median = times.sort((a, b) => a - b)[times.length >> 1];
    this.times = [];
    const last = QUALITY.length - 1;
    if (this.level === last) {
      this.done = true;
      if (median < this.first * 0.8) return false;
      this.level = 0;
      return true;
    }
    if (median <= SLOW_MS) return false;
    if (this.level === 0) this.first = median;
    this.skip = 5;
    this.skipMs = 1000;
    // Far too slow (no GPU at all): do not try the next level just to see it fail.
    this.level = Math.min(last, this.level + (median > SLOW_MS * 4 ? 2 : 1));
    return true;
  }
}
