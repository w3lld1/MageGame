// Spells and effects in 3D: projectiles, beams, zones, blocks, shields, sparks. Glowing parts go to the shared point
// and ribbon buffers; solid parts are meshes. No DOM.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ARENA, BEAM, ELEMENTS, SHIELD, ZONE, type Element } from '../../rules/data.ts';
import { chargeOf, mageCenter, zoneSpots, type Block, type State } from '../../rules/sim.ts';
import type { Fx } from '../fx.ts';
import { ELEMENT_COLOR, PALETTES, type Palette } from '../look.ts';
import { crackTexture, grainTexture, planarUv, up } from './arena3d.ts';
import { linear, type Points, type Ribbons } from './batches.ts';
import { ghostGeometry, type Mage3D } from './mage3d.ts';
import { shieldMaterial } from './shaders.ts';

/** A light that wants to shine this frame; the strongest ones get a real light. */
export interface Glow { x: number; y: number; z: number; color: string; power: number }

const CORES_MAX = 48;
const SHARDS_MAX = 400;
const GHOSTS_MAX = 8;
/** Depth of a block, wu. */
const BLOCK_DEPTH = 11;

/** The colours of a mage; an id from a broken snapshot reads as the first one. */
const paletteOf = (id: number): Palette => PALETTES[id === 1 ? 1 : 0];
/** The ring of a zone: the deep colour of the robe, since a light one glows white. */
const ownerColor = (id: number): string => paletteOf(id).robe;

interface BlockMesh { group: THREE.Group; material: THREE.MeshStandardMaterial; seen: number }

export class Spells3D {
  readonly group = new THREE.Group();
  private points: Points;
  private ribbons: Ribbons;
  private rand: () => number;
  private cores: Record<Element, THREE.InstancedMesh>;
  private shards: THREE.InstancedMesh;
  private shields: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
  private ghosts: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private blocks = new Map<number, BlockMesh>();
  /** Materials of gone blocks, for the next ones: a new material may compile its shader again in the middle of a fight. */
  private spare: Record<'ice' | 'hot', THREE.MeshStandardMaterial[]> = { ice: [], hot: [] };
  private lastT = 0;
  private frame = 0;
  private o = new THREE.Object3D();

  constructor(points: Points, ribbons: Ribbons, rand: () => number) {
    this.points = points;
    this.ribbons = ribbons;
    this.rand = rand;
    const core = (g: THREE.BufferGeometry, e: Element): THREE.InstancedMesh =>
      this.instanced(g, new THREE.MeshBasicMaterial({ color: linear(ELEMENT_COLOR[e][1]).clone().multiplyScalar(1.6) }), CORES_MAX);
    this.cores = {
      fire: core(new THREE.IcosahedronGeometry(1.15, 2), 'fire'),
      ice: core(new THREE.OctahedronGeometry(1).scale(0.75, 0.75, 2.6), 'ice'),
      lightning: core(new THREE.IcosahedronGeometry(0.95, 0), 'lightning'),
    };
    this.shards = this.instanced(new THREE.TetrahedronGeometry(0.75), new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.1 }), SHARDS_MAX);
    this.shields = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 6), shieldMaterial());
      m.visible = false;
      m.renderOrder = 3;
      this.group.add(m);
      return m;
    });
    const ghost = ghostGeometry();
    for (let k = 0; k < GHOSTS_MAX; k++) {
      const m = new THREE.Mesh(ghost, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.ghosts.push(m);
      this.group.add(m);
    }
  }

  private instanced(g: THREE.BufferGeometry, m: THREE.Material, n: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(g, m, n);
    mesh.count = 0;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  /** Draws all spells and effects of a state; returns the lights they cast. */
  update(s: State, fx: Fx, mages: readonly Mage3D[], t: number): Glow[] {
    this.frame++;
    const glows: Glow[] = [];
    this.projectiles(s, t, glows);
    this.zones(s, t, glows);
    this.lingering(s, t, glows);
    this.blockMeshes(s, t, glows);
    this.staffs(s, mages, t, glows);
    this.beams(fx, glows);
    this.shieldBalls(s, t, glows);
    this.particles(fx, t);
    this.waves(fx, glows);
    this.ghosts.forEach((g, k) => {
      const gh = fx.ghosts[k];
      g.visible = !!gh;
      if (!gh) return;
      g.position.set(gh.x, up(gh.y), -1);
      g.material.color.copy(linear(paletteOf(gh.mage).ui)).multiplyScalar(Math.min(0.5, gh.t * 2.2));
    });
    return glows;
  }

  private projectiles(s: State, t: number, glows: Glow[]): void {
    const count: Record<Element, number> = { fire: 0, ice: 0, lightning: 0 };
    for (const p of s.projectiles) {
      const e = p.spell.element;
      const col = ELEMENT_COLOR[e];
      const y = up(p.y);
      const speed = Math.hypot(p.vx, p.vy) || 1;
      const [dx, dy] = [p.vx / speed, -p.vy / speed];
      if (count[e] < CORES_MAX) {
        this.o.position.set(p.x, y, 0);
        this.o.scale.setScalar(p.explode ? 1.35 : 1);
        this.o.lookAt(p.x + dx, y + dy, 0);
        this.o.rotateZ(t * 9 + p.id);
        if (e !== 'ice') this.o.rotateX(t * 7);
        this.o.updateMatrix();
        this.cores[e].setMatrixAt(count[e]++, this.o.matrix);
      }
      const pulse = 1 + 0.12 * Math.sin(t * 30 + p.id);
      this.points.add(p.x, y, 1, 12 * pulse, col[3], 0.8);
      this.points.add(p.x, y, 1.5, 4.5, col[2], 0.8);
      // A comet tail behind the core.
      for (let k = 0; k < 5; k++) this.ribbons.line(p.x - dx * k * 2, y - dy * k * 2, p.x - dx * (k + 1) * 2, y - dy * (k + 1) * 2, 0, 2.6 - k * 0.45, col[2], 0.55 - k * 0.1);
      if (e === 'lightning') {
        for (let k = 0; k < 3; k++) {
          const a = this.rand() * Math.PI * 2;
          this.ribbons.arc(p.x, y, p.x + Math.cos(a) * 5, y + Math.sin(a) * 5, 1, 0.55, col[1], 0.9, 2, this.rand);
        }
      }
      glows.push({ x: p.x, y, z: 7, color: col[2], power: 1 });
    }
    for (const e of ELEMENTS) {
      this.cores[e].count = count[e];
      this.cores[e].instanceMatrix.needsUpdate = true;
    }
  }

  /** A magic circle: the outer ring in its owner's colour is the reach of the blast, the turning star in the element's
   * colour is how near an enemy sets it off. */
  private zones(s: State, t: number, glows: Glow[]): void {
    const r = this.ribbons;
    for (const z of s.zones) {
      const col = ELEMENT_COLOR[z.spell.element];
      const armed = z.arm <= 0;
      const soon = z.fuse < 0.8;
      const pulse = armed ? 0.75 + 0.25 * Math.sin(t * (soon ? 30 : 11)) : 0.4;
      const y = up(z.y);
      const spin = t * (armed ? 1.3 : 0.5);
      const c = soon ? col[1] : col[2];
      r.circle(z.x, y, 0, z.radius, 1.1, ownerColor(z.owner), armed ? 0.95 : 0.6, 56);
      const points = z.spell.element === 'fire' ? 3 : z.spell.element === 'ice' ? 6 : 4;
      if (points === 6) for (const o of [0, Math.PI / 3]) r.circle(z.x, y, 0, z.radius * ZONE.trigger, 0.65, c, pulse, 3, spin + o);
      else for (const o of [0, Math.PI / points]) r.circle(z.x, y, 0, z.radius * ZONE.trigger, 0.65, c, pulse, points, spin + o);
      this.points.add(z.x, y, 0, z.radius * 2.9, col[3], armed ? 0.2 * pulse : 0.1);
      if (soon) this.points.add(z.x, y, 1, z.radius * 1.2 * (1.4 - z.fuse), col[1], 0.4);
      glows.push({ x: z.x, y, z: 9, color: col[2], power: armed ? 0.9 : 0.35 });
    }
  }

  private lingering(s: State, t: number, glows: Glow[]): void {
    for (const l of s.lingering) {
      const col = ELEMENT_COLOR[l.element];
      const y = up(l.y);
      const k = Math.min(1, l.t * 2);
      this.points.add(l.x, y - l.radius * 0.2, 0, l.radius * 3, col[3], 0.4 * k);
      this.ribbons.circle(l.x, y, 0, l.radius, 1.3, col[3], 0.3 * k, 40);
      for (let i = 0; i < 18; i++) {
        // Tongues spread evenly over the disc, each rising and fading.
        const f = (i * 0.37 + t * 0.9) % 1;
        const a = i * 2.4;
        const r = l.radius * 0.9 * Math.sqrt((i + 0.5) / 18);
        this.points.add(l.x + Math.cos(a) * r + Math.sin(t * 3 + i), y + Math.sin(a) * r + f * 5 - 2, 3 - (i % 4) * 2, 6 * (1 - f), col[2], 0.6 * k);
      }
      glows.push({ x: l.x, y, z: 6, color: col[2], power: 0.8 * k });
    }
  }

  private blockMeshes(s: State, t: number, glows: Glow[]): void {
    for (const b of s.blocks) {
      let m = this.blocks.get(b.id);
      if (!m) this.blocks.set(b.id, m = this.makeBlock(b));
      m.seen = this.frame;
      const hurt = 1 - b.hp / b.maxHp;
      const y = up(b.y + b.h / 2);
      m.group.position.set(b.x + b.w / 2, y, 0);
      // Grows out of nothing, trembles when badly hurt, flickers before it is gone.
      const grow = Math.min(1, m.group.scale.x + (t - this.lastT) * 8.4);
      m.group.scale.setScalar(grow);
      if (hurt > 0.5) m.group.position.x += Math.sin(t * 60) * 0.12;
      const fading = b.life < 1.5 && Math.floor(t * 8) % 2 === 0;
      const hot = b.element === 'ice' ? 0.15 + hurt * 0.7 : 1.6 + 0.5 * Math.sin(t * 6 + b.id) + hurt * 2.4;
      m.material.emissiveIntensity = fading ? 0.1 : hot;
      if (b.element === 'ice') m.material.opacity = fading ? 0.4 : 0.86;
      const col = ELEMENT_COLOR[b.element];
      if (b.element === 'lightning') {
        const [x0, x1, y0, y1] = [b.x, b.x + b.w, up(b.y + b.h), up(b.y)];
        for (let k = 0; k < 2; k++) {
          const side = this.rand() < 0.5;
          this.ribbons.arc(side ? x0 : x1, y0 + this.rand() * (y1 - y0), side ? x1 : x0, y0 + this.rand() * (y1 - y0), BLOCK_DEPTH / 2 + 0.5, 0.5, col[1], 0.9, 2.5, this.rand);
        }
      }
      glows.push({ x: b.x + b.w / 2, y, z: 9, color: col[2], power: b.element === 'ice' ? 0.3 : 0.55 });
    }
    for (const [id, m] of this.blocks) if (m.seen !== this.frame) this.dropBlock(id, m);
    this.lastT = t;
  }

  private dropBlock(id: number, m: BlockMesh): void {
    this.group.remove(m.group);
    for (const o of m.group.children) (o as THREE.Mesh).geometry.dispose();
    this.spare[m.material.transparent ? 'ice' : 'hot'].push(m.material);
    this.blocks.delete(id);
  }

  private makeBlock(b: Block): BlockMesh {
    const ice = b.element === 'ice';
    const col = ELEMENT_COLOR[b.element];
    const material = this.spare[ice ? 'ice' : 'hot'].pop() ?? (ice
      ? new THREE.MeshStandardMaterial({ color: '#5fb4e0', emissive: '#2a86c4', emissiveMap: crackTexture(), roughness: 0.08, metalness: 0.15, transparent: true, opacity: 0.86, flatShading: true, bumpMap: grainTexture(), bumpScale: 3 })
      : new THREE.MeshStandardMaterial({ emissiveMap: crackTexture(), roughness: 0.8, flatShading: true, bumpMap: grainTexture(), bumpScale: 6 }));
    if (!ice) {
      material.color.set(b.element === 'fire' ? '#3a211a' : '#2c2340');
      material.emissive.set(col[2]);
    }
    const group = new THREE.Group();
    const add = (g: THREE.BufferGeometry, x: number, y: number, z: number, tilt: number): void => {
      const flat = g.index ? g.toNonIndexed() : g;
      const mesh = new THREE.Mesh(planarUv(flat, 0.05), material);
      mesh.position.set(x, y, z);
      mesh.rotation.z = tilt;
      mesh.castShadow = true;
      group.add(mesh);
    };
    add(new RoundedBoxGeometry(b.w, b.h, BLOCK_DEPTH, 1, ice ? 0.25 : 0.7), 0, 0, 0, 0);
    // Crystals or stones grow out of the faces that no mage touches: front and back.
    const tall = b.h > b.w;
    for (let k = 0; k < 7; k++) {
      const x = tall ? (this.rand() - 0.5) * b.w * 0.6 : (k / 6 - 0.5) * b.w * 0.86;
      const y = tall ? (k / 6 - 0.5) * b.h * 0.86 : (this.rand() - 0.5) * b.h * 0.5;
      const z = (k % 2 ? 1 : -1) * BLOCK_DEPTH * 0.42;
      const r = 1.1 + this.rand() * 1.1;
      add(ice ? new THREE.CylinderGeometry(0.05, r * 0.7, r * 3, 5).rotateX(k % 2 ? 1 : -1) : new THREE.DodecahedronGeometry(r * 0.95), x, y, z, (this.rand() - 0.5) * 0.9);
    }
    group.scale.setScalar(0.2);
    this.group.add(group);
    return { group, material, seen: 0 };
  }

  /** The crystal's light, the gathering charge and the warning line of a beam. */
  private staffs(s: State, mages: readonly Mage3D[], t: number, glows: Glow[]): void {
    s.mages.forEach((m, i) => {
      if (m.hp <= 0) return;
      const { tip, tipColor } = mages[i];
      const spell = m.casting ? m.build.spells[m.casting.slot] : null;
      const cast = Math.max(0, 1 - m.castFlash * 6);
      this.points.add(tip.x, tip.y, tip.z + 0.5, 5 + cast * 7, tipColor, 0.4 + cast * 0.4);
      glows.push({ x: tip.x, y: tip.y, z: tip.z + 5, color: tipColor, power: 0.3 + cast * 0.6 });
      if (!m.casting || !spell) return;
      const c = m.casting;
      const k = Math.min(1, c.t / Math.max(0.05, c.need || c.max));
      const col = ELEMENT_COLOR[spell.element];
      this.points.add(tip.x, tip.y, tip.z + 1, 5 + k * 9, col[1], 0.6 + 0.3 * k);
      this.ribbons.circle(tip.x, tip.y, tip.z, 5.5 - k * 3, 0.4, col[1], 0.8 * k, 24, t * 5, 3);
      // A held zone shows where it will land and how far it will reach.
      if (spell.form === 'zone') {
        for (const z of zoneSpots(m, spell, c.aimX, c.aimY, chargeOf(c, spell))) this.ribbons.circle(z.x, up(z.y), 0, z.radius, 0.8, ownerColor(i), 0.7, 48, t, 3);
      }
      if (spell.form !== 'beam') return;
      const from = mageCenter(m);
      const len = Math.hypot(c.aimX - from.x, c.aimY - from.y) || 1;
      const [dx, dy] = [(c.aimX - from.x) / len, (c.aimY - from.y) / len];
      for (let d = 6; d < BEAM.range; d += 4) {
        const [x, y] = [from.x + dx * d, from.y + dy * d];
        if (x < 0 || x > ARENA.w || y < 0 || y > ARENA.h) break;
        const run = 0.5 + 0.5 * Math.sin(d * 0.35 - t * 26);
        this.ribbons.line(x, up(y), x + dx * 4, up(y + dy * 4), 0, 0.35 + k * 0.7, col[2], (0.15 + 0.6 * k) * (0.4 + 0.6 * run));
      }
    });
  }

  private beams(fx: Fx, glows: Glow[]): void {
    const r = this.ribbons;
    for (const f of fx.flashes) {
      const col = ELEMENT_COLOR[f.element];
      const k = Math.max(0, f.t / 0.28);
      const [y1, y2] = [up(f.y1), up(f.y2)];
      r.line(f.x1, y1, f.x2, y2, 0, 9 * k, col[3], 0.5 * k);
      r.line(f.x1, y1, f.x2, y2, 0.5, 4.5 * k, col[2], 0.9 * k);
      r.line(f.x1, y1, f.x2, y2, 1, 1.8 * k, col[0], k);
      if (f.element === 'lightning') for (let n = 0; n < 3; n++) r.arc(f.x1, y1, f.x2, y2, 1.5, 0.8, col[1], k, 7, this.rand);
      if (f.element === 'ice') for (let n = 0; n < 2; n++) r.arc(f.x1, y1, f.x2, y2, 1.5, 0.5, col[1], k * 0.7, 3, this.rand);
      this.points.add(f.x1, y1, 2, 12 * k, col[1], k);
      this.points.add(f.x2, y2, 2, (f.on === 'mage' ? 22 : 9) * k, col[1], k);
      for (const q of [0.15, 0.5, 0.85]) glows.push({ x: f.x1 + (f.x2 - f.x1) * q, y: y1 + (y2 - y1) * q, z: 8, color: col[2], power: 2.2 * k });
    }
  }

  private shieldBalls(s: State, t: number, glows: Glow[]): void {
    this.shields.forEach((ball, i) => {
      const m = s.mages[i];
      ball.visible = !!m && m.shieldT > 0 && !!m.shieldSpell && m.hp > 0;
      if (!ball.visible || !m.shieldSpell) return;
      const c = mageCenter(m);
      const color = ELEMENT_COLOR[m.shieldSpell.element][2];
      ball.position.set(c.x, up(c.y), 0);
      ball.scale.setScalar(SHIELD.radius);
      ball.material.uniforms.uTime.value = t;
      ball.material.uniforms.uColor.value.copy(linear(color));
      ball.material.uniforms.uPower.value = Math.min(1, m.shieldT * 12);
      this.ribbons.circle(c.x, up(c.y), 0, SHIELD.radius, 0.6, color, 0.7, 56);
      glows.push({ x: c.x, y: up(c.y), z: 14, color, power: 0.9 });
    });
  }

  private particles(fx: Fx, t: number): void {
    let shards = 0;
    for (const p of fx.particles) {
      const k = Math.max(0, p.life / p.max);
      const color = p.colors[Math.min(p.colors.length - 1, 1 + Math.floor((1 - k) * (p.colors.length - 1)))];
      if (!p.shard) {
        this.points.add(p.x, up(p.y), p.z, (0.7 + 1.1 * p.heat) * (0.4 + 0.6 * k), color, Math.min(0.85, p.heat * k));
      } else if (shards < SHARDS_MAX) {
        this.o.position.set(p.x, up(p.y), p.z);
        this.o.scale.setScalar(0.4 + 0.9 * k);
        this.o.rotation.set(t * 9 + p.vx, t * 7 + p.vy * 0.1, p.vz);
        this.o.updateMatrix();
        this.shards.setMatrixAt(shards, this.o.matrix);
        this.shards.setColorAt(shards++, linear(p.colors[2]));
      }
    }
    this.shards.count = shards;
    this.shards.instanceMatrix.needsUpdate = true;
    if (this.shards.instanceColor) this.shards.instanceColor.needsUpdate = true;
  }

  private waves(fx: Fx, glows: Glow[]): void {
    for (const w of fx.waves) {
      const k = w.t / w.max;
      const col = ELEMENT_COLOR[w.element];
      const r = w.radius * (1 - k * k);
      this.ribbons.circle(w.x, up(w.y), 1, r, 0.6 + 2.2 * k, col[1], k, 40);
      this.points.add(w.x, up(w.y), 2, w.radius * 1.6 * k, col[2], k * 0.5);
      glows.push({ x: w.x, y: up(w.y), z: 8, color: col[2], power: (w.radius / 7) * k });
    }
  }

  dispose(): void {
    for (const [id, m] of this.blocks) this.dropBlock(id, m);
    for (const m of [...this.spare.ice, ...this.spare.hot]) m.dispose();
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
  }
}
