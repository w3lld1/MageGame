// The 3D scene is built and stepped here without a browser: three.js needs WebGL only to draw.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createBot } from '../src/bot/bot.ts';
import { ARENAS } from '../src/rules/arena.ts';
import { ARENA, FORMS, SHIELD, ZONE } from '../src/rules/data.ts';
import { createGame, mageCenter, step, zoneSpots, type State } from '../src/rules/sim.ts';
import { PRESETS, spellCost } from '../src/rules/spell.ts';
import { follow, newCamera, toScreen } from '../src/client/camera.ts';
import { Fx } from '../src/client/fx.ts';
import { ELEMENT_COLOR, PALETTES, arenaLook } from '../src/client/look.ts';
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
  it.each(ARENAS.map((x, arena) => [x.name, arena] as const))('draws a whole bot match on «%s» with finite positions and no growing pile of objects', (_name, arena) => {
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
  }, 20_000);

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

  /** How far from a point the ribbons of one colour go, wu. */
  const reach = (world: World3D, color: string, from: { x: number; y: number }): number => {
    const { position, tint } = world.ribbons.mesh.geometry.attributes;
    const c = new THREE.Color(color);
    let far = 0;
    for (let i = 0; i < (world.ribbons.mesh.geometry.drawRange.count / 6) * 4; i++) {
      if (Math.abs(tint.getX(i) - c.r) > 1e-4 || Math.abs(tint.getY(i) - c.g) > 1e-4) continue;
      far = Math.max(far, Math.hypot(position.getX(i) - from.x, ARENA.h - position.getY(i) - from.y));
    }
    return far;
  };

  it('draws a placed zone with its reach in the owner colour and a star where an enemy sets it off', () => {
    const s = createGame([PRESETS[0], PRESETS[1]], 0);
    s.zones.push({ id: 900, owner: 1, spell: { form: 'zone', element: 'fire', mods: [] }, x: 120, y: 40, arm: -1, fuse: 2, radius: 14, damage: 0, rearm: false, drift: false });
    const world = new World3D();
    world.update(s, new Fx(), follow(newCamera(), s.mages, SCREEN, 0), 1 / 60, STILL);
    const at = { x: 120, y: 40 };
    expect(Math.abs(reach(world, PALETTES[1].robe, at) - 14)).toBeLessThan(0.7);
    expect(reach(world, PALETTES[0].robe, at)).toBe(0);
    expect(Math.abs(reach(world, ELEMENT_COLOR.fire[2], at) - 14 * ZONE.trigger)).toBeLessThan(0.7);
    world.dispose();
  });

  it('shows a held zone at its reach in the colour of its owner', () => {
    const s = createGame([PRESETS[0], PRESETS[1]], 0);
    const m = s.mages[1]; // the architect: a charged fire zone on slot 2
    m.casting = { slot: 2, t: 0.5, need: 0, max: 1, aimX: 150, aimY: 40 };
    const world = new World3D();
    world.update(s, new Fx(), follow(newCamera(), s.mages, SCREEN, 0), 1 / 60, STILL);
    const [spot] = zoneSpots(m, m.build.spells[2], 150, 40, 0.5);
    expect(reach(world, PALETTES[1].robe, spot)).toBeCloseTo(spot.radius + 0.4, 0);
    world.dispose();
  });

  it('draws projectiles, blocks, a shield and the lava where the rules have them', () => {
    const s = createGame([PRESETS[0], PRESETS[1]], 0);
    s.projectiles.push({ id: 900, owner: 0, spell: { form: 'projectile', element: 'fire', mods: [] }, x: 120, y: 40, vx: 0, vy: 0, damage: 10, bounces: 0, bounced: 0, life: 2, age: 0.2, homing: false, explode: false });
    s.blocks.push({ id: 901, owner: 0, element: 'ice', hp: 1, maxHp: 1, life: 9, explode: false, drift: false, contactCd: [0, 0], x: 60, y: 30, w: 4, h: 24 });
    s.lavaY = 100;
    s.mages[0].shieldT = 1;
    s.mages[0].shieldSpell = { form: 'shield', element: 'ice', mods: [] };
    const world = new World3D();
    const view = follow(newCamera(), s.mages, SCREEN, 0);
    for (let i = 0; i < 30; i++) world.update(s, new Fx(), view, 1 / 60, STILL); // a block grows to its full size
    world.scene.updateMatrixWorld(true);
    const kids = world.spells.group.children;
    const cores = kids.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.count > 0);
    expect(cores).toHaveLength(1);
    const m = new THREE.Matrix4();
    cores[0].getMatrixAt(0, m);
    expect(new THREE.Vector3().setFromMatrixPosition(m).toArray()).toEqual([120, ARENA.h - 40, 0]);
    const block = kids.find((o) => o instanceof THREE.Group) as THREE.Group;
    const box = new THREE.Box3().setFromObject(block.children[0]);
    expect(box.min.x).toBeCloseTo(60, 1);
    expect(box.max.x).toBeCloseTo(64, 1);
    expect(box.max.y).toBeCloseTo(ARENA.h - 30, 1);
    expect(box.min.y).toBeCloseTo(ARENA.h - 54, 1);
    expect(world.arena?.lava.position.y).toBe(ARENA.h - 100);
    const balls = kids.filter((o) => o.visible && o.scale.x === SHIELD.radius);
    expect(balls).toHaveLength(1);
    const c = mageCenter(s.mages[0]);
    expect(balls[0].position.toArray()).toEqual([c.x, ARENA.h - c.y, 0]);
    const lit: number[] = [];
    world.scene.traverse((o) => { if (o instanceof THREE.PointLight && o.intensity > 0) lit.push(o.position.x); });
    expect(lit).toContain(120);
    world.dispose();
  });

  it('grows a block in the same time at any frame rate, and not at all in a pause', () => {
    const size = (fps: number, dt = 1 / fps): number => {
      const s = createGame([PRESETS[0], PRESETS[1]], 0);
      s.blocks.push({ id: 1, owner: 0, element: 'ice', hp: 1, maxHp: 1, life: 9, explode: false, drift: false, contactCd: [0, 0], x: 60, y: 30, w: 4, h: 24 });
      const world = new World3D();
      const view = follow(newCamera(), s.mages, SCREEN, 0);
      for (let i = 0; i < fps / 20; i++) world.update(s, new Fx(), view, dt, STILL);
      const { x } = (world.spells.group.children.find((o) => o instanceof THREE.Group) as THREE.Group).scale;
      world.dispose();
      return x;
    };
    expect(size(240)).toBeCloseTo(size(60), 5);
    expect(size(60)).toBeGreaterThan(size(60, 0));
  });

  it('shows each mage at the pixel that the mouse aim uses', () => {
    const s = createGame([PRESETS[0], PRESETS[1]], 0);
    const world = new World3D();
    const view = follow(newCamera(), s.mages, SCREEN, 0);
    world.update(s, new Fx(), view, 1 / 60, STILL);
    world.scene.updateMatrixWorld(true);
    world.camera.updateMatrixWorld();
    s.mages.forEach((m, i) => {
      const n = new THREE.Vector3().setFromMatrixPosition(world.mages[i].root.matrixWorld).project(world.camera);
      const px = toScreen(view, m.x, m.y);
      expect((n.x + 1) / 2 * SCREEN.w).toBeCloseTo(px.x, 3);
      expect((1 - n.y) / 2 * SCREEN.h).toBeCloseTo(px.y, 3);
    });
    world.dispose();
  });

  it('swaps the arena, and gives each its own look', () => {
    const w = new World3D();
    w.setArena(0);
    const old = w.arena!.group;
    expect(w.setArena(0)).toBe(false);
    expect(w.setArena(1)).toBe(true);
    expect(old.parent).toBeNull();
    expect(w.arena!.group.parent).toBe(w.scene);
    w.dispose();
    expect(new Set(ARENAS.map((_, i) => arenaLook(i).zenith)).size).toBe(ARENAS.length);
    expect(arenaLook(-1)).toBe(arenaLook(0));
    expect(arenaLook(99)).toBe(arenaLook(0));
  });

  it('keeps the crystal in the colour of the spell just cast, also with two spells of one form', () => {
    const s = createGame([PRESETS[0], PRESETS[1]], 0);
    const m = s.mages[0];
    const spells = [{ form: 'projectile' as const, element: 'fire' as const, mods: [] }, { form: 'projectile' as const, element: 'ice' as const, mods: [] }];
    m.build = { ...m.build, spells: [...spells, ...m.build.spells.slice(2)] };
    Object.assign(m, { castFlash: 0.1, lastCastForm: 'projectile', cooldowns: [0.1, spellCost(spells[1]).cooldown - 0.1, 0, 0] });
    const world = new World3D();
    world.update(s, new Fx(), follow(newCamera(), s.mages, SCREEN, 0), 1 / 60, STILL);
    expect(world.mages[0].tipColor).toBe(ELEMENT_COLOR.ice[2]);
    world.dispose();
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
  /** Feeds `n` frames; `ms` may depend on the level, as on a real machine. */
  const run = (g: Governor, n: number, ms: number | ((level: number) => number)): void => { for (let i = 0; i < n; i++) g.frame(typeof ms === 'number' ? ms : ms(g.level)); };
  it('keeps the best picture on a fast machine, whatever single stalls it has', () => {
    for (const stall of [400, 1400, 5000]) {
      const g = new Governor();
      for (let i = 0; i < 20; i++) { run(g, 100, 16); g.frame(stall); }
      expect(g.level, `${stall} ms`).toBe(0);
    }
  });
  it('steps down until the frames are fast, and stays there', () => {
    const g = new Governor();
    run(g, 5000, (level) => [60, 45, 30, 16, 8][level]);
    expect(g.level).toBe(3);
  });
  it('skips a level when the machine is far too slow, and goes to the last one', () => {
    const g = new Governor();
    run(g, 7, 500);
    expect(g.level).toBe(2);
    run(g, 200, (level) => [500, 430, 340, 110, 55][level]);
    expect(g.level).toBe(QUALITY.length - 1);
  });
  it('gives the good picture back when a lower quality does not help: a 30 fps screen', () => {
    const g = new Governor();
    run(g, 5000, 33.3);
    expect(g.level).toBe(0);
  });
  it('does not judge the frames that build a new arena', () => {
    const g = new Governor();
    run(g, 100, 16);
    g.rest();
    g.frame(700);
    run(g, 2, 150);
    run(g, 200, 16);
    expect(g.level).toBe(0);
  });
});
