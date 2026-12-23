// The whole 3D scene of a battle, without the renderer: it can be built and stepped in Node.
import * as THREE from 'three';
import { ARENA } from '../../rules/data.ts';
import type { State } from '../../rules/sim.ts';
import { eyeOf, projection, type View } from '../camera.ts';
import type { Fx } from '../fx.ts';
import { PALETTES } from '../look.ts';
import { Arena3D, up } from './arena3d.ts';
import { Points, Ribbons } from './batches.ts';
import { Mage3D } from './mage3d.ts';
import { rng, skyMaterial } from './shaders.ts';
import { Spells3D, type Glow } from './spells3d.ts';

/** Real lights shared by the spells; a fixed number, since changing it recompiles every material. */
const LIGHTS = 6;

export class World3D {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera();
  readonly sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly key = new THREE.DirectionalLight();
  arena: Arena3D | null = null;
  readonly points = new Points();
  readonly ribbons = new Ribbons();
  readonly mages: readonly Mage3D[];
  readonly spells: Spells3D;
  private arenaNo = -1;
  private ambient = new THREE.HemisphereLight('#ffffff', '#ff5a1a', 1);
  private rim = new THREE.DirectionalLight();
  private lavaLight = new THREE.DirectionalLight('#ff6a24', 1);
  private lights: THREE.PointLight[] = [];
  private rand = rng(4242);
  private t = 0;

  constructor() {
    this.camera.matrixAutoUpdate = false;
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(2000, 32, 24), skyMaterial());
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    this.mages = PALETTES.map((p) => new Mage3D(p, this.rand));
    this.spells = new Spells3D(this.points, this.ribbons, this.rand);
    const { key } = this;
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = key.shadow.camera.bottom = -110;
    key.shadow.camera.right = key.shadow.camera.top = 110;
    key.shadow.camera.near = 10;
    key.shadow.camera.far = 420;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.7;
    this.lavaLight.position.set(0, -60, 45);
    for (let k = 0; k < LIGHTS; k++) this.lights.push(new THREE.PointLight('#ffffff', 0, 70, 1.4));
    this.scene.add(this.sky, this.ambient, key, key.target, this.rim, this.lavaLight, ...this.lights, this.points.mesh, this.ribbons.mesh, this.spells.group);
    for (const m of this.mages) this.scene.add(m.root);
  }

  /** Builds the arena when it changes; true when it did. */
  setArena(n: number): boolean {
    if (n === this.arenaNo) return false;
    this.arenaNo = n;
    if (this.arena) {
      this.scene.remove(this.arena.group);
      this.arena.dispose();
    }
    this.arena = new Arena3D(n);
    this.scene.add(this.arena.group);
    const { look } = this.arena;
    this.scene.fog = new THREE.FogExp2(look.haze, 0.0019);
    const u = this.sky.material.uniforms;
    u.uZenith.value.set(look.zenith);
    u.uHorizon.value.set(look.horizon);
    u.uHalo.value.set(look.halo);
    u.uDisc.value.set(look.disc.x, look.disc.y, look.disc.r);
    u.uStars.value = look.stars;
    this.key.color.set(look.key);
    this.key.intensity = look.keyPower;
    this.rim.color.set(look.halo);
    this.rim.intensity = 1.8;
    this.rim.position.set(look.disc.x * 300, 90, -160);
    this.ambient.color.set(look.ambient);
    return true;
  }

  /** Moves everything to a state. `shake` is the offset of the picture, wu. */
  update(s: State, fx: Fx, view: View, dt: number, shake: { x: number; y: number }): void {
    this.setArena(s.arena);
    this.t += dt;
    const { t } = this;
    const eye = eyeOf(view, s.lavaY);
    this.camera.matrix.makeTranslation(eye.x + shake.x, eye.y + shake.y, eye.z);
    this.camera.matrixWorldNeedsUpdate = true;
    projection(this.camera.projectionMatrix, view, eye);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();

    this.sky.material.uniforms.uTime.value = t;
    this.arena?.update(t, s.lavaY);
    s.mages.forEach((m, i) => this.mages[i].update(m, dt, t));
    const glows = this.spells.update(s, fx, this.mages, t);
    for (const [k, l] of (this.arena?.lanterns ?? []).entries()) {
      const flicker = 0.85 + 0.1 * Math.sin(t * 7 + k * 2) + 0.05 * Math.sin(t * 17 + k);
      this.points.add(l.x, l.y, l.z, 13 * flicker, '#ffa850', 0.42);
      glows.push({ x: l.x, y: l.y, z: l.z + 4, color: '#ffa850', power: 0.62 * flicker });
    }
    this.light(glows, view);
    this.points.end();
    this.ribbons.end();

    // The key light and its shadows follow the view, in whole steps so that shadow edges do not crawl.
    const cx = Math.round(eye.x / 4) * 4;
    const cy = Math.round((up(view.y + view.h / 2)) / 4) * 4;
    this.key.target.position.set(cx, cy, 0);
    this.key.position.set(cx + (this.arena && this.arena.look.disc.x < 0 ? -85 : 85), cy + 150, 125);
    // The closer the lava, the more it lights from below.
    const near = 1 - Math.min(1, Math.max(0, (s.lavaY - view.y - view.h * 0.4) / ARENA.h));
    this.lavaLight.intensity = 0.7 + 1.1 * near + 0.08 * Math.sin(t * 2.3);
    this.ambient.intensity = 0.95;
  }

  /** Gives the pool's lights to the strongest glows in view. */
  private light(glows: Glow[], view: View): void {
    const seen = glows.filter((g) => g.x > view.x - 40 && g.x < view.x + view.w + 40).sort((a, b) => b.power - a.power);
    this.lights.forEach((l, k) => {
      const g = seen[k];
      l.intensity = g ? g.power * 140 : 0;
      if (!g) return;
      l.position.set(g.x, g.y, g.z);
      l.color.set(g.color);
    });
  }

  dispose(): void {
    this.arena?.dispose();
    this.spells.dispose();
    for (const m of this.mages) m.dispose();
    for (const m of [this.sky, this.points.mesh, this.ribbons.mesh]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
