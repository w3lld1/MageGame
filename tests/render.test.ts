// The 3D scene is built and stepped here without a browser: three.js needs WebGL only to draw.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createBot } from '../src/bot/bot.ts';
import { ARENAS } from '../src/rules/arena.ts';
import { ARENA, FORMS } from '../src/rules/data.ts';
import { createGame, step, type State } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { follow, newCamera } from '../src/client/camera.ts';
import { Fx } from '../src/client/fx.ts';
import { Governor, QUALITY } from '../src/client/render/quality.ts';
import { World3D } from '../src/client/render/world3d.ts';

const SCREEN = { w: 1280, h: 720 };
const STILL = { x: 0, y: 0 };

function runner(arena: number): { s: State; world: World3D; tick: () => void } {
  const s = createGame([PRESETS[0], PRESETS[1]], arena);
  const bots = [createBot(0, { skill: 0.9, seed: 5 }), createBot(1, { skill: 0.9, seed: 6 })];
  const fx = new Fx();
  const cam = newCamera();
  const world = new World3D();
  return {
    s, world,
    tick() {
      fx.consume(step(s, [bots[0].think(s), bots[1].think(s)]), s);
      fx.emit(s, 1 / 60);
      fx.update(1 / 60);
      world.update(s, fx, follow(cam, s.mages, SCREEN, 1 / 60), 1 / 60, STILL);
    },
  };
}

const count = (o: THREE.Object3D): number => { let n = 0; o.traverse(() => n++); return n; };

describe('3D world', () => {
  it('draws a whole bot match on every arena with finite positions and no growing pile of objects', () => {
    for (let arena = 0; arena < ARENAS.length; arena++) {
      const r = runner(arena);
      r.tick();
      const start = count(r.world.scene);
      const seen = new Set<string>();
      for (let i = 0; i < 60 * 45 && r.s.phase !== 'over'; i++) {
        r.tick();
        for (const m of r.s.mages) if (m.castFlash === 0 && m.lastCastForm) seen.add(m.lastCastForm);
        for (const m of r.world.mages) expect(Number.isFinite(m.tip.x + m.tip.y + m.tip.z)).toBe(true);
      }
      expect(seen.size).toBeGreaterThan(1);
      const { points, ribbons } = r.world;
      for (const g of [points.mesh.geometry, ribbons.mesh.geometry]) {
        expect((g.attributes.position.array as Float32Array).every(Number.isFinite)).toBe(true);
      }
      r.s.blocks = [];
      r.s.phase = 'over';
      r.tick();
      expect(count(r.world.scene)).toBe(start);
      r.world.dispose();
    }
  });

  it('puts the paving of every platform exactly on its collision rectangle', () => {
    for (let arena = 0; arena < ARENAS.length; arena++) {
      const world = new World3D();
      world.setArena(arena);
      const stone = world.arena?.group.getObjectByName('stone') as THREE.Mesh;
      const p = stone.geometry.attributes.position;
      for (const r of ARENAS[arena].platforms) {
        // Vertices in the front half of this platform, between its side edges.
        const box = new THREE.Box3();
        for (let i = 0; i < p.count; i++) {
          const v = new THREE.Vector3().fromBufferAttribute(p, i);
          const y = ARENA.h - v.y;
          if (v.z > -0.4 && v.z < 5 && v.x > r.x - 0.5 && v.x < r.x + r.w + 0.5 && y > r.y - 0.5 && y < r.y + r.h + 0.5) box.expandByPoint(v);
        }
        expect(ARENA.h - box.max.y, `arena ${arena}: top`).toBeCloseTo(r.y, 0);
        expect(box.min.x, `arena ${arena}: left`).toBeCloseTo(r.x, 0);
        expect(box.max.x, `arena ${arena}: right`).toBeCloseTo(r.x + r.w, 0);
      }
      world.dispose();
    }
  });

  it('points the staff at the aim while casting, for both facings', () => {
    for (const side of [1, -1]) {
      for (const form of FORMS.filter((f) => f !== 'shield')) {
        const s = createGame([PRESETS[0], PRESETS[1]], 0);
        const world = new World3D();
        const m = s.mages[0];
        Object.assign(m, { x: 120, y: 80, facing: side, aimX: 120 + side * 60, aimY: 40, castFlash: 0.1, lastCastForm: form, grounded: true, vx: 0 });
        const view = follow(newCamera(), s.mages, SCREEN, 0);
        world.update(s, new Fx(), view, 1 / 60, STILL);
        const { tip } = world.mages[0];
        expect(Math.sign(tip.x - 120), `${form} ${side}: ahead`).toBe(side);
        expect(tip.y, `${form} ${side}: up`).toBeGreaterThan(ARENA.h - 80 + 14);
        world.dispose();
      }
    }
  });

  it('removes a fallen mage from sight and brings it back on its feet', () => {
    const s = createGame([PRESETS[0], PRESETS[1]], 0);
    const world = new World3D();
    const view = follow(newCamera(), s.mages, SCREEN, 0);
    const run = (n: number): void => { for (let i = 0; i < n; i++) world.update(s, new Fx(), view, 1 / 60, STILL); };
    run(1);
    s.mages[0].hp = 0;
    run(120);
    expect(world.mages[0].root.visible).toBe(false);
    s.mages[0].hp = 100;
    run(1);
    expect(world.mages[0].root.visible).toBe(true);
    expect(world.mages[0].root.scale.x).toBe(1);
    world.dispose();
  });
});

describe('Governor', () => {
  const run = (g: Governor, n: number, ms: number): void => { for (let i = 0; i < n; i++) g.frame(ms); };
  it('keeps the best picture on a fast machine and ignores stalls', () => {
    const g = new Governor();
    run(g, 2000, 16);
    run(g, 50, 5000);
    expect(g.level).toBe(0);
  });
  it('steps down one level at a time while frames are slow, to the last level and no further', () => {
    const g = new Governor();
    run(g, 70, 40);
    expect(g.level).toBe(1);
    const none = new Governor();
    run(none, 40, 200);
    expect(none.level, 'far too slow: two levels at once').toBe(2);
    run(g, 5000, 40);
    expect(g.level).toBe(QUALITY.length - 1);
  });
});
