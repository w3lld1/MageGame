// Two buffers refilled every frame, one draw call each: glowing points and glowing ribbons. Coordinates are scene
// space (Y up). No DOM.
import * as THREE from 'three';
import { pointMaterial, ribbonMaterial } from './shaders.ts';

const cache = new Map<string, THREE.Color>();
/** A palette colour in the renderer's linear space, parsed once. */
export function linear(hex: string): THREE.Color {
  let c = cache.get(hex);
  if (!c) cache.set(hex, c = new THREE.Color(hex));
  return c;
}

const dynamic = (n: number, size: number): THREE.BufferAttribute => new THREE.BufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);

/** Uploads only the part of the attributes that this frame filled. */
function flush(g: THREE.BufferGeometry, vertices: number): void {
  for (const a of Object.values(g.attributes) as THREE.BufferAttribute[]) {
    a.clearUpdateRanges();
    a.addUpdateRange(0, vertices * a.itemSize);
    a.needsUpdate = vertices > 0;
  }
}

const POINTS_MAX = 5000;

export class Points {
  readonly mesh: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private n = 0;
  private pos = dynamic(POINTS_MAX, 3);
  private tint = dynamic(POINTS_MAX, 4);
  private size = dynamic(POINTS_MAX, 1);

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos).setAttribute('tint', this.tint).setAttribute('size', this.size);
    this.mesh = new THREE.Points(g, pointMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** A soft round light of `size` wu across. Points past the buffer's end are dropped. */
  add(x: number, y: number, z: number, size: number, color: string, alpha: number): void {
    const i = this.n;
    if (i >= POINTS_MAX) return;
    const c = linear(color);
    this.pos.setXYZ(i, x, y, z);
    this.tint.setXYZW(i, c.r, c.g, c.b, alpha);
    this.size.setX(i, size);
    this.n++;
  }

  /** Hands the points added since the last call to the GPU. */
  end(): void {
    this.mesh.geometry.setDrawRange(0, this.n);
    flush(this.mesh.geometry, this.n);
    this.n = 0;
  }
}

const QUADS_MAX = 4000;

export class Ribbons {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private n = 0;
  private pos = dynamic(QUADS_MAX * 4, 3);
  private tint = dynamic(QUADS_MAX * 4, 4);
  private side = dynamic(QUADS_MAX * 4, 1);

  constructor() {
    const index = new Uint16Array(QUADS_MAX * 6);
    for (let q = 0; q < QUADS_MAX; q++) index.set([0, 1, 2, 2, 1, 3].map((k) => q * 4 + k), q * 6);
    const g = new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.setAttribute('position', this.pos).setAttribute('tint', this.tint).setAttribute('side', this.side);
    this.mesh = new THREE.Mesh(g, ribbonMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** A glowing line in a plane parallel to the battle plane. */
  line(x1: number, y1: number, x2: number, y2: number, z: number, width: number, color: string, alpha: number): void {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (this.n >= QUADS_MAX || !(len > 0)) return;
    const c = linear(color);
    const nx = (-(y2 - y1) / len) * width * 0.5;
    const ny = ((x2 - x1) / len) * width * 0.5;
    const i = this.n * 4;
    this.pos.setXYZ(i, x1 + nx, y1 + ny, z).setXYZ(i + 1, x1 - nx, y1 - ny, z).setXYZ(i + 2, x2 + nx, y2 + ny, z).setXYZ(i + 3, x2 - nx, y2 - ny, z);
    for (let k = 0; k < 4; k++) {
      this.tint.setXYZW(i + k, c.r, c.g, c.b, alpha);
      this.side.setX(i + k, k % 2 ? 1 : -1);
    }
    this.n++;
  }

  /** A circle, or a regular polygon with few `segments`; `skip` leaves out every n-th side. */
  circle(x: number, y: number, z: number, r: number, width: number, color: string, alpha: number, segments = 48, turn = 0, skip = 0): void {
    for (let k = 0; k < segments; k++) {
      if (skip && k % skip === 0) continue;
      const a = (k / segments) * Math.PI * 2 + turn;
      const b = ((k + 1) / segments) * Math.PI * 2 + turn;
      this.line(x + Math.cos(a) * r, y + Math.sin(a) * r, x + Math.cos(b) * r, y + Math.sin(b) * r, z, width, color, alpha);
    }
  }

  /** A crooked lightning arc; `jag` is how far it strays, `rand` gives 0..1. */
  arc(x1: number, y1: number, x2: number, y2: number, z: number, width: number, color: string, alpha: number, jag: number, rand: () => number): void {
    const steps = Math.max(2, Math.min(40, Math.round(Math.hypot(x2 - x1, y2 - y1) / 3)));
    let px = x1;
    let py = y1;
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      const j = k === steps ? 0 : jag;
      const x = x1 + (x2 - x1) * f + (rand() - 0.5) * j;
      const y = y1 + (y2 - y1) * f + (rand() - 0.5) * j;
      this.line(px, py, x, y, z, width, color, alpha);
      px = x;
      py = y;
    }
  }

  /** Hands the ribbons added since the last call to the GPU. */
  end(): void {
    this.mesh.geometry.setDrawRange(0, this.n * 6);
    flush(this.mesh.geometry, this.n * 4);
    this.n = 0;
  }
}
