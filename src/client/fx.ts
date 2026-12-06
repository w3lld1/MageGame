// Client-only visual effects: particles, beam flashes, damage numbers, dash ghosts and screen shake.
// They are fed by the GameEvents of the rules and never change the game.
import type { Element } from '../rules/data.ts';
import { mageCenter, type GameEvent, type State } from '../rules/sim.ts';

export const ELEMENT_COLOR: Record<Element | 'lava', string[]> = {
  fire: ['#fff2b0', '#ffc845', '#ff8a2a', '#e8481c', '#8a2310'],
  ice: ['#ffffff', '#c9f3ff', '#7fd8ff', '#3fa6e0', '#1d5f8f'],
  lightning: ['#ffffff', '#f0d2ff', '#c77dff', '#9b4dff', '#5a1fa8'],
  lava: ['#fff2b0', '#ffb030', '#ff6a1a', '#c8300e', '#6a140a'],
};

/** The chars of the flash ring of a hit, in turn. */
export const RING_CHARS: readonly string[] = ['*', '+', "'"];

export interface Particle {
  x: number; // world units
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  heat: number; // light added per frame at full life
  colors: string[];
  gravity: number;
  drag: number;
  ch?: string; // a fixed char instead of density light
}

export interface Flash {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  element: Element;
  t: number;
}

export interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  t: number;
}

export interface Ghost {
  mage: number;
  x: number;
  y: number;
  t: number;
}

export class Fx {
  particles: Particle[] = [];
  flashes: Flash[] = [];
  texts: FloatText[] = [];
  ghosts: Ghost[] = [];
  shake = 0;
  private seed = 12345;

  rand(): number {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }

  spark(x: number, y: number, element: Element | 'lava', n: number, speed: number, opts: Partial<Particle> = {}): void {
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2;
      const v = speed * (0.3 + this.rand() * 0.7);
      const life = (opts.max ?? 0.6) * (0.5 + this.rand() * 0.8);
      this.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, heat: 1.2, colors: ELEMENT_COLOR[element],
        gravity: element === 'fire' || element === 'lava' ? -25 : element === 'ice' ? 60 : 0, drag: 2.5, ...opts,
        ...(opts.max ? { life, max: life } : {}),
      });
    }
  }

  /** Feeds the events of one tick. */
  consume(events: GameEvent[], s: State): void {
    for (const e of events) {
      switch (e.type) {
        case 'hit': {
          if (e.damage >= 1) {
            this.texts.push({ x: e.x, y: e.y - 18, text: `-${Math.round(e.damage)}`, color: ELEMENT_COLOR[e.element][1], t: 0.9 });
            this.spark(e.x, e.y, e.element, Math.min(60, Math.round(10 + e.damage * 2.5)), 110);
            // A flash ring: at 60 fps, drag 3 stops it at about 12 wu after 0.15 s.
            const n = Math.min(36, 12 + Math.round(e.damage * 1.2));
            for (let k = 0; k < n; k++) {
              const a = (k / n) * Math.PI * 2 + this.rand() * 0.2;
              const v = 95 * (0.9 + this.rand() * 0.2);
              this.particles.push({
                x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.3, max: 0.3, heat: 0,
                colors: ELEMENT_COLOR[e.element], gravity: 0, drag: 3, ch: RING_CHARS[k % 3],
              });
            }
            // A hot core that barely moves: it lights the point of impact.
            this.spark(e.x, e.y, e.element, 2, 4, { max: 0.4, heat: 2.5, drag: 6 });
            this.shake = Math.max(this.shake, Math.min(1.2, e.damage / 18));
          }
          break;
        }
        case 'explode':
          this.spark(e.x, e.y, e.element, 70, e.radius * 5, { max: 0.7 });
          this.spark(e.x, e.y, e.element, 20, e.radius * 1.5, { max: 0.9, heat: 2 });
          this.shake = Math.max(this.shake, 0.8);
          break;
        case 'beam':
          this.flashes.push({ ...e, t: 0.28 });
          for (let k = 0; k < 40; k++) {
            const f = this.rand();
            this.spark(e.x1 + (e.x2 - e.x1) * f, e.y1 + (e.y2 - e.y1) * f, e.element, 1, 20, { max: 0.45 });
          }
          this.shake = Math.max(this.shake, 0.4);
          break;
        case 'reflect':
          this.spark(e.x, e.y, e.element, 25, 50, { max: 0.4 });
          this.texts.push({ x: e.x, y: e.y - 10, text: 'ОТРАЖЕНО', color: '#ffffff', t: 0.7 });
          break;
        case 'blockHit':
          this.spark(e.x, e.y, e.element, 8, 30, { max: 0.35 });
          break;
        case 'blockBreak': {
          const b = e.block;
          for (let k = 0; k < 40; k++) {
            const x = b.x + this.rand() * b.w;
            const y = b.y + this.rand() * b.h;
            this.particles.push({
              x, y, vx: (this.rand() - 0.5) * 50, vy: -this.rand() * 50, life: 0.9, max: 0.9, heat: 1,
              colors: ELEMENT_COLOR[b.element], gravity: 140, drag: 0.5, ch: b.element === 'ice' ? '*' : b.element === 'fire' ? '^' : '~',
            });
          }
          break;
        }
        case 'dash':
          for (let k = 0; k < 4; k++) {
            const f = k / 4;
            this.ghosts.push({ mage: e.mage, x: e.x1 + (e.x2 - e.x1) * f, y: e.y1 + (e.y2 - e.y1) * f, t: 0.18 + f * 0.12 });
          }
          break;
        case 'land':
        case 'jump':
          for (let k = 0; k < 10; k++) {
            this.particles.push({
              x: e.x + (this.rand() - 0.5) * 10, y: e.y - 0.5, vx: (this.rand() - 0.5) * 40, vy: -this.rand() * 15,
              life: 0.4, max: 0.4, heat: 0.5, colors: ['#bbbbbb', '#888888', '#555555', '#333333', '#222222'], gravity: 40, drag: 3,
            });
          }
          break;
        case 'projectileEnd':
          this.spark(e.x, e.y, e.element, 14, 30, { max: 0.4 });
          break;
        case 'death': {
          const m = s.mages[e.mage];
          const c = mageCenter(m);
          this.spark(c.x, c.y, 'lava', 60, 70, { max: 1.2 });
          this.shake = 1.5;
          break;
        }
        default:
          break;
      }
    }
  }

  /** Continuous emitters that follow the state: projectile trails, hover sparks, burning mages, lava bubbles. */
  emit(s: State, dt: number): void {
    for (const p of s.projectiles) {
      const n = p.spell.element === 'lightning' ? 3 : 2;
      for (let k = 0; k < n; k++) {
        const back = this.rand();
        this.particles.push({
          x: p.x - p.vx * dt * back, y: p.y - p.vy * dt * back,
          vx: -p.vx * 0.08 + (this.rand() - 0.5) * 12, vy: -p.vy * 0.08 + (this.rand() - 0.5) * 12,
          life: 0.35, max: 0.35, heat: 1.1, colors: ELEMENT_COLOR[p.spell.element],
          gravity: p.spell.element === 'fire' ? -40 : p.spell.element === 'ice' ? 30 : 0, drag: 1.5,
        });
      }
    }
    for (const m of s.mages) {
      if (m.hovering && this.rand() < 0.8) {
        this.particles.push({
          x: m.x + (this.rand() - 0.5) * 6, y: m.y, vx: (this.rand() - 0.5) * 10, vy: 30 + this.rand() * 20,
          life: 0.35, max: 0.35, heat: 0.9, colors: ['#ffffff', '#d8f0ff', '#9ad1ff', '#4f7cff', '#22398a'], gravity: 0, drag: 1,
        });
      }
      const c = mageCenter(m);
      if (m.burnT > 0 && this.rand() < 0.5) this.spark(c.x + (this.rand() - 0.5) * 8, c.y + (this.rand() - 0.5) * 20, 'fire', 1, 10, { max: 0.5, vy: -30 } as Partial<Particle>);
      if (m.slowT > 0 && this.rand() < 0.25) this.spark(c.x + (this.rand() - 0.5) * 8, c.y + (this.rand() - 0.5) * 20, 'ice', 1, 6, { max: 0.6, ch: '*' });
      if (m.shockT > 0 && this.rand() < 0.4) this.spark(c.x + (this.rand() - 0.5) * 8, c.y + (this.rand() - 0.5) * 20, 'lightning', 1, 25, { max: 0.15, ch: this.rand() < 0.5 ? '/' : '\\' });
      if (m.casting) {
        const spell = m.build.spells[m.casting.slot];
        const a = this.rand() * Math.PI * 2;
        const r = 12 - Math.min(10, m.casting.t * 16);
        this.particles.push({
          x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r, vx: -Math.cos(a) * 20, vy: -Math.sin(a) * 20,
          life: 0.25, max: 0.25, heat: 1, colors: ELEMENT_COLOR[spell.element], gravity: 0, drag: 0,
        });
      }
    }
    for (const l of s.lingering) {
      if (this.rand() < 0.6) {
        this.particles.push({
          x: l.x + (this.rand() - 0.5) * l.radius * 1.6, y: l.y + (this.rand() - 0.5) * l.radius * 0.8,
          vx: 0, vy: l.element === 'fire' ? -20 : -5, life: 0.5, max: 0.5, heat: 0.8, colors: ELEMENT_COLOR[l.element], gravity: 0, drag: 0,
        });
      }
    }
    // Lava bubbles and embers.
    for (let k = 0; k < 3; k++) {
      if (this.rand() < 0.5) {
        this.particles.push({
          x: this.rand() * 240, y: s.lavaY + 1, vx: (this.rand() - 0.5) * 8, vy: -20 - this.rand() * 50,
          life: 0.8, max: 0.8, heat: 1, colors: ELEMENT_COLOR.lava, gravity: 60, drag: 0.5,
        });
      }
    }
  }

  update(dt: number): void {
    for (const p of this.particles) {
      p.life -= dt;
      p.vy += p.gravity * dt;
      const d = Math.max(0, 1 - p.drag * dt);
      p.vx *= d;
      p.vy *= d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    if (this.particles.length > 4000) this.particles.splice(0, this.particles.length - 4000);
    for (const f of this.flashes) f.t -= dt;
    this.flashes = this.flashes.filter((f) => f.t > 0);
    for (const t of this.texts) { t.t -= dt; t.y -= 14 * dt; }
    this.texts = this.texts.filter((t) => t.t > 0);
    for (const g of this.ghosts) g.t -= dt;
    this.ghosts = this.ghosts.filter((g) => g.t > 0);
    this.shake = Math.max(0, this.shake - dt * 4);
  }
}
