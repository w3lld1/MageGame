// Builds each frame of the game state as character cells: arena, lava, spells, mages, effects and the HUD.
import { arenaOf } from '../rules/arena.ts';
import { ARENA, BEAM, MAGE, ROUND, SHIELD, type Element, type Form } from '../rules/data.ts';
import { mageCenter, type Mage, type State } from '../rules/sim.ts';
import { spellCost, NAMES } from '../rules/spell.ts';
import { ELEMENT_COLOR, type Fx } from './fx.ts';
import { Cells } from './cells.ts';
import { CELL_ASPECT, CELL_WU, follow, newCamera, toCell, type Screen, type View } from './camera.ts';
import { HAND, SPRITE_H, SPRITE_W, mageFrame, mirror, staffChars, type Pose, type Role } from './sprites.ts';

export interface Palette {
  name: string;
  roles: Record<Role, string>;
  ui: string;
}

const BASE_ROLES = { skin: '#f1c9a5', beard: '#e6e6e6', eye: '#ffffff', boot: '#7a6350', glow: '#9ad1ff', accent: '#ffd166', trim: '#ffd166' };
export const PALETTES: Palette[] = [
  { name: 'Изумрудный', ui: '#5fe39a', roles: { ...BASE_ROLES, hat: '#3fbf7f', robe: '#2f9e66', cloak: '#1d6b45' } },
  { name: 'Багровый', ui: '#ff6b7d', roles: { ...BASE_ROLES, hat: '#e0485a', robe: '#b8384a', cloak: '#7a2030' } },
];

interface Anim {
  runPhase: number;
  lastX: number;
  blinkT: number;
  deadT: number;
  /** Time left of the landing squash, and whether the mage was in the air last frame. */
  landT: number;
  wasAir: boolean;
}

/** The form a mage's cast pose shows: the spell being charged, else the last one cast (a block raises no cast event). */
export function castFormOf(m: Mage): Form | undefined {
  return m.casting ? m.build.spells[m.casting.slot].form : m.lastCastForm ?? undefined;
}

/** Which pose a mage is drawn in. `landT` is the time left of the landing squash. */
export function poseOf(m: Mage, landT: number): Pose {
  if (m.hp <= 0) return 'dead';
  if (m.hurtT > 0.1) return 'hurt';
  const castingNow = m.casting || m.castFlash < 0.25;
  if (castingNow) {
    const c = mageCenter(m);
    const up = m.aimY < c.y - 25 && Math.abs(m.aimX - c.x) < Math.abs(m.aimY - c.y);
    return up ? 'castUp' : 'cast';
  }
  // Only a dash makes a mage invulnerable (rules, dash()); another source would need its own pose.
  if (m.invulnT > 0) return 'dash';
  if (!m.grounded && m.wallDir !== 0) return 'wall';
  if (m.hovering) return 'hover';
  if (!m.grounded) return m.vy < 0 ? 'jump' : 'fall';
  if (Math.abs(m.vx) > 4) return 'run';
  if (landT > 0) return 'land';
  return 'idle';
}


/** Starts the landing squash when a living mage touches down; a respawn or a fall after death does not count. */
export function stepLanding(a: Pick<Anim, 'landT' | 'wasAir'>, m: Mage, dt: number): void {
  a.landT = m.grounded && a.wasAir ? 0.12 : Math.max(0, a.landT - dt);
  a.wasAir = !m.grounded && m.hp > 0;
}

export const BG = '#06070b';

/** Text the world layer may hold: it is strict ASCII, Russian goes to the HUD layer. */
const ASCII_TEXT = /^[\x20-\x7e]*$/;

/** Columns of the HUD layer; its cell is screen.w / HUD_COLS px wide, whatever the zoom. */
export const HUD_COLS = 120;

/** Size of the star field and the ruins in cells; they are drawn in view cells, without parallax, for now. */
const BACK = { cols: 240, rows: 70 } as const;

export type { Screen, View };

/** One frame as data: the world layer, the HUD layer (Russian allowed) and the screen shake in cells. The layers are
 * the scene's own buffers, reused by the next `draw`: present a frame before drawing the next one. */
export interface Frame {
  view: View;
  world: Cells;
  hud: Cells;
  hudCellW: number;
  shake: { x: number; y: number };
}

export class Scene {
  private anims: Anim[] = [0, 1].map(() => ({ runPhase: 0, lastX: 0, blinkT: 2, deadT: 0, landT: 0, wasAir: false }));
  private t = 0;
  private dt = 0;
  /** True when player 2 plays on the same keyboard (hotseat): the HUD then shows its keys. */
  p2Keyboard = false;
  private stars: { x: number; y: number; ch: string; c: string }[] = [];
  private ruins: string[] = [];

  /** The world layer of the frame being built, one cell per cell of the view. */
  private grid = new Cells(0, 0);
  private cam = newCamera();
  private view: View = { x: 0, y: 0, cols: 0, rows: 0, cellW: 1, cellH: 1 };
  private hudCells = new Cells(HUD_COLS, 0);
  private fx: Fx;
  /** Seed of the scene's own random numbers (shake, sparks, blinks): two scenes fed alike draw alike. */
  private seed = 1;

  constructor(fx: Fx) {
    this.fx = fx;
    let seed = 7;
    const r = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) {
      this.stars.push({ x: Math.floor(r() * BACK.cols), y: Math.floor(r() * 50), ch: r() < 0.8 ? '.' : r() < 0.5 ? '+' : '*', c: r() < 0.5 ? '#1c2233' : '#2a3148' });
    }
    // Distant ruined towers, very dim, for depth.
    const h = Array.from({ length: BACK.cols }, (_, x) => {
      const tower = Math.abs(((x * 37) % 53) - 26) < 4 ? 18 + ((x * 13) % 9) : 0;
      return Math.max(tower, Math.round(8 + 4 * Math.sin(x / 9) + 3 * Math.sin(x / 3.7)));
    });
    for (let y = 0; y < BACK.rows; y++) {
      let line = '';
      for (let x = 0; x < BACK.cols; x++) {
        const top = BACK.rows - 4 - h[x];
        line += y < top ? ' ' : y === top ? '_' : (x + y) % 7 === 0 ? '|' : (x * 3 + y) % 11 === 0 ? '#' : (x + 2 * y) % 3 === 0 ? '.' : ' ';
      }
      this.ruins.push(line);
    }
  }

  /** World x and y to (float) column and row of the view. */
  private cx(x: number): number {
    return toCell(this.view, x, 0).col;
  }

  private cy(y: number): number {
    return toCell(this.view, 0, y).row;
  }

  /** World x of column `col` of the view: patterns keyed on it stay put while the camera moves. */
  private wx(col: number): number {
    return this.view.x + col * CELL_WU.x;
  }

  private rand(): number {
    return (this.seed = (this.seed * 16807) % 2147483647) / 2147483647;
  }

  /** Builds one frame for a `screen` of CSS px. `labels` names the two players for the HUD. No DOM, no Math.random. */
  draw(s: State, dt: number, screen: Screen, labels: [string, string], palettes: [Palette, Palette], showAim: boolean[] = [true, true], paused = false): Frame {
    const view = follow(this.cam, s.mages, screen, dt);
    this.view = view;
    if (view.cols !== this.grid.cols || view.rows !== this.grid.rows) this.grid = new Cells(view.cols, view.rows);
    const g = this.grid;
    const hudCellW = screen.w / HUD_COLS;
    const hudCellH = hudCellW * CELL_ASPECT;
    // A zero-size window (a collapsed iframe) gives an empty HUD instead of an invalid array length.
    const hudRows = hudCellW > 0 ? Math.max(0, Math.floor(screen.h / hudCellH)) : 0;
    if (hudRows !== this.hudCells.rows) this.hudCells = new Cells(HUD_COLS, hudRows);
    this.t += dt;
    this.dt = dt;
    g.clear();
    this.hudCells.clear();
    this.background(s);
    this.lingering(s);
    this.zones(s);
    this.blocks(s);
    this.telegraphs(s);
    for (const gh of this.fx.ghosts) this.mage(s.mages[gh.mage], palettes[gh.mage], gh.t, gh.x, gh.y);
    for (const m of s.mages) this.mage(m, palettes[m.id], -1);
    this.shields(s);
    this.projectiles(s);
    this.flashes();
    for (const p of this.fx.particles) {
      const k = p.life / p.max;
      const color = p.colors[Math.min(p.colors.length - 1, Math.floor((1 - k) * p.colors.length))];
      if (p.ch) g.put(this.cx(p.x), this.cy(p.y), p.ch, color);
      else g.addLight(this.cx(p.x), this.cy(p.y), p.heat * k, color);
    }
    for (const t of this.fx.texts) {
      const col = this.cx(t.x);
      const row = this.cy(t.y);
      // The world layer is strict ASCII: a Russian text goes to the HUD layer at the same point of the screen.
      if (ASCII_TEXT.test(t.text)) g.text(Math.round(col - t.text.length / 2), Math.round(row), t.text, t.color);
      // A zero-size window has no HUD cell to divide by.
      else if (hudCellW > 0) this.hudCells.text(Math.round((col * view.cellW) / hudCellW - t.text.length / 2), Math.round((row * view.cellH) / hudCellH), t.text, t.color);
    }
    s.mages.forEach((m, i) => { if (showAim[i] && m.hp > 0 && s.phase === 'fight') this.crosshair(m, palettes[i]); });
    this.hud(s, labels, palettes);
    this.banner(s, labels);
    if (paused) this.box(['ПАУЗА', 'P — продолжить   Esc — меню']);
    g.resolve();
    const sh = this.fx.shake;
    const shake = { x: sh ? (this.rand() - 0.5) * sh : 0, y: sh ? (this.rand() - 0.5) * sh * 0.5 : 0 };
    return { view, world: g, hud: this.hudCells, hudCellW, shake };
  }

  private background(s: State): void {
    const g = this.grid;
    for (const st of this.stars) {
      const tw = (Math.sin(this.t * 1.3 + st.x * 0.7) + 1) / 2;
      g.put(st.x, st.y, tw > 0.85 && st.ch === '.' ? '+' : st.ch, st.c);
    }
    // The ruins stand on the bottom of the view.
    const off = this.view.rows - BACK.rows;
    for (let y = 0; y < BACK.rows; y++) {
      const line = this.ruins[y];
      for (let x = 0; x < BACK.cols; x++) if (line[x] !== ' ') g.put(x, y + off, line[x], '#0d1019');
    }
    // Platforms: a bright top edge and a rocky body that thins out at the bottom.
    for (const p of arenaOf(s).platforms) {
      const x0 = Math.round(this.cx(p.x));
      const x1 = Math.round(this.cx(p.x + p.w));
      const y0 = Math.round(this.cy(p.y));
      const y1 = Math.round(this.cy(p.y + p.h));
      const pillar = p.w < 8;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (pillar) {
            const edge = x === x0 || x === x1 - 1;
            g.put(x, y, edge ? '|' : ((y - y0) % 3 === 0 ? '=' : '#'), edge ? '#9aa3b5' : '#4a5163');
          } else if (y === y0) g.put(x, y, x === x0 ? '[' : x === x1 - 1 ? ']' : '=', '#b8c0d0');
          else g.put(x, y, (x - x0 + y - y0) % 4 === 0 ? '#' : ((x - x0) * 7 + y - y0) % 5 === 0 ? '%' : ':', '#4a5163');
        }
      }
      if (!pillar) {
        // Hanging rock under the platform.
        for (let x = x0 + 2; x < x1 - 2; x++) {
          const k = x - x0;
          const depth = Math.round(1.5 + Math.sin(k * 0.9) + Math.cos(k * 0.37) * 1.2);
          for (let d = 0; d < depth; d++) g.put(x, y1 + d, d === depth - 1 ? (k % 2 ? 'V' : 'v') : '%', d === depth - 1 ? '#2c3140' : '#3a4050');
        }
      }
    }
    // Lava.
    const ly = this.cy(s.lavaY);
    const top = Math.floor(ly);
    for (let y = Math.max(0, top); y < g.rows; y++) {
      const depth = y - ly;
      for (let x = 0; x < g.cols; x++) {
        const w = this.wx(x);
        const wave = Math.sin(w * 0.21 + this.t * 2.4) + Math.sin(w * 0.07 - this.t * 1.3);
        if (y === top) {
          if (wave > 0.6) g.put(x, y, '^', '#ffd66b');
          else if (wave > -0.4) g.put(x, y, '~', '#ffa53a');
          else g.put(x, y, '_', '#ff7a1a');
        } else {
          const n = Math.sin(w * 0.5 + (y - top) * 1.3 + this.t * 3) + wave * 0.5;
          const c = depth < 2 ? '#ff6a1a' : depth < 5 ? '#d8420f' : '#8a1e0a';
          g.put(x, y, n > 1 ? '%' : n > 0 ? '#' : n > -1 ? '=' : '~', c);
          g.setBg(x, y, depth < 3 ? '#2a0c04' : '#1a0602');
        }
      }
    }
    // Heat glow above the lava.
    for (let x = 0; x < g.cols; x += 1) {
      if (Math.sin(this.wx(x) * 1.7 + this.t * 5) > 0.7) g.addLight(x, top - 1, 0.25, '#ff7a1a');
    }
  }

  private blocks(s: State): void {
    const g = this.grid;
    for (const b of s.blocks) {
      const x0 = Math.round(this.cx(b.x));
      const x1 = Math.max(x0 + 1, Math.round(this.cx(b.x + b.w)));
      const y0 = Math.round(this.cy(b.y));
      const y1 = Math.max(y0 + 1, Math.round(this.cy(b.y + b.h)));
      const dmg = 1 - b.hp / b.maxHp;
      const col = ELEMENT_COLOR[b.element];
      const fading = b.life < 1.5 && Math.floor(this.t * 8) % 2 === 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const edge = y === y0 || y === y1 - 1 || x === x0 || x === x1 - 1;
          const crack = (((x - x0) * 13 + (y - y0) * 7) % 10) / 10 < dmg * 0.9;
          let ch: string;
          if (b.element === 'ice') ch = crack ? ((x - x0) % 2 ? '/' : '\\') : edge ? (y === y0 || y === y1 - 1 ? '=' : '[') : '#';
          else if (b.element === 'fire') ch = crack ? '.' : Math.sin((x - x0) * 2 + y - y0 + this.t * 12) > 0 ? '^' : '%';
          else ch = crack ? ' ' : Math.sin((x - x0) * 3 - (y - y0) * 2 + this.t * 20) > 0.3 ? '~' : '#';
          if (ch === ' ') continue;
          g.put(x, y, ch, fading ? col[4] : edge ? col[1] : col[2]);
        }
      }
      if (b.element !== 'ice') for (let k = 0; k < 2; k++) g.addLight(x0 + this.rand() * (x1 - x0), y0 - 1, 0.4, col[2]);
    }
  }

  private zones(s: State): void {
    const g = this.grid;
    for (const z of s.zones) {
      const armed = z.arm <= 0;
      const col = ELEMENT_COLOR[z.spell.element];
      const pulse = armed ? (Math.sin(this.t * 14) + 1) / 2 : 0;
      const n = 28;
      const spin = this.t * (armed ? 3 : 1);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + spin;
        const x = z.x + Math.cos(a) * z.radius;
        const y = z.y + Math.sin(a) * z.radius;
        if (!armed && k % 2) continue;
        g.put(this.cx(x), this.cy(y), k % 4 === 0 ? '+' : '.', armed ? (pulse > 0.5 ? col[1] : col[2]) : col[3]);
      }
      const rune = ['<*>', '{o}', '[#]'][Math.floor(this.t * 6) % 3];
      g.text(Math.round(this.cx(z.x)) - 1, Math.round(this.cy(z.y)), rune, armed ? col[0] : col[2]);
      if (z.fuse < 0.8) g.addLight(this.cx(z.x), this.cy(z.y), 2, col[1]);
    }
  }

  private lingering(s: State): void {
    for (const l of s.lingering) {
      const col = ELEMENT_COLOR[l.element];
      for (let x = -l.radius; x <= l.radius; x += CELL_WU.x) {
        const k = Math.sin((x + this.t * 20) * 0.8);
        this.grid.addLight(this.cx(l.x + x), this.cy(l.y + l.radius * 0.4), 0.3 + 0.3 * k, col[2]);
      }
    }
  }

  private telegraphs(s: State): void {
    const g = this.grid;
    for (const m of s.mages) {
      const c = m.casting;
      if (!c || m.hp <= 0) continue;
      const spell = m.build.spells[c.slot];
      if (spell.form !== 'beam') continue;
      const cc = mageCenter(m);
      const dir = Math.atan2(c.aimY - cc.y, c.aimX - cc.x);
      const k = Math.min(1, c.t / Math.max(0.05, c.need));
      const col = ELEMENT_COLOR[spell.element];
      for (let d = 6; d < BEAM.range; d += 1) {
        const x = cc.x + Math.cos(dir) * d;
        const y = cc.y + Math.sin(dir) * d;
        if (x < 0 || x > ARENA.w || y < 0 || y > ARENA.h) break;
        const on = (Math.floor(d / CELL_WU.x) + Math.floor(this.t * 30)) % 4 < 1 + k * 3;
        if (on) g.put(this.cx(x), this.cy(y), k >= 1 ? '-' : '.', k >= 1 ? col[1] : col[3]);
      }
    }
  }

  private flashes(): void {
    for (const f of this.fx.flashes) {
      const col = ELEMENT_COLOR[f.element];
      const len = Math.hypot(f.x2 - f.x1, f.y2 - f.y1);
      const dx = (f.x2 - f.x1) / len;
      const dy = (f.y2 - f.y1) / len;
      const k = f.t / 0.28;
      for (let d = 0; d < len; d += 0.7) {
        const x = f.x1 + dx * d;
        const y = f.y1 + dy * d;
        const jag = f.element === 'lightning' ? Math.sin((d / CELL_WU.x) * 1.7 + this.t * 60) * 1.5 : 0;
        const c = this.cx(x);
        const r = this.cy(y + jag);
        this.grid.put(c, r, Math.abs(dy) > 0.7 ? '|' : '=', k > 0.5 ? col[0] : col[1]);
        this.grid.addLight(c, r - 1, 0.8 * k, col[2]);
        this.grid.addLight(c, r + 1, 0.8 * k, col[2]);
      }
    }
  }

  private shields(s: State): void {
    for (const m of s.mages) {
      if (m.shieldT <= 0 || !m.shieldSpell || m.hp <= 0) continue;
      const c = mageCenter(m);
      const col = ELEMENT_COLOR[m.shieldSpell.element];
      for (let k = 0; k < 40; k++) {
        const a = (k / 40) * Math.PI * 2 + this.t * 4;
        const x = c.x + Math.cos(a) * SHIELD.radius * 0.8;
        const y = c.y + Math.sin(a) * SHIELD.radius;
        this.grid.put(this.cx(x), this.cy(y), Math.abs(Math.cos(a)) > 0.7 ? (Math.cos(a) > 0 ? ')' : '(') : Math.sin(a) > 0 ? '_' : '-', col[k % 3]);
      }
    }
  }

  private projectiles(s: State): void {
    for (const p of s.projectiles) {
      const col = ELEMENT_COLOR[p.spell.element];
      const ch = p.spell.element === 'fire' ? '@' : p.spell.element === 'ice' ? '*' : '%';
      const c = this.cx(p.x);
      const r = this.cy(p.y);
      this.grid.put(c, r, ch, col[0]);
      this.grid.addLight(c + 1, r, 0.5, col[1]);
      this.grid.addLight(c - 1, r, 0.5, col[1]);
    }
  }

  /** Draws a mage, or a fading dash ghost of it when `ghost` >= 0. */
  private mage(m: Mage, pal: Palette, ghost: number, gx?: number, gy?: number): void {
    const g = this.grid;
    const a = this.anims[m.id];
    const x = gx ?? m.x;
    const y = gy ?? m.y;
    if (ghost < 0) {
      a.runPhase += Math.abs(m.x - a.lastX) / 2.2;
      a.lastX = m.x;
      a.blinkT -= this.dt;
      if (a.blinkT < -0.12) a.blinkT = 2 + this.rand() * 3;
      a.deadT = m.hp <= 0 ? a.deadT + this.dt : 0;
      stepLanding(a, m, this.dt);
    }
    const pose = ghost >= 0 ? 'run' : poseOf(m, a.landT);
    const frameNo = pose === 'run' ? a.runPhase : pose === 'dead' ? a.deadT * 10 : this.t * 6;
    let frame = mageFrame({ pose, frame: frameNo, blink: a.blinkT < 0, form: castFormOf(m) });
    if (m.facing < 0) frame = mirror(frame);
    const left = Math.round(this.cx(x) - SPRITE_W / 2);
    const top = Math.round(this.cy(y)) - SPRITE_H;
    const flashWhite = m.hurtT > 0.15 && Math.floor(this.t * 30) % 2 === 0;
    const blinkInv = m.invulnT > 0 && ghost < 0;
    for (let r = 0; r < SPRITE_H; r++) {
      for (let c = 0; c < SPRITE_W; c++) {
        const cell = frame[r][c];
        if (!cell) continue;
        let color = pal.roles[cell.role];
        if (ghost >= 0) color = ghost > 0.15 ? pal.roles.cloak : '#1c2a3a';
        else if (flashWhite) color = '#ffffff';
        else if (blinkInv) color = pal.roles.glow;
        else if (m.slowT > 0 && (cell.role === 'robe' || cell.role === 'hat')) color = '#9fdcff';
        g.put(left + c, top + r, cell.ch, color);
      }
    }
    if (ghost >= 0 || m.hp <= 0) return;
    // Staff: from the front hand, pointing at the aim while casting, upright otherwise.
    const c = mageCenter(m);
    // The staff kicks back a cell for a moment right after a cast.
    // Anchored to the sprite's own rounded corner, so the staff stays on the hand; it ignores the idle and run bob.
    const kick = m.castFlash < 0.08 ? 1 : 0;
    const handX = m.facing > 0 ? left + HAND.col - kick : left + SPRITE_W - 1 - HAND.col + kick;
    const handRow = top + HAND.row;
    const casting = m.casting || m.castFlash < 0.3;
    const aimA = Math.atan2(this.cy(m.aimY) - this.cy(c.y), this.cx(m.aimX) - this.cx(c.x));
    const angle = casting ? aimA : m.facing > 0 ? -Math.PI / 2 + 0.25 : -Math.PI / 2 - 0.25;
    const len = 5;
    let tipX = handX;
    let tipY = handRow;
    for (let d = -2; d <= len; d++) {
      tipX = handX + Math.cos(angle) * d;
      tipY = handRow + Math.sin(angle) * d;
      if (d < len) g.put(tipX, tipY, staffChars(angle), '#a07850');
    }
    const spell = m.casting ? m.build.spells[m.casting.slot] : null;
    const orbEl: Element | null = spell ? spell.element : null;
    const orbCol = orbEl ? ELEMENT_COLOR[orbEl][1] : pal.roles.accent;
    g.put(tipX, tipY, '@', orbCol);
    g.addLight(tipX + 1, tipY, 0.35 + (spell ? 0.6 : 0), orbCol);
    g.addLight(tipX - 1, tipY, 0.35 + (spell ? 0.6 : 0), orbCol);
    g.addLight(tipX, tipY - 1, 0.25, orbCol);
  }

  private crosshair(m: Mage, pal: Palette): void {
    const x = this.cx(m.aimX);
    const y = this.cy(m.aimY);
    this.grid.put(x - 2, y, '-', pal.ui);
    this.grid.put(x + 2, y, '-', pal.ui);
    this.grid.put(x, y - 1, '|', pal.ui);
    this.grid.put(x, y + 1, '|', pal.ui);
    this.grid.put(x, y, '+', '#ffffff');
  }

  private bar(x: number, y: number, w: number, v: number, max: number, color: string, label: string, rtl: boolean): void {
    const filled = Math.round((v / max) * w);
    let s = '';
    for (let i = 0; i < w; i++) {
      const on = rtl ? i >= w - filled : i < filled;
      s += on ? '|' : '.';
    }
    const txt = rtl ? `[${s}] ${label}` : `${label} [${s}]`;
    const g = this.hudCells;
    for (let i = 0; i < txt.length; i++) {
      const ch = txt[i];
      const inBar = rtl ? i > 0 && i <= w : i > label.length + 1 && i <= label.length + 1 + w;
      g.put(x + i, y, ch, inBar ? (ch === '|' ? color : '#2a3040') : '#8890a0');
    }
  }

  private hud(s: State, labels: [string, string], pals: [Palette, Palette]): void {
    const g = this.hudCells;
    s.mages.forEach((m, i) => {
      const rtl = i === 1;
      const x = rtl ? g.cols - 2 - 45 : 2;
      const pal = pals[i];
      const name = `${labels[i]} · ${m.build.name}`;
      g.text(rtl ? g.cols - 2 - name.length : 2, 1, name, pal.ui);
      this.bar(x, 2, 34, m.hp, MAGE.hp, m.hp > 30 ? '#ff5d5d' : '#ff2020', 'ЖИЗНЬ', rtl);
      this.bar(x, 3, 34, m.mana, MAGE.mana, '#5da9ff', 'МАНА ', rtl);
      this.bar(x, 4, 34, m.stamina, MAGE.stamina, '#e0e070', 'СИЛЫ ', rtl);
      const pips = 'o'.repeat(m.dashCharges) + '.'.repeat(Math.max(0, (m.build.movement === 'dash3' ? 3 : 2) - m.dashCharges));
      const dashTxt = `РЫВОК ${pips}`;
      g.text(rtl ? g.cols - 2 - dashTxt.length : 2, 5, dashTxt, '#c0c8d8');
      // Spell slots, two rows of two: a side of the HUD stays within 58 columns.
      const keys = i === 1 && this.p2Keyboard ? [',', '.', '/', "'"] : ['ЛКМ', 'ПКМ', 'Q', 'E'];
      m.build.spells.forEach((sp, k) => {
        const cd = m.cooldowns[k];
        const cost = spellCost(sp);
        const ready = cd <= 0 && m.mana >= cost.mana;
        const short = `${keys[k]}:${NAMES.form[sp.form]}`;
        const el = ELEMENT_COLOR[sp.element];
        const tag = cd > 0 ? `${short} ${cd.toFixed(1)}` : short;
        const sx = rtl ? g.cols - 2 - (2 - (k % 2)) * 18 : 2 + (k % 2) * 18;
        g.text(sx, 6 + Math.floor(k / 2), tag.padEnd(17).slice(0, 17), ready ? el[1] : el[4]);
      });
    });
    const left = Math.max(0, ROUND.length - s.time);
    const clock = `${Math.ceil(left)}`.padStart(2, '0');
    const score = `${s.wins[0]}  РАУНД ${s.round}  ${s.wins[1]}`;
    g.text(Math.round(g.cols / 2 - score.length / 2), 1, score, '#c0c8d8');
    g.text(g.cols / 2 - 1, 3, clock, s.time > ROUND.lavaStart ? (Math.floor(this.t * 4) % 2 ? '#ff6a1a' : '#ffd66b') : '#ffffff');
    if (s.time > ROUND.lavaStart - 3 && s.time < ROUND.lavaStart + 2 && s.phase === 'fight') {
      const warn = '!! ЛАВА ПОДНИМАЕТСЯ !!';
      g.text(Math.round(g.cols / 2 - warn.length / 2), 5, warn, Math.floor(this.t * 6) % 2 ? '#ff6a1a' : '#ffd66b');
    }
  }

  private banner(s: State, labels: [string, string]): void {
    let text = '';
    let sub = '';
    if (s.phase === 'intro') { text = `РАУНД ${s.round} · ${arenaOf(s).name}`; sub = s.phaseT > ROUND.introTime * 0.6 ? 'БОЙ!' : 'приготовьтесь'; }
    else if (s.phase === 'outro' || s.phase === 'over') {
      text = s.roundWinner === null ? 'НИЧЬЯ' : `РАУНД: ${labels[s.roundWinner]}`;
      if (s.matchWinner !== null) text = `ПОБЕДА: ${labels[s.matchWinner]}`;
      else if (s.matchOver) text = 'МАТЧ: НИЧЬЯ';
      if (s.phase === 'over') sub = 'R — реванш   B — сменить билд   Esc — меню';
    }
    if (text) this.box([text, sub]);
  }

  private box([text, sub]: string[]): void {
    const g = this.hudCells;
    const w = Math.max(text.length, sub.length) + 8;
    const x0 = Math.round(g.cols / 2 - w / 2);
    const y0 = Math.round(g.rows * 0.4);
    for (let y = 0; y < 5; y++) {
      const line = y === 0 || y === 4 ? `+${'-'.repeat(w - 2)}+` : `|${' '.repeat(w - 2)}|`;
      g.textSolid(x0, y0 + y, line, '#c0c8d8', '#0b0d14');
    }
    g.textSolid(Math.round(g.cols / 2 - text.length / 2), y0 + 1, text, '#ffffff', '#0b0d14');
    if (sub) g.textSolid(Math.round(g.cols / 2 - sub.length / 2), y0 + 3, sub, '#ffd166', '#0b0d14');
  }
}
