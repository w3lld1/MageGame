// Client-only visual effects: particles, beam flashes, damage numbers, dash ghosts and screen shake.
// They are fed by the GameEvents of the rules and never change the game.
import { ARENA, type Element } from '../rules/data.ts';
import { ELEMENT_COLOR } from './look.ts';
import { mageCenter, type Denial, type GameEvent, type ShotEnd, type State } from '../rules/sim.ts';

export interface Particle {
  x: number; // world units
  y: number;
  /** Depth: towards the viewer from the battle plane. */
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  heat: number; // brightness and size at full life
  colors: string[];
  gravity: number;
  drag: number;
  /** A solid lit splinter instead of a glowing spark. */
  shard?: boolean;
}

export interface Flash {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  element: Element;
  /** What the beam ended on. */
  on: ShotEnd;
  t: number;
}

/** An expanding ring of a hit or an explosion. */
export interface Wave {
  x: number;
  y: number;
  /** Final radius, wu. */
  radius: number;
  element: Element | 'lava';
  t: number;
  max: number;
}

export interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  t: number;
  /** A note in small letters: why nothing happened, or damage over time. */
  small?: boolean;
  /** Whose shot or spell a note is about. */
  mage?: number;
}

/** A spell slot whose press did nothing: the HUD shakes it for `t` more seconds. */
export interface Denied { mage: number; slot: number; t: number }

/** Why a spell did not fire. Read with `noteOf`: online the reason comes from the other browser. */
const DENIAL: Record<Denial, string> = { cooldown: 'перезарядка', mana: 'мало маны', busy: 'идёт другое заклинание', place: 'здесь не поставить' };
/** Where a shot without damage went. */
const SHOT: Partial<Record<ShotEnd, string>> = { block: 'в блок', wall: 'в камень', dodge: 'уворот', air: 'мимо' };
const noteOf = (notes: Partial<Record<string, string>>, key: string): string | undefined => (Object.hasOwn(notes, key) ? notes[key] : undefined);
const NOTE_COLOR = '#dfe6f5';
/** Which mages are played on this computer. */
export function mineOf(mode: 'bot' | 'hotseat' | 'demo' | 'online', role?: 'host' | 'guest'): [boolean, boolean] {
  if (mode === 'online') return [role === 'host', role === 'guest'];
  return [mode !== 'demo', mode === 'hotseat'];
}
/** Burning and lava hurt a little every step: their damage is shown in portions of this size. */
const PORTION = { burn: 3, lava: 10 } as const;

export interface Ghost {
  mage: number;
  x: number;
  y: number;
  t: number;
}

export class Fx {
  particles: Particle[] = [];
  flashes: Flash[] = [];
  waves: Wave[] = [];
  texts: FloatText[] = [];
  ghosts: Ghost[] = [];
  denied: Denied[] = [];
  shake = 0;
  private seed = 12345;
  /** Damage over time not shown yet, by mage and element. */
  private ticking = new Map<string, number>();

  /** Whose misses and refused spells to explain: the mages played on this computer. */
  private readonly mine: readonly boolean[];

  constructor(mine: readonly boolean[] = [false, false]) {
    this.mine = mine;
  }

  rand(): number {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }

  /** A random number in -span / 2 .. span / 2: depth and sideways speed. */
  private depth(span: number): number {
    return (this.rand() - 0.5) * span;
  }

  private wave(x: number, y: number, radius: number, element: Wave['element'], max: number): void {
    this.waves.push({ x, y, radius, element, t: max, max });
  }

  spark(x: number, y: number, element: Element | 'lava', n: number, speed: number, opts: Partial<Particle> = {}): void {
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2;
      const v = speed * (0.3 + this.rand() * 0.7);
      // A direction on a sphere, so a burst is a ball and not a disc.
      const out = this.rand() * 2 - 1;
      const flat = Math.sqrt(1 - out * out * 0.7);
      const life = (opts.max ?? 0.6) * (0.5 + this.rand() * 0.8);
      this.particles.push({
        x, y, z: 0, vx: Math.cos(a) * v * flat, vy: Math.sin(a) * v * flat, vz: out * v * 0.8, life, max: life, heat: 1.2, colors: ELEMENT_COLOR[element],
        gravity: element === 'fire' || element === 'lava' ? -25 : element === 'ice' ? 60 : 0, drag: 2.5, ...opts,
        ...(opts.max ? { life, max: life } : {}),
      });
    }
  }

  /** A shot of `owner` ended: says where it went when it hurt nobody. */
  private shotNote(e: { owner: number; on: ShotEnd }, x: number, y: number, events: readonly GameEvent[]): void {
    const text = noteOf(SHOT, e.on);
    if (!this.mine[e.owner] || !text) return;
    // The blast at the end of a shot may still hurt; the two halves of a split shot need one note.
    if (events.some((h) => h.type === 'hit' && h.mage !== e.owner && h.damage >= 1)) return;
    if (this.texts.some((t) => t.mage === e.owner && t.text === text && t.t > 0.75)) return;
    this.texts.push({ x, y: y - 6, text, color: NOTE_COLOR, t: 0.9, small: true, mage: e.owner });
  }

  /** Feeds the events of one tick. */
  consume(events: GameEvent[], s: State): void {
    for (const e of events) {
      switch (e.type) {
        case 'hit': {
          if (e.damage >= 1) {
            this.texts.push({ x: e.x, y: e.y - 18, text: `-${Math.round(e.damage)}`, color: ELEMENT_COLOR[e.element][1], t: 0.9 });
            this.spark(e.x, e.y, e.element, Math.min(60, Math.round(10 + e.damage * 2.5)), 110);
            this.wave(e.x, e.y, 12, e.element, 0.3);
            // A hot core that barely moves: it lights the point of impact.
            this.spark(e.x, e.y, e.element, 2, 4, { max: 0.4, heat: 2.5, drag: 6 });
            this.shake = Math.max(this.shake, Math.min(1.2, e.damage / 18));
          } else if (e.damage > 0) {
            const key = `${e.mage} ${e.element}`;
            const sum = (this.ticking.get(key) ?? 0) + e.damage;
            const full = sum >= (e.element === 'lava' ? PORTION.lava : PORTION.burn);
            this.ticking.set(key, full ? 0 : sum);
            if (full) this.texts.push({ x: e.x, y: e.y - 18, text: `-${Math.round(sum)}`, color: ELEMENT_COLOR[e.element][2], t: 0.8, small: true });
          }
          break;
        }
        case 'explode':
          this.spark(e.x, e.y, e.element, 40, e.radius * 5, { max: 0.6 });
          this.spark(e.x, e.y, e.element, 10, e.radius * 1.5, { max: 0.9, heat: 2 });
          this.wave(e.x, e.y, e.radius * 1.25, e.element, 0.45);
          this.shake = Math.max(this.shake, 0.8);
          break;
        case 'beam':
          this.flashes.push({ ...e, t: 0.28 });
          for (let k = 0; k < 24; k++) {
            const f = this.rand();
            this.spark(e.x1 + (e.x2 - e.x1) * f, e.y1 + (e.y2 - e.y1) * f, e.element, 1, 20, { max: 0.45 });
          }
          this.shotNote(e, e.x2, e.y2, events);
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
              x, y, z: this.depth(10), vx: (this.rand() - 0.5) * 50, vy: -this.rand() * 50, vz: this.depth(50), life: 0.9, max: 0.9, heat: 1,
              colors: ELEMENT_COLOR[b.element], gravity: 140, drag: 0.5, shard: k % 3 !== 0,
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
              x: e.x + (this.rand() - 0.5) * 10, y: e.y - 0.5, z: this.depth(8), vx: (this.rand() - 0.5) * 40, vy: -this.rand() * 15, vz: this.depth(30),
              life: 0.4, max: 0.4, heat: 0.5, colors: ['#bbbbbb', '#888888', '#555555', '#333333', '#222222'], gravity: 40, drag: 3,
            });
          }
          break;
        case 'projectileEnd':
          // A shot that hurt nobody ends small, so a hit stands out.
          this.spark(e.x, e.y, e.element, e.on === 'mage' ? 14 : 6, 30, { max: 0.4 });
          this.shotNote(e, e.x, e.y, events);
          break;
        case 'fizzle': {
          const text = noteOf(DENIAL, e.why);
          const m = s.mages[e.mage];
          if (!this.mine[e.mage] || !text || !m) break;
          const c = mageCenter(m);
          // One reason at a time: hammering a key must not pile them up.
          this.texts = this.texts.filter((t) => t.mage !== e.mage || !Object.values(DENIAL).includes(t.text));
          this.texts.push({ x: c.x, y: c.y - 20, text, color: NOTE_COLOR, t: 0.9, small: true, mage: e.mage });
          this.denied = [...this.denied.filter((d) => d.mage !== e.mage || d.slot !== e.slot), { mage: e.mage, slot: e.slot, t: 0.35 }];
          break;
        }
        case 'round':
          this.ticking.clear();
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
          x: p.x - p.vx * dt * back, y: p.y - p.vy * dt * back, z: this.depth(2), vz: this.depth(12),
          vx: -p.vx * 0.08 + (this.rand() - 0.5) * 12, vy: -p.vy * 0.08 + (this.rand() - 0.5) * 12,
          life: 0.35, max: 0.35, heat: 1.1, colors: ELEMENT_COLOR[p.spell.element],
          gravity: p.spell.element === 'fire' ? -40 : p.spell.element === 'ice' ? 30 : 0, drag: 1.5,
        });
      }
    }
    for (const m of s.mages) {
      if (m.hovering && this.rand() < 0.8) {
        this.particles.push({
          x: m.x + (this.rand() - 0.5) * 6, y: m.y, z: this.depth(5), vz: this.depth(10), vx: (this.rand() - 0.5) * 10, vy: 30 + this.rand() * 20,
          life: 0.35, max: 0.35, heat: 0.9, colors: ['#ffffff', '#d8f0ff', '#9ad1ff', '#4f7cff', '#22398a'], gravity: 0, drag: 1,
        });
      }
      const c = mageCenter(m);
      if (m.burnT > 0 && this.rand() < 0.5) this.spark(c.x + (this.rand() - 0.5) * 8, c.y + (this.rand() - 0.5) * 20, 'fire', 1, 10, { max: 0.5, vy: -30, z: this.depth(6) });
      if (m.slowT > 0 && this.rand() < 0.25) this.spark(c.x + (this.rand() - 0.5) * 8, c.y + (this.rand() - 0.5) * 20, 'ice', 1, 6, { max: 0.6, z: this.depth(6) });
      if (m.shockT > 0 && this.rand() < 0.4) this.spark(c.x + (this.rand() - 0.5) * 8, c.y + (this.rand() - 0.5) * 20, 'lightning', 1, 25, { max: 0.15, z: this.depth(6) });
      if (m.casting) {
        const spell = m.build.spells[m.casting.slot];
        const a = this.rand() * Math.PI * 2;
        const r = 12 - Math.min(10, m.casting.t * 16);
        this.particles.push({
          x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r, z: 4, vz: 0, vx: -Math.cos(a) * 20, vy: -Math.sin(a) * 20,
          life: 0.25, max: 0.25, heat: 1, colors: ELEMENT_COLOR[spell.element], gravity: 0, drag: 0,
        });
      }
    }
    for (const l of s.lingering) {
      if (this.rand() < 0.6) {
        this.particles.push({
          x: l.x + (this.rand() - 0.5) * l.radius * 1.6, y: l.y + (this.rand() - 0.5) * l.radius * 0.8, z: this.depth(10), vz: 0,
          vx: 0, vy: l.element === 'fire' ? -20 : -5, life: 0.5, max: 0.5, heat: 0.8, colors: ELEMENT_COLOR[l.element], gravity: 0, drag: 0,
        });
      }
    }
    // Lava bubbles and embers.
    for (let k = 0; k < 3; k++) {
      if (this.rand() < 0.5) {
        this.particles.push({
          x: this.rand() * ARENA.w, y: s.lavaY + 1, z: this.rand() * 50 - 40, vz: 0, vx: (this.rand() - 0.5) * 8, vy: -20 - this.rand() * 50,
          life: 1.4, max: 1.4, heat: 1, colors: ELEMENT_COLOR.lava, gravity: 30, drag: 0.5,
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
      p.vz *= d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    if (this.particles.length > 4000) this.particles.splice(0, this.particles.length - 4000);
    for (const f of this.flashes) f.t -= dt;
    this.flashes = this.flashes.filter((f) => f.t > 0);
    for (const w of this.waves) w.t -= dt;
    this.waves = this.waves.filter((w) => w.t > 0);
    for (const t of this.texts) { t.t -= dt; t.y -= 14 * dt; }
    this.texts = this.texts.filter((t) => t.t > 0);
    for (const d of this.denied) d.t -= dt;
    this.denied = this.denied.filter((d) => d.t > 0);
    for (const g of this.ghosts) g.t -= dt;
    this.ghosts = this.ghosts.filter((g) => g.t > 0);
    this.shake = Math.max(0, this.shake - dt * 4);
  }
}
