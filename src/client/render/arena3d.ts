// An arena in 3D: platforms built on their collision rectangles, and a backdrop of lava, mountains and old buildings.
// Everything is generated from the arena's index, so the same arena always looks the same. No DOM.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ARENAS, type Rect } from '../../rules/arena.ts';
import { ARENA } from '../../rules/data.ts';
import { arenaLook, type ArenaLook } from '../look.ts';
import { lavaMaterial, mistMaterial, noise3, rng } from './shaders.ts';

/** Platforms reach from FRONT to BACK in depth; the battle plane is z = 0. */
const FRONT = 6;
const BACK = -13;

/** Rules y (down) to scene Y (up). */
export const up = (y: number): number => ARENA.h - y;

let grain: THREE.DataTexture | null = null;
let cracks: THREE.DataTexture | null = null;

/** A tiling noise texture: `f` maps noise 0..1 to brightness 0..1. */
function noiseTexture(f: (n: number) => number): THREE.DataTexture {
  const n = 256;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // Points on two circles make the noise repeat without a seam.
      const a = (x / n) * Math.PI * 2;
      const b = (y / n) * Math.PI * 2;
      let v = 0;
      let amp = 0.55;
      for (let o = 0, k = 1.6; o < 4; o++, k *= 2.1, amp *= 0.5) v += amp * noise3(Math.cos(a) * k + Math.cos(b) * k * 0.7 + 40, Math.sin(a) * k + 40, Math.sin(b) * k + o * 9);
      const c = Math.round(255 * Math.min(1, Math.max(0, f(v))));
      data.set([c, c, c, 255], (y * n + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
/** Rough stone, for colour and bumps. */
export const grainTexture = (): THREE.DataTexture => (grain ??= noiseTexture((v) => 0.45 + v * 0.65));
/** Thin bright veins on black. */
export const crackTexture = (): THREE.DataTexture => (cracks ??= noiseTexture((v) => 1 - Math.abs(v - 0.5) * 22));

/** Lays a texture over a non-indexed geometry by position, along the axis each triangle looks at. */
export function planarUv(g: THREE.BufferGeometry, scale: number): THREE.BufferGeometry {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let f = 0; f < p.count; f += 3) {
    // One axis for the whole triangle: corners on different axes would smear the texture.
    const [ax, ay, az] = [n.getX, n.getY, n.getZ].map((get) => Math.abs(get.call(n, f) + get.call(n, f + 1) + get.call(n, f + 2)));
    const flat = ay > ax && ay > az;
    const side = ax > az;
    for (let i = f; i < f + 3; i++) {
      uv[i * 2] = (side && !flat ? p.getZ(i) : p.getX(i)) * scale;
      uv[i * 2 + 1] = (flat ? p.getZ(i) : p.getY(i)) * scale;
    }
  }
  return g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Collects pieces of one material into one mesh, each piece with its own colour. */
class Pieces {
  private list: THREE.BufferGeometry[] = [];

  /** `shade` changes the brightness per vertex. */
  add(g: THREE.BufferGeometry, color: THREE.Color, shade: (x: number, y: number, z: number) => number = () => 1): void {
    const flat = g.index ? g.toNonIndexed() : g;
    const p = flat.attributes.position;
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const k = shade(p.getX(i), p.getY(i), p.getZ(i));
      c.set([color.r * k, color.g * k, color.b * k], i * 3);
    }
    flat.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.list.push(planarUv(flat, 0.045));
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const merged = this.list.length ? mergeGeometries(this.list) : new THREE.BufferGeometry();
    for (const g of this.list) g.dispose();
    return new THREE.Mesh(merged, material);
  }
}

const at = (g: THREE.BufferGeometry, x: number, y: number, z: number, turn = 0, tilt = 0): THREE.BufferGeometry =>
  g.rotateZ(tilt).rotateY(turn).translate(x, y, z);

/** A lump of rock with its corners pushed around by noise; flat faces. */
function rock(r: number, detail: number, rough: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = 1 + (noise3(x / r * 1.7 + seed, y / r * 1.7, z / r * 1.7) - 0.5) * rough;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

export interface Lantern { x: number; y: number; z: number }

export class Arena3D {
  readonly group = new THREE.Group();
  readonly look: ArenaLook;
  /** Places of the lanterns, for the light pool. */
  readonly lanterns: Lantern[] = [];
  readonly lava: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private floating: { o: THREE.Object3D; y: number; turn: number; phase: number }[] = [];
  private mists: THREE.ShaderMaterial[] = [];
  private stone = new Pieces();
  private cliff = new Pieces();
  private shine = new Pieces();
  private rand: () => number;

  constructor(arena: number) {
    this.look = arenaLook(arena);
    this.rand = rng(977 + arena * 131);
    for (const p of (ARENAS[arena] ?? ARENAS[0]).platforms) (p.w < 8 ? this.pillar(p) : this.platform(p));
    this.buildings();

    const textured = { map: grainTexture(), bumpMap: grainTexture(), vertexColors: true };
    const stone = this.stone.mesh(new THREE.MeshStandardMaterial({ ...textured, bumpScale: 5, roughness: 0.82 }));
    const cliff = this.cliff.mesh(new THREE.MeshStandardMaterial({ ...textured, bumpScale: 7, roughness: 0.95, flatShading: true }));
    stone.name = 'stone';
    for (const m of [stone, cliff]) m.castShadow = m.receiveShadow = true;
    const shine = this.shine.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }));

    this.lava = new THREE.Mesh(new THREE.PlaneGeometry(1500, 560, 150, 60).rotateX(-Math.PI / 2).translate(ARENA.w / 2, 0, -235), lavaMaterial());
    this.lava.material.uniforms.uFog.value.set(this.look.haze);
    this.group.add(stone, cliff, shine, this.lava, this.mountains());
    this.rocks();
    for (const [z, h, k] of [[-60, 60, 0.07], [-140, 120, 0.16], [-255, 200, 0.3]]) {
      const m = mistMaterial(this.look.haze, k);
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(1400, h), m);
      sheet.position.set(ARENA.w / 2, h * 0.28, z);
      this.mists.push(m);
      this.group.add(sheet);
    }
  }

  /** Paving on top, a course of blocks under it, and rock that hangs behind the battle plane. */
  private platform(p: Rect): void {
    const { rand, look } = this;
    const stone = new THREE.Color(look.stone);
    const moss = new THREE.Color(look.moss);
    const top = up(p.y);
    const rows = 3;
    const deep = (FRONT - BACK) / rows;
    const paving = p.h * 0.5;
    for (let r = 0; r < rows; r++) {
      const z = FRONT - deep * (r + 0.5);
      for (const [height, y] of [[paving, top - paving / 2], [p.h - paving, top - paving - (p.h - paving) / 2]]) {
        const upper = height === paving && y > top - paving;
        if (!upper && r > 0) continue; // the lower course shows only in front
        for (let x = p.x; x < p.x + p.w - 0.01;) {
          let w = 3.6 + rand() * 3;
          if (p.x + p.w - x - w < 2.5) w = p.x + p.w - x;
          const inset = upper ? 0 : 0.35 + rand() * 0.5;
          const sink = upper && r > 0 ? rand() * 0.25 : 0;
          const c = stone.clone().multiplyScalar((upper ? 0.95 : 0.66) + rand() * 0.28);
          const green = upper ? Math.max(0, noise3(x * 0.13 + p.y, r, 3.3) - 0.45) * 1.9 : 0;
          c.lerp(moss, Math.min(0.75, green));
          this.stone.add(at(new RoundedBoxGeometry(w - 0.14, height - 0.06, deep - 0.14, 1, 0.38), x + w / 2, y - sink, z - inset), c);
          x += w;
        }
      }
    }
    this.hangingRock(p);
    this.decor(p);
  }

  /** Under a platform: shallow over the battle plane, where mages jump, and deep only behind it. */
  private hangingRock(p: Rect): void {
    const g = new THREE.IcosahedronGeometry(1, 9);
    const pos = g.attributes.position;
    const depth = Math.min(26, 9 + p.w * 0.3);
    const bottom = up(p.y + p.h);
    const cx = p.x + p.w / 2;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = Math.min(0, pos.getY(i));
      const z = pos.getZ(i) * 9.2 - 3.6;
      const wx = cx + x * (p.w / 2 - 0.4);
      const behind = THREE.MathUtils.smoothstep(-z, 4, 9);
      const spikes = 0.25 + 1.2 * noise3(wx * 0.17, p.y, z * 0.2) + 0.75 * noise3(wx * 0.42, p.y + 9, z * 0.4);
      pos.setXYZ(i, wx + (noise3(wx * 0.6, y * 5, z * 0.7) - 0.5) * 3.4 * Math.min(1, -y * 4), bottom + 0.4 + y * (1.3 + (depth - 1.3) * behind) * spikes, z);
    }
    g.computeVertexNormals();
    this.cliff.add(g, new THREE.Color(this.look.rock), (_x, y) => 1 - Math.min(0.55, (bottom - y) / depth * 0.55));
  }

  /** A square column of blocks with a glowing rune line in front. */
  private pillar(p: Rect): void {
    const { rand, look } = this;
    const n = Math.max(2, Math.round(p.h / 5));
    const h = p.h / n;
    const color = new THREE.Color(look.stone);
    for (let k = 0; k < n; k++) {
      const end = k === 0 || k === n - 1;
      const w = p.w - (end ? 0 : 0.35);
      const y = up(p.y + h * (k + 0.5));
      this.stone.add(at(new RoundedBoxGeometry(w, h - 0.1, end ? 11 : 9.6 + rand() * 0.6, 1, 0.4), p.x + p.w / 2, y, -1.5), color.clone().multiplyScalar(0.78 + rand() * 0.3));
      if (!end) this.rune(p.x + p.w / 2, y, 3.72);
    }
  }

  /** A small carved sign: a few glowing strokes. */
  private rune(x: number, y: number, z: number): void {
    const c = new THREE.Color(this.look.glow).multiplyScalar(1.7);
    const strokes = [[0, 0, 0.16, 2.6, 0], [0.4, 0.5, 0.14, 1.3, 0.8], [-0.4, 0.3, 0.14, 1.2, -0.8], [0.4, -0.7, 0.14, 1.1, -0.7], [0, 1, 1.1, 0.14, 0]];
    for (const [dx, dy, w, h, tilt] of strokes) if (dy === 0 || this.rand() < 0.6) this.shine.add(at(new THREE.BoxGeometry(w, h, 0.1), x + dx, y + dy, z, 0, tilt), c);
  }

  /** Grass, crystals and lanterns along the back edge, behind the mages; creepers over the front edge. */
  private decor(p: Rect): void {
    const { rand, look } = this;
    const top = up(p.y);
    const moss = new THREE.Color(look.moss);
    const back = (): number => -7.5 - rand() * 4.5;
    for (let k = 0; k < p.w * 1.3; k++) {
      const x = p.x + 0.8 + rand() * (p.w - 1.6);
      if (noise3(x * 0.16, p.y, 1) < 0.42) continue;
      const h = 0.8 + rand() * 1.9;
      const front = rand() < 0.25;
      this.stone.add(at(new THREE.ConeGeometry(0.17, h, 3), x, top + h / 2 - 0.05, front ? FRONT - 0.5 : back(), rand() * 6, (rand() - 0.5) * 0.7), moss.clone().multiplyScalar(0.7 + rand() * 0.9));
    }
    for (let k = 0; k < p.w / 5; k++) {
      const x = p.x + 1 + rand() * (p.w - 2);
      const len = Math.min(p.h, 1.5 + rand() * 5);
      for (let y = 0; y < len; y += 0.7) this.stone.add(at(new THREE.OctahedronGeometry(0.34 - (y / len) * 0.18), x + Math.sin(y * 1.3 + k) * 0.25, top - 0.4 - y, FRONT + 0.1), moss.clone().multiplyScalar(1.1 - (y / len) * 0.5));
    }
    const glow = new THREE.Color(look.glow);
    for (let c = 0; c < p.w / 22; c++) {
      const x = p.x + 3 + rand() * (p.w - 6);
      const z = back();
      for (let k = 0; k < 5; k++) {
        const h = 1.4 + rand() * 3.4;
        const g = new THREE.CylinderGeometry(0, 0.5, h, 5).translate(0, h / 2, 0);
        this.shine.add(at(g, x + (k - 2) * 0.75, top - 0.2, z + rand(), rand(), (2 - k) * 0.24 + rand() * 0.1), glow, (_x, y) => 0.35 + 0.95 * Math.max(0, (y - top) / 4));
      }
    }
    if (p.w >= 26) for (const x of p.w >= 38 ? [p.x + 3.5, p.x + p.w - 3.5] : [p.x + p.w / 2]) this.lantern(x, top, -9.5);
  }

  private lantern(x: number, y: number, z: number): void {
    const iron = new THREE.Color('#2b2f3b');
    this.stone.add(at(new RoundedBoxGeometry(2.2, 1.2, 2.2, 1, 0.3), x, y + 0.6, z), new THREE.Color(this.look.stone));
    this.stone.add(at(new THREE.CylinderGeometry(0.28, 0.42, 11, 7), x, y + 6, z), iron);
    this.stone.add(at(new THREE.ConeGeometry(1.7, 1.5, 6), x, y + 15.2, z), iron);
    for (let k = 0; k < 4; k++) this.stone.add(at(new THREE.BoxGeometry(0.16, 3, 0.16), x + (k % 2 ? 0.9 : -0.9), y + 13, z + (k < 2 ? 0.9 : -0.9)), iron);
    this.shine.add(at(new THREE.IcosahedronGeometry(0.85, 1), x, y + 13, z), new THREE.Color('#ffc874').multiplyScalar(2.6));
    this.lanterns.push({ x, y: y + 13, z: z + 1.5 });
  }

  /** Old buildings that rise from the lava behind the battle, one kind per arena. */
  private buildings(): void {
    const { rand, look } = this;
    const wall = new THREE.Color(look.stone).lerp(new THREE.Color(look.mountain), 0.5).multiplyScalar(look.stars ? 0.62 : 1.05); // darker than the platforms at night, paler by day
    const lit = new THREE.Color('#ffb45e').multiplyScalar(1.8);
    const window = (x: number, y: number, z: number, w: number, h: number): void => this.shine.add(at(new THREE.PlaneGeometry(w, h), x, y, z), lit);
    const shade = (_x: number, y: number): number => 0.55 + 0.45 * Math.min(1, Math.max(0, y / 60));
    for (let k = 0; k < 17; k++) {
      const z = -48 - ((k * 61) % 150) - rand() * 12;
      const spread = 1.1 - z / 150;
      const x = ARENA.w / 2 + ((k + 0.5) / 17 - 0.5) * 270 * spread + (rand() - 0.5) * 16;
      const h = 40 + rand() * 45 - z * 0.12;
      const r = 5 + rand() * 4.5;
      if (look.skyline === 'ruins') {
        if (k % 3 === 0) {
          // A broken arch: two columns and part of the span.
          for (const s of [-1, 1]) this.stone.add(at(new THREE.CylinderGeometry(3, 3.8, h, 10, 4), x + s * 13, h / 2 - 12, z), wall, shade);
          const span = 7 + Math.floor(rand() * 3);
          for (let a = 0; a < span; a++) {
            const t = (a / 10) * Math.PI;
            this.stone.add(at(new THREE.BoxGeometry(4.8, 5.4, 6.4), x - Math.cos(t) * 13, h - 12 + Math.sin(t) * 13, z, 0, Math.PI / 2 - t), wall, shade);
          }
        } else {
          this.stone.add(at(new THREE.CylinderGeometry(r * 0.82, r, h, 12, 5), x, h / 2 - 12, z, rand() * 3, (rand() - 0.5) * 0.09), wall, shade);
          for (let b = 0; b < 9; b++) if (rand() < 0.62) this.stone.add(at(new THREE.BoxGeometry(r * 0.5, 2 + rand() * 7, 2.4), x + Math.cos(b * 0.7) * r * 0.75, h - 11, z + Math.sin(b * 0.7) * r * 0.75, -b * 0.7), wall, shade);
          if (rand() < 0.6) window(x + (rand() - 0.5) * r * 0.6, h * 0.62, z + r * 0.98, 1.3, 3.2);
        }
      } else if (look.skyline === 'spires') {
        const body = h * 0.8;
        this.stone.add(at(new THREE.CylinderGeometry(r * 0.7, r * 0.95, body, 8, 4), x, body / 2 - 12, z), wall, shade);
        this.stone.add(at(new THREE.CylinderGeometry(r, r * 0.7, 4, 8), x, body - 11, z), wall, shade);
        this.stone.add(at(new THREE.ConeGeometry(r * 1.08, h * 0.62, 8), x, body - 9 + h * 0.31, z), new THREE.Color(look.mountain).multiplyScalar(0.9));
        for (let w = 0; w < 4; w++) if (rand() < 0.75) window(x + (rand() - 0.5) * r * 0.7, body * (0.35 + w * 0.15), z + r * 0.93, 1.1, 2.8);
        if (k % 2) this.stone.add(at(new THREE.BoxGeometry(30, 2.6, 3), x + 15, body * 0.5, z - 1), wall, shade);
      } else {
        // A stepped temple with a lit door on top.
        const steps = 5;
        for (let s = 0; s < steps; s++) this.stone.add(at(new THREE.BoxGeometry((steps - s) * r * 1.15, h * 0.16, (steps - s) * r * 0.9), x, h * 0.16 * (s + 0.5) - 14, z), wall, shade);
        const y = h * 0.8 - 14;
        for (let c = -1; c <= 1; c++) this.stone.add(at(new THREE.CylinderGeometry(0.8, 0.9, 7, 7), x + c * r * 0.42, y + 3.5, z + 2), wall);
        this.stone.add(at(new THREE.BoxGeometry(r * 1.25, 1.8, 6), x, y + 7.8, z), wall);
        window(x, y + 3, z + 0.4, r * 0.5, 5.5);
      }
    }
  }

  private mountains(): THREE.Mesh {
    const parts = [[-300, 78, 1], [-520, 140, 2], [-900, 245, 3]].map(([z, h, seed]) => {
      const g = new THREE.PlaneGeometry(2600, 260, 130, 9).rotateX(-Math.PI / 2).translate(ARENA.w / 2, 0, z);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const slope = 1 - Math.abs(p.getZ(i) - z) / 130;
        let y = 0;
        for (let o = 0, f = 0.007, a = 0.62; o < 4; o++, f *= 2.2, a *= 0.45) y += a * (1 - Math.abs(noise3(x * f, p.getZ(i) * f + seed * 7, seed * 13) * 2 - 1));
        p.setY(i, -20 + h * Math.max(0, slope) ** 0.8 * y ** 1.6 * 1.25);
      }
      return g;
    });
    return new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ color: this.look.mountain, roughness: 1, flatShading: true }));
  }

  /** Islands of rock that slowly rise and sink behind the battle. */
  private rocks(): void {
    const material = new THREE.MeshStandardMaterial({ color: this.look.rock, map: grainTexture(), roughness: 1, flatShading: true });
    for (let k = 0; k < 11; k++) {
      const r = 3 + this.rand() * 6;
      const g = planarUv(rock(r, 3, 0.9, k * 5).scale(1.5, 1, 1), 0.05);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > r * 0.25) p.setY(i, r * 0.25);
      g.computeVertexNormals();
      const o = new THREE.Mesh(g, material);
      const z = -30 - this.rand() * 130;
      const y = 40 + this.rand() * 85;
      o.position.set(ARENA.w / 2 + (this.rand() - 0.5) * (260 - z * 1.5), y, z);
      this.floating.push({ o, y, turn: this.rand() * 6, phase: this.rand() * 6 });
      this.group.add(o);
    }
  }

  update(t: number, lavaY: number): void {
    this.lava.position.y = up(lavaY);
    this.lava.material.uniforms.uTime.value = t;
    for (const m of this.mists) m.uniforms.uTime.value = t;
    for (const f of this.floating) {
      f.o.position.y = f.y + Math.sin(t * 0.35 + f.phase) * 1.8;
      f.o.rotation.y = f.turn + t * 0.024;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }
}
