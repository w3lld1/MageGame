// Tiny synthesized sounds, no audio files: noise bursts and pitched blips per element.
import type { GameEvent } from '../rules/sim.ts';

export class Sound {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private master: GainNode | null = null;
  muted = false;

  /** Switches all sound off or on; returns the new state. */
  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) this.master.gain.setValueAtTime(this.muted ? 0 : 1, this.ctx.currentTime);
    return this.muted;
  }

  /** Browsers allow audio only after a user gesture. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 0.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) {
      console.warn('Glyph: audio disabled', e);
      void this.ctx?.close();
      this.ctx = null;
      this.master = null;
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slide = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), ctx.currentTime + dur);
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(ctx.currentTime + dur);
  }

  private burst(dur: number, vol: number, cutoff: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.noise || !this.master || this.muted) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(cutoff, ctx.currentTime);
    f.frequency.exponentialRampToValueAtTime(60, ctx.currentTime + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start();
    src.stop(ctx.currentTime + dur);
  }

  play(events: GameEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'cast':
          if (e.element === 'fire') this.burst(0.18, 0.12, 2400);
          else if (e.element === 'ice') this.tone(1200, 0.15, 'triangle', 0.06, 1.6);
          else this.tone(500, 0.12, 'sawtooth', 0.04, 3);
          break;
        case 'beam': this.tone(e.element === 'lightning' ? 900 : 300, 0.3, 'sawtooth', 0.06, 0.3); break;
        case 'hit':
          // Heavier hits sound lower and louder; lava hisses.
          if (e.element === 'lava') { if (e.damage >= 1) this.burst(0.15, 0.05, 900); }
          else if (e.damage >= 1) this.tone(e.damage >= 15 ? 90 : 140, 0.12 + Math.min(0.15, e.damage / 150), 'square', e.damage >= 15 ? 0.1 : 0.07, 0.5);
          break;
        case 'land': this.burst(0.06, 0.04, 500); break;
        case 'blockHit': this.tone(700, 0.05, 'triangle', 0.03, 0.7); break;
        case 'match':
          // A short rising chord when someone wins, a falling one for a draw.
          for (const [i, f] of (e.winner === null ? [523, 392, 330] : [392, 523, 659]).entries()) setTimeout(() => this.tone(f, 0.35, 'triangle', 0.06), i * 120);
          break;
        case 'explode': this.burst(0.5, 0.25, 1600); break;
        case 'reflect': this.tone(1800, 0.1, 'triangle', 0.08, 0.6); break;
        case 'blockBreak': this.burst(0.25, 0.12, 4000); break;
        case 'dash': this.burst(0.12, 0.06, 6000); break;
        case 'jump': this.tone(300, 0.08, 'triangle', 0.03, 1.8); break;
        case 'fizzle': this.tone(90, 0.06, 'square', 0.03); break;
        case 'death': this.tone(220, 0.8, 'sawtooth', 0.08, 0.2); break;
        case 'round': this.tone(660, 0.25, 'triangle', 0.07, 1.5); break;
        default: break;
      }
    }
  }
}
