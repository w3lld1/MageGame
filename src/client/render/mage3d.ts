// The wizard: a jointed figure built from turned shapes and moved by code. Every pose is a set of targets (limb
// directions, lean, squash) that the figure eases towards, so poses blend into each other. No DOM.
import * as THREE from 'three';
import { BEAM } from '../../rules/data.ts';
import { mageCenter, type Mage } from '../../rules/sim.ts';
import { spellCost, type Spell } from '../../rules/spell.ts';
import { ELEMENT_COLOR, type Palette } from '../look.ts';
import { castFormOf, poseOf, stepLanding, type Landing, type Pose } from '../pose.ts';
import { linear } from './batches.ts';
import { up } from './arena3d.ts';
import { bodyMaterial, type BodyUniforms } from './shaders.ts';

/** How far the figure turns from facing the viewer towards its opponent. */
const YAW = 1.05;
const ARM = 5.6;
const CAPE_COLS = 7;
const CAPE_ROWS = 9;

const lathe = (points: [number, number][], segments = 32): THREE.LatheGeometry =>
  new THREE.LatheGeometry(new THREE.SplineCurve(points.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(points.length * 4), segments);

/** Paints a geometry by height: the first band whose top is above the vertex wins. */
function bands(g: THREE.BufferGeometry, list: [number, string][]): THREE.BufferGeometry {
  const p = g.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) linear((list.find(([top]) => p.getY(i) <= top) ?? list[list.length - 1])[1]).toArray(c, i * 3);
  return g.setAttribute('color', new THREE.BufferAttribute(c, 3));
}

function robeGeometry(pal: Palette): THREE.BufferGeometry {
  const g = lathe([[4.7, 0.9], [4.45, 1.5], [3.9, 4], [3.05, 7.5], [2.3, 10.2], [2.35, 11.2], [2.75, 13.4], [2.3, 15.2], [1.1, 16.1]], 48);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const low = Math.max(0, (10 - p.getY(i)) / 10);
    const a = Math.atan2(p.getX(i), p.getZ(i));
    const fold = 1 + low * 0.085 * Math.sin(a * 9) + low * 0.04 * Math.sin(a * 4 + 1);
    p.setXYZ(i, p.getX(i) * fold, p.getY(i), p.getZ(i) * fold * 0.92);
  }
  g.computeVertexNormals();
  return bands(g, [[1.9, pal.trim], [2.5, pal.dark], [2.8, pal.trim], [9.9, pal.robe], [11, pal.dark], [14.9, pal.robe], [99, pal.trim]]);
}

/** A tall pointed hat whose tip bends back and to the side. */
function hatGeometry(pal: Palette): THREE.BufferGeometry {
  const g = lathe([[4.9, 0.1], [4.7, 0.35], [2.75, 0.55], [2.5, 1], [2.3, 2.1], [1.6, 4.6], [0.9, 7], [0.45, 8.6], [0.02, 9.4]], 32);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const t = Math.max(0, (y - 2) / 7.4);
    const brim = Math.max(0, Math.hypot(p.getX(i), p.getZ(i)) - 2.7);
    const crease = 1 + 0.07 * Math.sin(y * 2.6) * t;
    p.setXYZ(i, p.getX(i) * crease + t * t * 1.1, y - t * t * 1.4 + brim * 0.16 * Math.sin(Math.atan2(p.getX(i), p.getZ(i)) * 2 + 1) - brim * 0.12, p.getZ(i) * crease - t * t * 3.6);
  }
  g.computeVertexNormals();
  return bands(g, [[0.9, pal.robe], [1.95, pal.trim], [99, pal.robe]]);
}

function sleeveGeometry(pal: Palette): THREE.BufferGeometry {
  // Hangs down from the shoulder and widens to the wrist.
  return bands(lathe([[1.75, -5.3], [1.8, -4.9], [1.2, -3], [0.95, -1.2], [1.05, 0], [0.4, 0.75], [0.01, 0.9]], 18), [[-4.7, pal.trim], [99, pal.robe]]);
}

/** What a pose asks of the figure. Directions are in the figure's own space: x to its staff side, y up, z ahead. */
interface Target {
  staffArm: THREE.Vector3;
  freeArm: THREE.Vector3;
  staff: THREE.Vector3;
  lean: number;
  squash: number;
  lift: number;
  feet: [number, number, number, number]; // back/forth and height of each boot
}

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).normalize();
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);

/** Limb targets of a pose. `aim` is the aim in the figure's space, `run` the phase of the steps, `t` the time. */
function targetOf(pose: Pose, m: Pick<Mage, 'castFlash'>, form: ReturnType<typeof castFormOf>, aim: THREE.Vector3, run: number, t: number): Target {
  const breath = Math.sin(t * 2.1);
  const out: Target = { staffArm: v(0.45, -0.75, 0.62), freeArm: v(-0.4, -1, 0.12 + breath * 0.04), staff: v(0.1, 1, 0.1), lean: 0.03, squash: 1 + breath * 0.008, lift: 0, feet: [0.2, 0, 0.2, 0] };
  switch (pose) {
    case 'run': {
      const s = Math.sin(run);
      const c = Math.cos(run);
      out.lean = 0.24;
      out.lift = Math.abs(c) * 0.9;
      out.feet = [s * 3.1, Math.max(0, c) * 2, -s * 3.1, Math.max(0, -c) * 2];
      out.freeArm = v(-0.4, -0.85, -s * 0.9);
      out.staffArm = v(0.45, -0.6, 0.55 + s * 0.35);
      out.staff = v(0.1, 0.9, 0.5);
      break;
    }
    case 'jump':
      out.squash = 1.07; out.lean = 0.1; out.feet = [1.6, 1.2, -1.2, -0.6];
      out.freeArm = v(-0.8, 0.35, 0.3); out.staffArm = v(0.55, 0.35, 0.6);
      break;
    case 'fall':
      out.squash = 1.03; out.lean = -0.08; out.feet = [0.9, -0.5, -0.9, 0.3];
      out.freeArm = v(-1, 0.45, 0); out.staffArm = v(0.8, 0.05, 0.5); out.staff = v(0.35, 1, 0);
      break;
    case 'hover':
      out.lean = 0.1 + Math.sin(t * 3) * 0.04; out.feet = [-0.6, 0.4, -1.5, 1.1];
      out.freeArm = v(-0.95, -0.25 + Math.sin(t * 5) * 0.12, 0.25); out.staffArm = v(0.75, -0.45, 0.5); out.staff = v(0.2, 1, -0.35);
      break;
    case 'dash':
      out.lean = 0.75; out.squash = 0.96; out.feet = [-2.6, 0.8, -3.4, 1.7];
      out.freeArm = v(-0.35, -0.5, -0.9); out.staffArm = v(0.3, -0.2, 1); out.staff = v(0, 0.35, 1);
      break;
    case 'wall':
      out.lean = -0.18; out.feet = [2, 1.7, 1.3, -0.3];
      out.freeArm = v(-0.3, 0.35, 0.95); out.staff = v(0.3, 1, -0.4);
      break;
    case 'land':
      out.squash = 0.8; out.lean = 0.28; out.feet = [1.3, 0, -1.3, 0]; out.freeArm = v(-1, -0.45, 0.2);
      break;
    case 'hurt':
      out.lean = -0.34; out.freeArm = v(-0.9, 0.3, 0.55); out.staffArm = v(0.8, -0.3, 0.5); out.staff = v(0.6, 0.9, -0.3); out.feet = [1.5, 0, -0.6, 0];
      break;
    case 'dead':
      out.squash = 0.94; out.freeArm = v(-1, 0.2, 0.2); out.staffArm = v(1, 0.1, 0.2); out.staff = v(1, 0.2, 0);
      break;
    case 'cast':
    case 'castUp': {
      const push = Math.max(0, 1 - m.castFlash * 5);
      out.staffArm = aim.clone().add(new THREE.Vector3(0.25, -0.1, 0.12)).normalize();
      out.staff = aim.clone();
      out.lean = 0.1 + push * 0.14 - (pose === 'castUp' ? 0.2 : 0);
      out.feet = [1.5, 0, -1.3, 0];
      out.freeArm = v(-0.75, 0.05, -0.55);
      if (form === 'beam') out.freeArm = aim.clone().add(new THREE.Vector3(-0.1, -0.2, 0.2)).normalize();
      if (form === 'zone') out.freeArm = v(-0.6, 0.5 + Math.sin(t * 9) * 0.15, 0.6);
      if (form === 'block') out.freeArm = v(-0.25, 0.75, 0.65);
      if (form === 'shield') { out.freeArm = v(0.35, 0.15, 0.95); out.staff = v(-0.35, 1, 0.1); out.staffArm = v(-0.05, 0.05, 1); }
      break;
    }
    case 'idle':
      break;
  }
  return out;
}

/** The spell a mage cast last: the state keeps only its form, so of two such spells the one that began to cool down later. */
function lastCast(m: Mage): Spell | undefined {
  const age = (x: Spell): number => spellCost(x).cooldown - m.cooldowns[m.build.spells.indexOf(x)];
  return m.build.spells.filter((x) => x.form === m.lastCastForm).sort((a, b) => age(a) - age(b))[0];
}

export class Mage3D {
  readonly root = new THREE.Group();
  /** Scene position of the staff's crystal, and its colour now. */
  readonly tip = new THREE.Vector3();
  tipColor: string;
  private side = new THREE.Group();
  private body = new THREE.Group();
  private head = new THREE.Group();
  private arms = [new THREE.Group(), new THREE.Group()];
  private boots: THREE.Mesh[] = [];
  private staff = new THREE.Group();
  private eyes: THREE.Mesh[] = [];
  private crystal: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private cape: THREE.Mesh<THREE.PlaneGeometry>;
  private capeLag = Array.from({ length: CAPE_ROWS + 1 }, () => new THREE.Vector2());
  private u: BodyUniforms = { uRim: { value: new THREE.Color() }, uFlash: { value: new THREE.Color() }, uSway: { value: new THREE.Vector3() } };
  private pal: Palette;
  private rand: () => number;
  private land: Landing = { landT: 0, wasAir: false };
  private yaw = 0;
  private run = 0;
  private lastX: number | null = null;
  private lastY = 0;
  private blink = 2;
  private deadT = 0;
  private now: Target | null = null;

  constructor(pal: Palette, rand: () => number) {
    this.pal = pal;
    this.rand = rand;
    this.tipColor = pal.ui;
    const std = (o: THREE.MeshStandardMaterialParameters, sway = false): THREE.MeshStandardMaterial => bodyMaterial(new THREE.MeshStandardMaterial(o), this.u, sway);
    const cloth = std({ vertexColors: true, roughness: 0.78 });
    const robeCloth = std({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide }, true);
    const skin = std({ color: '#e3a987', roughness: 0.6 });
    const hair = std({ color: '#cfc8bb', roughness: 0.9 });
    const gold = std({ color: pal.trim, roughness: 0.3, metalness: 0.75 });
    const leather = std({ color: '#3d2a1d', roughness: 0.7 });
    const wood = std({ color: '#6b4427', roughness: 0.75 });
    const mesh = <M extends THREE.Material>(g: THREE.BufferGeometry, m: M, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Mesh<THREE.BufferGeometry, M> => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z);
      o.castShadow = true;
      parent.add(o);
      return o;
    };

    mesh(robeGeometry(pal), robeCloth, this.body);
    mesh(new THREE.TorusGeometry(2.34, 0.34, 8, 28).rotateX(Math.PI / 2), leather, this.body, 0, 10.5, 0).scale.z = 0.94;
    mesh(new THREE.BoxGeometry(1.3, 1.1, 0.4), gold, this.body, 0, 10.5, 2.3);
    mesh(new THREE.BoxGeometry(1.2, 1.5, 0.9), leather, this.body, -1.9, 9.4, 1.4).rotation.y = -0.8;
    mesh(bands(new THREE.TorusGeometry(1.95, 0.55, 8, 24).rotateX(Math.PI / 2), [[99, pal.dark]]), cloth, this.body, 0, 15, 0);

    // The head: big enough to read at a distance.
    this.head.position.set(0, 16, 0.25);
    this.body.add(this.head);
    mesh(new THREE.SphereGeometry(2.25, 24, 18), skin, this.head, 0, 2, 0).scale.set(0.95, 1.05, 0.95);
    mesh(new THREE.SphereGeometry(0.52, 12, 10), skin, this.head, 0, 1.75, 2.25).scale.set(0.85, 0.95, 1.35);
    for (const s of [-1, 1]) {
      this.eyes.push(mesh(new THREE.SphereGeometry(0.33, 10, 8), new THREE.MeshBasicMaterial({ color: linear(pal.ui).clone().multiplyScalar(1.5) }), this.head, s * 0.85, 2.35, 1.95));
      mesh(new THREE.CapsuleGeometry(0.2, 0.85, 3, 8).rotateZ(Math.PI / 2 - s * 0.32), hair, this.head, s * 0.92, 2.95, 1.98);
      mesh(new THREE.CapsuleGeometry(0.3, 1.1, 3, 8).rotateZ(Math.PI / 2 + s * 0.5), hair, this.head, s * 0.75, 1.1, 2.15);
      mesh(new THREE.SphereGeometry(0.85, 10, 8), hair, this.head, s * 1.85, 1.5, -0.1).scale.set(0.55, 1.4, 1.1);
    }
    mesh(new THREE.SphereGeometry(2.35, 18, 14), hair, this.head, 0, 1.85, -0.55).scale.set(0.98, 1.2, 0.9);
    const beard = lathe([[0.02, -5.4], [0.5, -4.4], [1.15, -2.6], [1.6, -0.8], [1.5, 0.4], [0.6, 1.1], [0.02, 1.2]], 18);
    const bp = beard.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const y = bp.getY(i);
      const curl = 1 + 0.12 * Math.sin(Math.atan2(bp.getX(i), bp.getZ(i)) * 6 + y);
      bp.setXYZ(i, bp.getX(i) * curl, y, bp.getZ(i) * 0.62 * curl + Math.sin(y * 0.8) * 0.25);
    }
    beard.computeVertexNormals();
    mesh(beard, hair, this.head, 0, 0.45, 1.75).rotation.x = -0.12;
    mesh(hatGeometry(pal), std({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide }), this.head, 0, 3.05, -0.1).rotation.x = -0.1;
    mesh(new THREE.OctahedronGeometry(0.62), new THREE.MeshBasicMaterial({ color: linear(pal.ui).clone().multiplyScalar(1.3) }), this.head, 0, 4.4, 2.35);

    this.arms.forEach((arm, i) => {
      arm.position.set(i ? -2.35 : 2.35, 14, 0.1);
      this.body.add(arm);
      mesh(sleeveGeometry(pal), cloth, arm);
      mesh(new THREE.SphereGeometry(0.85, 12, 10), skin, arm, 0, -ARM, 0);
      this.boots.push(mesh(new THREE.CapsuleGeometry(1.05, 1.5, 4, 10).rotateX(Math.PI / 2).scale(1, 0.85, 1), leather, this.side, i ? -1.6 : 1.6, 0.85, 0.5));
    });

    // The staff: a crooked pole with a claw that holds the crystal.
    const pole = new THREE.CatmullRomCurve3([[0, -8, 0], [0.15, -3, 0.1], [-0.1, 2, 0], [0.1, 7.5, -0.1], [0, 9.6, 0]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    mesh(new THREE.TubeGeometry(pole, 20, 0.36, 7), wood, this.staff);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const claw = new THREE.CatmullRomCurve3([[0, 9.2, 0], [1.25, 10.3, 0], [1.3, 11.8, 0], [0.55, 13, 0]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      mesh(new THREE.TubeGeometry(claw, 10, 0.2, 5).rotateY(a), gold, this.staff);
    }
    mesh(new THREE.TorusGeometry(0.42, 0.2, 6, 12).rotateX(Math.PI / 2), gold, this.staff, 0, 9, 0);
    this.crystal = mesh(new THREE.OctahedronGeometry(1.05).scale(0.8, 1.25, 0.8), new THREE.MeshBasicMaterial(), this.staff, 0, 11.4, 0);
    this.body.add(this.staff);

    this.cape = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, CAPE_COLS, CAPE_ROWS), std({ color: pal.dark, roughness: 0.85, side: THREE.DoubleSide }));
    this.cape.castShadow = true;
    this.cape.frustumCulled = false;
    this.body.add(this.cape);

    this.side.add(this.body);
    this.root.add(this.side);
  }

  /** Moves the figure to a mage's state. `t` is the scene time. */
  update(m: Mage, dt: number, t: number): void {
    const first = this.lastX === null;
    // A respawn or a new round must not whip the cape across the arena.
    const jump = first || Math.abs(m.x - (this.lastX ?? 0)) > 30 || Math.abs(m.y - this.lastY) > 30;
    const vx = jump || dt <= 0 ? 0 : (m.x - (this.lastX ?? m.x)) / dt;
    const vy = jump || dt <= 0 ? 0 : (this.lastY - m.y) / dt;
    this.run += jump ? 0 : Math.abs(m.x - (this.lastX ?? m.x)) / 3.4;
    this.lastX = m.x;
    this.lastY = m.y;
    this.deadT = m.hp <= 0 ? this.deadT + dt : 0;
    stepLanding(this.land, m, dt);
    const pose = poseOf(m, this.land.landT);
    const ease = first ? 1 : 1 - Math.exp(-dt * (pose === 'dash' || pose === 'cast' || pose === 'castUp' || pose === 'hurt' ? 32 : 17));

    this.yaw += (Math.sign(m.facing || 1) * YAW - this.yaw) * (first ? 1 : 1 - Math.exp(-dt * 15));
    // The staff is always in the hand nearer to the viewer: the figure is mirrored as it turns past the viewer.
    const s = this.yaw >= 0 ? -1 : 1;
    this.root.position.set(m.x, up(m.y), 0);
    this.root.rotation.y = this.yaw;
    this.side.scale.x = s;

    const c = mageCenter(m);
    const dx = m.aimX - c.x;
    const dy = c.y - m.aimY;
    const len = Math.hypot(dx, dy) || 1;
    const aim = new THREE.Vector3((dx / len) * Math.cos(this.yaw) * s, dy / len, (dx / len) * Math.sin(this.yaw));
    const want = targetOf(pose, m, castFormOf(m), aim, this.run, t);
    const n = (this.now ??= want);
    if (n !== want) {
      for (const k of ['staffArm', 'freeArm', 'staff'] as const) n[k].lerp(want[k], ease).normalize();
      for (const k of ['lean', 'squash', 'lift'] as const) n[k] += (want[k] - n[k]) * ease;
      n.feet.forEach((f, i) => { n.feet[i] = f + (want.feet[i] - f) * ease; });
    }

    // Falls on its back, then sinks away.
    const fall = Math.min(1, this.deadT / 0.55);
    this.side.rotation.x = -fall * fall * 1.45;
    this.side.position.y = fall * 1.8;
    const gone = THREE.MathUtils.smoothstep(this.deadT, 0.9, 1.7);
    this.root.visible = gone < 1;
    this.root.scale.setScalar(1 - gone * 0.6);

    this.body.rotation.x = n.lean;
    this.body.scale.set(2 - n.squash, n.squash, 2 - n.squash);
    this.body.position.y = n.lift;
    this.head.rotation.x = -n.lean * 0.7 - (m.hp > 0 ? aim.y * 0.35 : 0);
    this.arms[0].quaternion.setFromUnitVectors(DOWN, n.staffArm);
    this.arms[1].quaternion.setFromUnitVectors(DOWN, n.freeArm);
    this.staff.position.copy(this.arms[0].position).addScaledVector(n.staffArm, ARM);
    this.staff.quaternion.setFromUnitVectors(UP, n.staff);
    this.boots.forEach((b, i) => {
      b.position.z = 0.5 + n.feet[i * 2];
      b.position.y = 0.85 + n.feet[i * 2 + 1];
      b.rotation.x = n.feet[i * 2 + 1] * 0.25;
    });

    this.blink -= dt;
    if (this.blink < -0.12) this.blink = 2 + this.rand() * 3;
    for (const e of this.eyes) e.scale.y = this.blink < 0 || m.hp <= 0 ? 0.12 : 1.25;

    this.cloth(jump, vx, vy, s, dt, t);
    this.glow(m, t);
    this.root.updateMatrixWorld(true);
    this.tip.setFromMatrixPosition(this.crystal.matrixWorld);
  }

  /** The robe's hem and the cape trail behind the motion; each lower row of the cape follows later. */
  private cloth(jump: boolean, vx: number, vy: number, s: number, dt: number, t: number): void {
    const local = THREE.MathUtils.clamp(vx, -90, 90);
    const back = -local * Math.sin(this.yaw);
    const sideways = -local * Math.cos(this.yaw) * s;
    const sway = this.u.uSway.value;
    const k = jump ? 1 : 1 - Math.exp(-dt * 9);
    sway.x += (sideways * 0.035 - sway.x) * k;
    sway.y += (back * 0.035 - sway.y) * k;
    sway.z = t * 4;
    const p = this.cape.geometry.attributes.position;
    let y = 15.1;
    let z = -1.5;
    let x = 0;
    for (let r = 0; r <= CAPE_ROWS; r++) {
      const f = r / CAPE_ROWS;
      const lag = this.capeLag[r];
      const follow = jump ? 1 : 1 - Math.exp(-dt * (16 - f * 10));
      lag.x += (back - lag.x) * follow;
      lag.y += (THREE.MathUtils.clamp(vy, -110, 80) - lag.y) * follow;
      const speed = Math.min(1, Math.hypot(lag.x, lag.y) / 45);
      const flutter = Math.sin(t * (3 + speed * 9) - r * 0.9) * (0.1 + speed * 0.4) * f;
      if (r > 0) {
        // Each row hangs from the one above; wind of the motion lifts it.
        const angle = THREE.MathUtils.clamp(0.16 - lag.x * 0.016, -0.05, 1.35) + flutter;
        const rise = THREE.MathUtils.clamp(-lag.y * 0.016, 0, 1.6) * f;
        const seg = 1.5;
        y -= Math.cos(angle + rise) * seg;
        z -= Math.max(0.05, Math.sin(angle + rise)) * seg;
        x += sideways * 0.002 * r;
      }
      const w = 2.3 + f * 3;
      for (let q = 0; q <= CAPE_COLS; q++) {
        const a = (q / CAPE_COLS) * 2 - 1;
        p.setXYZ(r * (CAPE_COLS + 1) + q, a * w + x, y, z + a * a * (1.7 - f * 0.4) + Math.sin(a * 7 + t * 2) * 0.22 * f);
      }
    }
    p.needsUpdate = true;
    this.cape.geometry.computeVertexNormals();
  }

  /** Status effects tint the whole body; the crystal takes the colour of the spell being cast. */
  private glow(m: Mage, t: number): void {
    const flash = this.u.uFlash.value.setRGB(0, 0, 0);
    const rim = this.u.uRim.value.copy(linear(this.pal.ui)).multiplyScalar(0.42);
    if (m.slowT > 0) flash.add(linear('#1d6fa8')).multiplyScalar(0.8);
    if (m.burnT > 0) flash.add(linear('#c8400c').clone().multiplyScalar(0.5 + 0.25 * Math.sin(t * 17)));
    if (m.shockT > 0 && Math.sin(t * 40) > 0.4) flash.add(linear('#8a4dff'));
    if (m.invulnT > 0) rim.set(this.pal.ui).multiplyScalar(3);
    if (m.hurtT > 0.12) flash.setScalar(1.6);
    const spell = m.casting ? m.build.spells[m.casting.slot] : m.castFlash < 0.3 ? lastCast(m) : undefined;
    this.tipColor = spell ? ELEMENT_COLOR[spell.element][2] : this.pal.ui;
    const power = m.casting ? 1.6 + 2 * Math.min(1, m.casting.t / (m.casting.need || BEAM.charge)) : m.castFlash < 0.3 ? 3 : 1.4;
    this.crystal.material.color.copy(linear(this.tipColor)).multiplyScalar(m.hp > 0 ? power : 0.2);
    this.crystal.rotation.y = t * 1.5;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }
}

/** A plain silhouette of a mage for the trail of a dash. */
export function ghostGeometry(): THREE.BufferGeometry {
  return lathe([[4.4, 0.5], [3.7, 5], [2.4, 10], [2.7, 14], [2.2, 16], [2.3, 18.6], [4.6, 19.2], [2.4, 19.8], [1.5, 23], [0.02, 27]], 18);
}
