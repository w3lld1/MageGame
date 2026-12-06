// Acceptance scenarios of milestone m4-look (.claude/prds/m4-look.prd.md): a bigger ASCII cell, a camera that follows
// both mages, the frame built as data in Node, layered backdrops, light and more animation frames. The client modules
// are loaded through a variable and every call into them is wrapped: while a module or a name is missing, or the old
// signature throws, each scenario is red on an assertion, not on an import error. Scenario names are fixed: the loop's
// judge finds them by name.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createBot } from '../../src/bot/bot.ts';
import { ARENAS } from '../../src/rules/arena.ts';
import { ARENA, FORMS, ROW, type Form } from '../../src/rules/data.ts';
import { createGame, step, type GameEvent, type Projectile, type State } from '../../src/rules/sim.ts';
import { PRESETS } from '../../src/rules/spell.ts';

// The interface the PRD fixes, repeated here so the tests type-check before the client has it.
interface Cells {
  readonly cols: number;
  readonly rows: number;
  readonly ch: string[];
  readonly fg: string[];
  readonly bg: (string | null)[];
  clear(): void;
  put(x: number, y: number, ch: string, color: string): void;
  addLight(x: number, y: number, amount: number, color: string): void;
  resolve(): void;
}
interface CellsModule { Cells: new (cols: number, rows: number) => Cells }
interface Screen { w: number; h: number }
interface View { x: number; y: number; cols: number; rows: number; cellW: number; cellH: number }
interface Camera { view: View | null }
interface Point { x: number; y: number }
interface CameraModule {
  CELL_WU: { readonly x: number; readonly y: number };
  CELL_ASPECT: number;
  CELL_PX_MAX: number;
  MAGE_BOX: { readonly w: number; readonly h: number };
  newCamera(): Camera;
  follow(cam: Camera, mages: readonly Point[], screen: Screen, dt: number): View;
  toCell(v: View, x: number, y: number): { col: number; row: number };
  toWorld(v: View, px: number, py: number): Point;
}
interface Fx {
  consume(events: GameEvent[], s: State): void;
  update(dt: number): void;
}
interface FxModule { Fx: new () => Fx }
interface Palette { name: string; roles: Record<string, string>; ui: string }
interface Frame { view: View; world: Cells; hud: Cells; hudCellW: number; shake: Point }
interface Scene {
  p2Keyboard: boolean;
  draw(s: State, dt: number, screen: Screen, labels: [string, string], palettes: [Palette, Palette],
    showAim?: boolean[], paused?: boolean): Frame;
}
interface SceneModule { Scene: new (fx: Fx) => Scene; HUD_COLS: number; PALETTES: Palette[] }
type Pose = 'idle' | 'run' | 'jump' | 'fall' | 'hover' | 'cast' | 'castUp' | 'hurt' | 'wall' | 'land' | 'dash' | 'dead';
type SpriteFrame = ({ ch: string; role: string } | null)[][];
interface SpritesModule {
  SPRITE_W: number;
  SPRITE_H: number;
  mageFrame(p: { pose: Pose; frame: number; blink: boolean; form?: Form }): SpriteFrame;
}
interface ArenaLook { sky: string; far: string[]; ground: string[]; edge: string; wall: string[] }
interface BackdropLayer { depth: number; draw(cells: Cells, view: View, t: number): void }
interface BackdropModule {
  arenaLook(arena: number): ArenaLook;
  backdropLayers(arena: number): BackdropLayer[];
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FULL_HD: Screen = { w: 1920, h: 1080 };
const LABELS: [string, string] = ['Ты', 'Бот'];
const POSES: Pose[] = ['idle', 'run', 'jump', 'fall', 'hover', 'cast', 'castUp', 'hurt', 'wall', 'land', 'dash', 'dead'];
/** Feet of the two mages in the «close» scenario. */
const CLOSE: [Point, Point] = [{ x: 110, y: 50 * ROW }, { x: 130, y: 50 * ROW }];
const TOL = 0.01;
const LONG = 180_000;

async function load(rel: string): Promise<Record<string, unknown> | null> {
  const path = resolve(ROOT, rel);
  return import(/* @vite-ignore */ path).catch((e: unknown) => (console.error(e), null));
}

async function module<T>(rel: string, names: string[]): Promise<T> {
  const mod = await load(rel);
  expect(mod, `${rel} loads in Node`).not.toBeNull();
  for (const name of names) expect(mod?.[name], `${rel} exports ${name}`).toBeDefined();
  return mod as unknown as T;
}

const cellsMod = (): Promise<CellsModule> => module('src/client/cells.ts', ['Cells']);
const cameraMod = (): Promise<CameraModule> =>
  module('src/client/camera.ts', ['CELL_WU', 'CELL_ASPECT', 'CELL_PX_MAX', 'MAGE_BOX', 'newCamera', 'follow', 'toCell', 'toWorld']);
const fxMod = (): Promise<FxModule> => module('src/client/fx.ts', ['Fx']);
const sceneMod = (): Promise<SceneModule> => module('src/client/scene.ts', ['Scene', 'HUD_COLS', 'PALETTES']);
const spritesMod = (): Promise<SpritesModule> => module('src/client/sprites.ts', ['SPRITE_W', 'SPRITE_H', 'mageFrame']);
const backdropMod = (): Promise<BackdropModule> => module('src/client/backdrop.ts', ['arenaLook', 'backdropLayers']);

/** Runs `fn`; an exception (the old interface, a missing method) becomes a failed assertion. */
function attempt<T>(label: string, fn: () => T): T {
  let out: T | undefined;
  let error: unknown;
  try {
    out = fn();
  } catch (e) {
    error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  expect(error, `${label} runs without an exception`).toBeUndefined();
  return out as T;
}

/** A frame has the shape the PRD fixes. */
function checkFrame(f: Frame | undefined, label = 'frame'): Frame {
  expect(f, `${label} is returned`).toBeTypeOf('object');
  for (const key of ['view', 'world', 'hud', 'shake'] as const) expect(f?.[key], `${label}.${key}`).toBeTypeOf('object');
  expect(f?.hudCellW, `${label}.hudCellW`).toBeTypeOf('number');
  for (const layer of ['world', 'hud'] as const) {
    for (const key of ['ch', 'fg', 'bg'] as const) expect(Array.isArray(f?.[layer]?.[key]), `${label}.${layer}.${key} is an array`).toBe(true);
  }
  return f as Frame;
}

function newScene(m: SceneModule, fx: FxModule): { scene: Scene; fx: Fx } {
  return attempt('new Scene(new Fx())', () => {
    const f = new fx.Fx();
    return { scene: new m.Scene(f), fx: f };
  });
}

function draw(sc: Scene, s: State, m: SceneModule, screen: Screen = FULL_HD, showAim: boolean[] = [true, false]): Frame {
  return checkFrame(attempt('Scene.draw', () => sc.draw(s, 1 / 60, screen, LABELS, [m.PALETTES[0], m.PALETTES[1]], showAim)));
}

/** «Матч ботов» of the PRD: two bots on presets 0 and 1, one step per call. */
function botMatch(arena: number, seed: number): { s: State; tick(): GameEvent[] } {
  const s = createGame([PRESETS[0], PRESETS[1]], arena);
  const bots = [createBot(0, { skill: 0.7, seed }), createBot(1, { skill: 0.7, seed })];
  return { s, tick: () => step(s, [bots[0].think(s), bots[1].think(s)]) };
}

/** A fresh state on `arena` in the fight phase, the mages standing at `feet` (the spawns by default). */
function fightState(arena: number, feet?: readonly Point[]): State {
  const s = createGame([PRESETS[0], PRESETS[1]], arena);
  s.phase = 'fight';
  s.phaseT = 0;
  feet?.forEach((p, i) => {
    s.mages[i].x = p.x;
    s.mages[i].y = p.y;
    s.mages[i].aimX = p.x;
    s.mages[i].aimY = p.y - 8;
  });
  return s;
}

/** «Рамка мага»: MAGE_BOX around the feet, cut by the arena; null when nothing of it is in the arena. */
function mageBox(c: CameraModule, p: Point): { x0: number; x1: number; y0: number; y1: number } | null {
  const x0 = Math.max(0, p.x - c.MAGE_BOX.w / 2);
  const x1 = Math.min(ARENA.w, p.x + c.MAGE_BOX.w / 2);
  const y0 = Math.max(0, p.y - c.MAGE_BOX.h);
  const y1 = Math.min(ARENA.h, p.y);
  return x0 < x1 && y0 < y1 ? { x0, x1, y0, y1 } : null;
}

/** Both mage boxes lie inside the view rectangle `view.x .. view.x + cols * CELL_WU.x` (and the same for y). */
function expectBoxesInView(c: CameraModule, v: View, feet: readonly Point[], label: string): void {
  const vx1 = v.x + v.cols * c.CELL_WU.x;
  const vy1 = v.y + v.rows * c.CELL_WU.y;
  feet.forEach((p, i) => {
    const b = mageBox(c, p);
    if (!b) return;
    const inside = b.x0 >= v.x - TOL && b.x1 <= vx1 + TOL && b.y0 >= v.y - TOL && b.y1 <= vy1 + TOL;
    expect(inside, `${label}: box of mage ${i} (${b.x0.toFixed(2)}..${b.x1.toFixed(2)} x ${b.y0.toFixed(2)}..${b.y1.toFixed(2)}) ` +
      `in view ${v.x.toFixed(2)}..${vx1.toFixed(2)} x ${v.y.toFixed(2)}..${vy1.toFixed(2)}`).toBe(true);
  });
}

/** The view that shows the whole arena on `screen`: the arena fills the width, extra height goes on top. */
function wholeArenaView(c: CameraModule, screen: Screen = FULL_HD): View {
  const cellW = screen.w / (ARENA.w / c.CELL_WU.x);
  const cellH = cellW * c.CELL_ASPECT;
  return {
    x: 0, y: ARENA.h - (screen.h / cellH) * c.CELL_WU.y,
    cols: Math.ceil(screen.w / cellW), rows: Math.ceil(screen.h / cellH), cellW, cellH,
  };
}

/** World x of the screen centre. */
const centerX = (c: CameraModule, v: View, screen: Screen = FULL_HD): number => v.x + (screen.w / 2 / v.cellW) * c.CELL_WU.x;

/** Deterministic numbers in [0, 1) for sample points. */
function lcg(seed: number): () => number {
  let a = seed;
  return () => ((a = (a * 16807) % 2147483647) / 2147483647);
}

/** World rectangle of cell (col, row) of a view. */
function cellRect(c: CameraModule, v: View, col: number, row: number): { x0: number; x1: number; y0: number; y1: number } {
  const x0 = v.x + col * c.CELL_WU.x;
  const y0 = v.y + row * c.CELL_WU.y;
  return { x0, x1: x0 + c.CELL_WU.x, y0, y1: y0 + c.CELL_WU.y };
}

function inAnyBox(c: CameraModule, r: { x0: number; x1: number; y0: number; y1: number }, feet: readonly Point[]): boolean {
  return feet.some((p) => {
    const b = mageBox(c, p);
    return !!b && r.x0 < b.x1 && r.x1 > b.x0 && r.y0 < b.y1 && r.y1 > b.y0;
  });
}

const differs = (a: Cells, b: Cells, i: number): boolean => a.ch[i] !== b.ch[i] || a.fg[i] !== b.fg[i] || a.bg[i] !== b.bg[i];

test('m4-look: frame builds in node', async () => {
  const fxm = await fxMod();
  const cm = await cellsMod();
  const m = await sceneMod();
  const { scene } = newScene(m, fxm);
  const f = draw(scene, createGame([PRESETS[0], PRESETS[1]], 0), m, FULL_HD, [true, false]);
  expect(f.world, 'world is a Cells').toBeInstanceOf(cm.Cells);
  expect(f.hud, 'hud is a Cells').toBeInstanceOf(cm.Cells);
  expect(f.world.cols).toBe(f.view.cols);
  expect(f.world.rows).toBe(f.view.rows);
  for (const key of ['ch', 'fg', 'bg'] as const) expect(f.world[key].length, `world.${key} length`).toBe(f.world.cols * f.world.rows);
  expect(f.hud.cols).toBe(m.HUD_COLS);
  const filled = f.world.ch.filter((ch) => ch !== ' ').length;
  expect(filled, 'non-empty world cells').toBeGreaterThan(500);
});

test('m4-look: frame is deterministic', async () => {
  const fxm = await fxMod();
  const m = await sceneMod();
  const a = newScene(m, fxm);
  const b = newScene(m, fxm);
  const match = botMatch(1, 3);
  for (let i = 0; i < 300; i++) {
    const ev = match.tick();
    attempt('Fx.consume', () => { a.fx.consume(ev, match.s); b.fx.consume(ev, match.s); });
    attempt('Fx.update', () => { a.fx.update(1 / 60); b.fx.update(1 / 60); });
    const fa = draw(a.scene, match.s, m);
    const fb = draw(b.scene, match.s, m);
    const same = (x: unknown, y: unknown): boolean => JSON.stringify(x) === JSON.stringify(y);
    expect(same(fa.world.ch, fb.world.ch), `frame ${i}: world.ch`).toBe(true);
    expect(same(fa.world.fg, fb.world.fg), `frame ${i}: world.fg`).toBe(true);
    expect(same(fa.world.bg, fb.world.bg), `frame ${i}: world.bg`).toBe(true);
    expect(same(fa.hud.ch, fb.hud.ch), `frame ${i}: hud.ch`).toBe(true);
    expect(same(fa.hud.fg, fb.hud.fg), `frame ${i}: hud.fg`).toBe(true);
    expect(fa.shake, `frame ${i}: shake`).toEqual(fb.shake);
    expect(fa.view, `frame ${i}: view`).toEqual(fb.view);
  }
}, LONG);

test('m4-look: frame builds fast enough', async () => {
  const fxm = await fxMod();
  const m = await sceneMod();
  const { scene, fx } = newScene(m, fxm);
  const match = botMatch(0, 1);
  let spent = 0;
  for (let i = 0; i < 360; i++) {
    const ev = match.tick();
    attempt('Fx.consume', () => fx.consume(ev, match.s));
    attempt('Fx.update', () => fx.update(1 / 60));
    const t0 = performance.now();
    const f = draw(scene, match.s, m);
    if (i >= 60) spent += performance.now() - t0;
    expect(f.world.cols).toBeGreaterThan(0);
  }
  expect(spent / 300, 'mean ms per draw on full HD').toBeLessThanOrEqual(8);
}, LONG);

test('m4-look: cell is at least 14 px on full hd', async () => {
  const c = await cameraMod();
  const pairs: [Point, Point][] = [
    [{ x: 4, y: 120 }, { x: 236, y: 36 }],
    [{ x: 4, y: 36 }, { x: 236, y: 120 }],
    ...ARENAS.map((a) => [a.spawns[0], a.spawns[1]] as [Point, Point]),
  ];
  for (const feet of pairs) {
    const v = attempt('follow', () => c.follow(c.newCamera(), feet, FULL_HD, 1 / 60));
    const label = `feet ${JSON.stringify(feet)}`;
    expect(v.cellW, `${label}: cellW`).toBeGreaterThanOrEqual(14);
    expectBoxesInView(c, v, feet, label);
  }
});

test('m4-look: camera shows part of arena when mages are close', async () => {
  const c = await cameraMod();
  const v = attempt('follow', () => c.follow(c.newCamera(), CLOSE, FULL_HD, 1 / 60));
  expect(v.cellW, 'cellW').toBeGreaterThanOrEqual(20);
  expect(v.cols * c.CELL_WU.x, 'view width, wu').toBeLessThanOrEqual(160);
  expectBoxesInView(c, v, CLOSE, 'close');
});

test('m4-look: camera follows smoothly', async () => {
  const c = await cameraMod();
  const cam = attempt('newCamera', () => c.newCamera());
  const views: View[] = [];
  for (let i = 0; i < 120; i++) views.push({ ...attempt('follow', () => c.follow(cam, CLOSE, FULL_HD, 1 / 60)) });
  expect(views[119], 'a still scene gives the same view').toEqual(views[118]);
  const moved: [Point, Point] = [CLOSE[0], { x: CLOSE[1].x + 10, y: CLOSE[1].y }];
  const before = centerX(c, views[119]);
  const one = { ...attempt('follow', () => c.follow(cam, moved, FULL_HD, 1 / 60)) };
  const shift = centerX(c, one) - before;
  expect(shift, 'centre shift after one frame, wu').toBeGreaterThan(0);
  expect(shift, 'centre shift after one frame, wu').toBeLessThan(2.5);
  let v = one;
  for (let i = 1; i < 60; i++) v = { ...attempt('follow', () => c.follow(cam, moved, FULL_HD, 1 / 60)) };
  const target = attempt('follow', () => c.follow(c.newCamera(), moved, FULL_HD, 1 / 60));
  expect(Math.abs(v.x - target.x), 'view.x after 60 frames').toBeLessThanOrEqual(0.25);
  expect(Math.abs(v.y - target.y), 'view.y after 60 frames').toBeLessThanOrEqual(0.25);
  expect(Math.abs(v.cellW - target.cellW), 'cellW after 60 frames').toBeLessThanOrEqual(0.1);
});

test('m4-look: both mages stay in frame during a match', async () => {
  const c = await cameraMod();
  for (let arena = 0; arena < ARENAS.length; arena++) {
    const match = botMatch(arena, 1);
    const cam = attempt('newCamera', () => c.newCamera());
    for (let i = 0; i < 60 * 60; i++) {
      match.tick();
      const feet = match.s.mages.map((mg) => ({ x: mg.x, y: mg.y }));
      const v = attempt('follow', () => c.follow(cam, feet, FULL_HD, 1 / 60));
      const label = `arena ${arena}, frame ${i}`;
      expect(v.cellW, `${label}: cellW`).toBeGreaterThanOrEqual(14);
      expect(v.x, `${label}: left edge`).toBeGreaterThanOrEqual(-TOL);
      expect(v.x + (v.cols - 1) * c.CELL_WU.x, `${label}: right edge`).toBeLessThanOrEqual(ARENA.w + TOL);
      expect(v.y + (v.rows - 1) * c.CELL_WU.y, `${label}: bottom edge`).toBeLessThanOrEqual(ARENA.h + TOL);
      expectBoxesInView(c, v, feet, label);
    }
  }
}, LONG);

test('m4-look: mouse maps through camera', async () => {
  const c = await cameraMod();
  const close = attempt('follow', () => c.follow(c.newCamera(), CLOSE, FULL_HD, 1 / 60));
  const r = lcg(11);
  for (const [name, v] of [['close', close], ['whole arena', wholeArenaView(c)]] as const) {
    for (let i = 0; i < 20; i++) {
      const col = r() * v.cols;
      const row = r() * v.rows;
      const w = attempt('toWorld', () => c.toWorld(v, col * v.cellW, row * v.cellH));
      const back = attempt('toCell', () => c.toCell(v, w.x, w.y));
      expect(Math.abs(back.col - col), `${name}: col of point ${i}`).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(back.row - row), `${name}: row of point ${i}`).toBeLessThanOrEqual(1e-9);
      const px = r() * ARENA.w;
      const py = r() * ARENA.h;
      const cell = attempt('toCell', () => c.toCell(v, px, py));
      const again = attempt('toWorld', () => c.toWorld(v, cell.col * v.cellW, cell.row * v.cellH));
      expect(Math.abs(again.x - px), `${name}: x of world point ${i}`).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(again.y - py), `${name}: y of world point ${i}`).toBeLessThanOrEqual(1e-9);
    }
    const mid = attempt('toWorld', () => c.toWorld(v, FULL_HD.w / 2, FULL_HD.h / 2));
    expect(Math.abs(mid.x - (v.x + (FULL_HD.w / 2 / v.cellW) * c.CELL_WU.x)), `${name}: centre x`).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(mid.y - (v.y + (FULL_HD.h / 2 / v.cellH) * c.CELL_WU.y)), `${name}: centre y`).toBeLessThanOrEqual(1e-9);
  }
});

test('m4-look: frame is drawn through the camera', async () => {
  const fxm = await fxMod();
  const c = await cameraMod();
  const m = await sceneMod();
  const { scene } = newScene(m, fxm);
  const f = draw(scene, fightState(0, CLOSE), m);
  expect(f.view.cellW, 'cellW of the scene camera').toBeGreaterThanOrEqual(20);
  CLOSE.forEach((p, i) => {
    const b = mageBox(c, p);
    expect(b).not.toBeNull();
    const a = attempt('toCell', () => c.toCell(f.view, b!.x0, b!.y0));
    const z = attempt('toCell', () => c.toCell(f.view, b!.x1, b!.y1));
    const colors = new Set(Object.values(m.PALETTES[i].roles));
    let hits = 0;
    for (let row = Math.max(0, Math.floor(a.row)); row <= Math.min(f.world.rows - 1, Math.floor(z.row)); row++) {
      for (let col = Math.max(0, Math.floor(a.col)); col <= Math.min(f.world.cols - 1, Math.floor(z.col)); col++) {
        if (colors.has(f.world.fg[row * f.world.cols + col])) hits++;
      }
    }
    expect(hits, `cells of mage ${i} in its box with a palette colour`).toBeGreaterThanOrEqual(20);
  });
});

test('m4-look: hud does not zoom', async () => {
  const fxm = await fxMod();
  const m = await sceneMod();
  const a = newScene(m, fxm);
  const b = newScene(m, fxm);
  const sa = fightState(0, CLOSE);
  const sb = fightState(0, ARENAS[0].spawns);
  let fa = draw(a.scene, sa, m);
  let fb = draw(b.scene, sb, m);
  for (let i = 1; i < 10; i++) {
    fa = draw(a.scene, sa, m);
    fb = draw(b.scene, sb, m);
  }
  expect(Math.abs(fa.view.cellW - fb.view.cellW), 'world zoom differs').toBeGreaterThan(3);
  expect(fa.hud.ch, 'hud.ch').toEqual(fb.hud.ch);
  expect(fa.hud.fg, 'hud.fg').toEqual(fb.hud.fg);
  expect(fa.hudCellW, 'hudCellW').toBeCloseTo(16, 9);
  const lines: string[] = [];
  for (let row = 0; row < fa.hud.rows; row++) lines.push(fa.hud.ch.slice(row * fa.hud.cols, (row + 1) * fa.hud.cols).join(''));
  const text = lines.join('\n');
  expect(text.split('ЖИЗНЬ').length - 1, '«ЖИЗНЬ» in the HUD').toBeGreaterThanOrEqual(2);
  for (const label of LABELS) expect(text.includes(label), `label «${label}» in the HUD`).toBe(true);
});

test('m4-look: world is strict ascii', async () => {
  const fxm = await fxMod();
  const m = await sceneMod();
  for (let arena = 0; arena < ARENAS.length; arena++) {
    const { scene, fx } = newScene(m, fxm);
    const match = botMatch(arena, 1);
    let outro = false;
    // 20 s from the intro on, then, if no round has ended yet, mage 1 falls and the round end is drawn too.
    for (let i = 0; i < 20 * 60 + 4 * 60; i++) {
      if (i === 20 * 60 && !outro) match.s.mages[1].hp = 0;
      if (i >= 20 * 60 && outro && match.s.phase !== 'outro') break;
      const ev = match.tick();
      if (match.s.phase === 'outro') outro = true;
      attempt('Fx.consume', () => fx.consume(ev, match.s));
      attempt('Fx.update', () => fx.update(1 / 60));
      const f = draw(scene, match.s, m);
      if (i % 10 !== 0) continue;
      const bad = f.world.ch.findIndex((ch) => ch.length !== 1 || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) > 0x7e);
      expect(bad, `arena ${arena}, frame ${i}: first non-ASCII world cell ${JSON.stringify(f.world.ch[bad])}`).toBe(-1);
    }
    expect(outro, `arena ${arena}: the round end was drawn`).toBe(true);
  }
}, LONG);

test('m4-look: mage sprite fits the camera box', async () => {
  const c = await cameraMod();
  const sp = await spritesMod();
  expect(sp.SPRITE_W * c.CELL_WU.x, 'sprite width, wu').toBeLessThanOrEqual(c.MAGE_BOX.w);
  expect(sp.SPRITE_H * c.CELL_WU.y, 'sprite height, wu').toBeLessThanOrEqual(c.MAGE_BOX.h);
  expect(sp.SPRITE_W).toBeGreaterThanOrEqual(8);
  expect(sp.SPRITE_H).toBeGreaterThanOrEqual(10);
  for (const pose of POSES) {
    const forms: (Form | undefined)[] = pose === 'cast' || pose === 'castUp' ? [undefined, ...FORMS] : [undefined];
    for (const form of forms) {
      for (const blink of [false, true]) {
        for (let frame = 0; frame < 48; frame++) {
          const label = `${pose}${form ? ` ${form}` : ''} frame ${frame}${blink ? ' blink' : ''}`;
          const out = attempt('mageFrame', () => sp.mageFrame({ pose, frame, blink, form }));
          expect(out.length, `${label}: rows`).toBe(sp.SPRITE_H);
          for (const line of out) {
            expect(line.length, `${label}: cells in a row`).toBe(sp.SPRITE_W);
            for (const cell of line) {
              if (!cell) continue;
              const code = cell.ch.charCodeAt(0);
              expect(cell.ch.length === 1 && code >= 0x21 && code <= 0x7e, `${label}: char ${JSON.stringify(cell.ch)}`).toBe(true);
            }
          }
        }
      }
    }
  }
});

test('m4-look: mage has more animation frames', async () => {
  const sp = await spritesMod();
  const key = (f: SpriteFrame): string => f.map((line) => line.map((cell) => cell?.ch ?? ' ').join('')).join('\n');
  const frames = (pose: Pose, form?: Form): string[] =>
    Array.from({ length: 48 }, (_, frame) => key(attempt('mageFrame', () => sp.mageFrame({ pose, frame, blink: false, form }))));
  const distinct = (...sets: string[][]): number => new Set(sets.flat()).size;
  expect(distinct(frames('idle')), 'idle frames').toBeGreaterThanOrEqual(4);
  expect(distinct(frames('run')), 'run frames').toBeGreaterThanOrEqual(8);
  expect(distinct(frames('jump'), frames('fall')), 'jump and fall frames').toBeGreaterThanOrEqual(4);
  expect(distinct(frames('hurt')), 'hurt frames').toBeGreaterThanOrEqual(3);
  const dead = frames('dead');
  expect(distinct(dead), 'death frames').toBeGreaterThanOrEqual(8);
  expect(dead[9], 'death frame 9 = frame 8').toBe(dead[8]);
  expect(dead[47], 'death frame 47 = frame 8').toBe(dead[8]);
  const castSets = new Set<string>();
  for (const form of FORMS) {
    const cast = frames('cast', form);
    expect(distinct(cast), `cast frames of ${form}`).toBeGreaterThanOrEqual(4);
    castSets.add([...new Set(cast)].sort().join('\n\n'));
  }
  expect(castSets.size, 'forms with their own cast animation').toBeGreaterThanOrEqual(3);
});

test('m4-look: backdrop has parallax layers', async () => {
  const cm = await cellsMod();
  const c = await cameraMod();
  const bd = await backdropMod();
  const v = wholeArenaView(c);
  const moved: View = { ...v, x: v.x + 20 * c.CELL_WU.x };
  for (let arena = 0; arena < ARENAS.length; arena++) {
    const layers = attempt('backdropLayers', () => bd.backdropLayers(arena));
    expect(layers.length, `arena ${arena}: layers`).toBeGreaterThanOrEqual(3);
    const depths = layers.map((l) => l.depth);
    expect(new Set(depths).size, `arena ${arena}: depths differ`).toBe(depths.length);
    layers.forEach((layer, li) => {
      const label = `arena ${arena}, layer ${li} (depth ${layer.depth})`;
      expect(layer.depth > 0 && layer.depth < 1, `${label}: 0 < depth < 1`).toBe(true);
      const first = attempt('new Cells', () => new cm.Cells(v.cols, v.rows));
      const second = attempt('new Cells', () => new cm.Cells(v.cols, v.rows));
      attempt('layer.draw', () => { layer.draw(first, v, 0); first.resolve(); layer.draw(second, moved, 0); second.resolve(); });
      const filled = first.ch.filter((ch) => ch !== ' ').length;
      expect(filled / (v.cols * v.rows), `${label}: share of cells it draws`).toBeGreaterThanOrEqual(0.03);
      let best = 0;
      for (let s = Math.ceil(20 * layer.depth - 1); s <= Math.floor(20 * layer.depth + 1); s++) {
        let compared = 0;
        let same = 0;
        for (let row = 0; row < v.rows; row++) {
          for (let col = 0; col + s < v.cols; col++) {
            const a = first.ch[row * v.cols + col + s];
            const b = second.ch[row * v.cols + col];
            if (a === ' ' && b === ' ') continue;
            compared++;
            if (a === b) same++;
          }
        }
        if (compared > 0) best = Math.max(best, same / compared);
      }
      expect(best, `${label}: the moved drawing is the first one shifted by about ${(20 * layer.depth).toFixed(1)} columns`).toBeGreaterThanOrEqual(0.9);
    });
  }
});

test('m4-look: each arena has its own look', async () => {
  const cm = await cellsMod();
  const c = await cameraMod();
  const bd = await backdropMod();
  const looks = ARENAS.map((_, i) => attempt('arenaLook', () => bd.arenaLook(i)));
  expect(new Set(looks.map((l) => l.sky)).size, 'sky colours differ').toBe(ARENAS.length);
  expect(new Set(looks.map((l) => l.ground[0])).size, 'ground[0] colours differ').toBe(ARENAS.length);
  const v = wholeArenaView(c);
  const drawn = ARENAS.map((_, i) => attempt('backdrop', () => {
    const cells = new cm.Cells(v.cols, v.rows);
    for (const layer of bd.backdropLayers(i)) layer.draw(cells, v, 0);
    cells.resolve();
    return cells;
  }));
  for (let i = 0; i < drawn.length; i++) {
    for (let j = i + 1; j < drawn.length; j++) {
      let diff = 0;
      for (let k = 0; k < v.cols * v.rows; k++) if (drawn[i].ch[k] !== drawn[j].ch[k] || drawn[i].fg[k] !== drawn[j].fg[k]) diff++;
      expect(diff / (v.cols * v.rows), `backdrops of arenas ${i} and ${j} differ`).toBeGreaterThanOrEqual(0.25);
    }
  }
});

test('m4-look: ground and walls have texture', async () => {
  const fxm = await fxMod();
  const c = await cameraMod();
  const m = await sceneMod();
  for (let arena = 0; arena < ARENAS.length; arena++) {
    const { scene } = newScene(m, fxm);
    const feet = ARENAS[arena].spawns;
    const f = draw(scene, fightState(arena), m, FULL_HD, [false, false]);
    const v = f.view;
    const w = f.world;
    const body: { ch: string; fg: string }[] = [];
    const top: string[] = [];
    const pillar: string[] = [];
    // A platform's top row is the row that holds its top edge; its body is the rows below that down to the row that
    // holds its bottom edge. A cell belongs to a platform when its centre x lies inside it.
    for (const p of ARENAS[arena].platforms) {
      const r0 = Math.floor(attempt('toCell', () => c.toCell(v, p.x, p.y)).row);
      const r1 = Math.floor(attempt('toCell', () => c.toCell(v, p.x, p.y + p.h - 1e-6)).row);
      for (let row = Math.max(0, r0); row <= Math.min(w.rows - 1, r1); row++) {
        for (let col = 0; col < w.cols; col++) {
          const rect = cellRect(c, v, col, row);
          const cx = (rect.x0 + rect.x1) / 2;
          if (cx < p.x || cx >= p.x + p.w || inAnyBox(c, rect, feet)) continue;
          const i = row * w.cols + col;
          if (p.w < 8) {
            const cy = (rect.y0 + rect.y1) / 2;
            if (cy >= p.y && cy < p.y + p.h) pillar.push(w.ch[i]);
          } else if (row === r0) top.push(w.ch[i]);
          else body.push({ ch: w.ch[i], fg: w.fg[i] });
        }
      }
    }
    expect(body.length, `arena ${arena}: platform body cells`).toBeGreaterThan(0);
    expect(new Set(body.map((b) => b.ch)).size, `arena ${arena}: chars of platform bodies`).toBeGreaterThanOrEqual(4);
    expect(new Set(body.map((b) => b.fg)).size, `arena ${arena}: colours of platform bodies`).toBeGreaterThanOrEqual(2);
    const count = new Map<string, number>();
    for (const b of body) count.set(b.ch, (count.get(b.ch) ?? 0) + 1);
    const common = [...count].sort((a, b) => b[1] - a[1])[0][0];
    expect(top.filter((ch) => ch === common).length, `arena ${arena}: top-row cells with the body's commonest char ${JSON.stringify(common)}`).toBe(0);
    if (ARENAS[arena].platforms.some((p) => p.w < 8)) {
      expect(new Set(pillar).size, `arena ${arena}: chars of the pillars`).toBeGreaterThanOrEqual(2);
    }
  }
});

test('m4-look: spells and lava cast light', async () => {
  const fxm = await fxMod();
  const c = await cameraMod();
  const m = await sceneMod();
  const plain = draw(newScene(m, fxm).scene, fightState(0), m);
  const withShot = fightState(0);
  const shot: Projectile = {
    id: withShot.nextId++, owner: 0, spell: { form: 'projectile', element: 'fire', mods: [] },
    x: 120, y: 40, vx: 0, vy: 0, damage: 10, bounces: 0, bounced: 0, life: 2, age: 0.2, homing: false, explode: false,
  };
  withShot.projectiles.push(shot);
  const lit = draw(newScene(m, fxm).scene, withShot, m);
  expect(lit.view, 'both scenes have the same view').toEqual(plain.view);
  const at = attempt('toCell', () => c.toCell(lit.view, 120, 40));
  const pc = Math.floor(at.col);
  const pr = Math.floor(at.row);
  let changed = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const col = pc + dx;
      const row = pr + dy;
      if ((dx === 0 && dy === 0) || col < 0 || row < 0 || col >= lit.world.cols || row >= lit.world.rows) continue;
      const i = row * lit.world.cols + col;
      if (lit.world.ch[i] !== plain.world.ch[i] || lit.world.fg[i] !== plain.world.fg[i]) changed++;
    }
  }
  expect(changed, 'cells around the fire projectile that change').toBeGreaterThanOrEqual(10);

  const low = fightState(0);
  low.lavaY = 200;
  const high = fightState(0);
  high.lavaY = 100;
  const dark = draw(newScene(m, fxm).scene, low, m);
  const glow = draw(newScene(m, fxm).scene, high, m);
  expect(glow.view, 'both lava scenes have the same view').toEqual(dark.view);
  const surface = Math.floor(attempt('toCell', () => c.toCell(glow.view, 0, 100)).row);
  let total = 0;
  let diff = 0;
  for (let row = surface - 3; row < surface; row++) {
    if (row < 0 || row >= glow.world.rows) continue;
    for (let col = 0; col < glow.world.cols; col++) {
      const i = row * glow.world.cols + col;
      total++;
      if (glow.world.ch[i] !== dark.world.ch[i] || glow.world.fg[i] !== dark.world.fg[i]) diff++;
    }
  }
  expect(total, 'cells in the three rows above the lava').toBeGreaterThan(0);
  expect(diff / total, 'share of cells above the lava that the lava lights').toBeGreaterThanOrEqual(0.3);
});

test('m4-look: hit effects are bigger', async () => {
  const fxm = await fxMod();
  const m = await sceneMod();
  const a = newScene(m, fxm);
  const b = newScene(m, fxm);
  const s = fightState(0);
  attempt('Fx.consume', () => a.fx.consume([{ type: 'hit', mage: 1, damage: 20, element: 'fire', x: 120, y: 60 }], s));
  let fa: Frame | undefined;
  let fb: Frame | undefined;
  for (let i = 0; i < 9; i++) {
    attempt('Fx.update', () => { a.fx.update(1 / 60); b.fx.update(1 / 60); });
    fa = draw(a.scene, s, m);
    fb = draw(b.scene, s, m);
  }
  if (!fa || !fb) throw new Error('unreachable');
  expect(fa.view, 'both scenes have the same view').toEqual(fb.view);
  let n = 0;
  let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity;
  for (let i = 0; i < fa.world.ch.length; i++) {
    if (!differs(fa.world, fb.world, i)) continue;
    n++;
    const col = i % fa.world.cols;
    const row = Math.floor(i / fa.world.cols);
    c0 = Math.min(c0, col); c1 = Math.max(c1, col); r0 = Math.min(r0, row); r1 = Math.max(r1, row);
  }
  expect(n, 'cells the hit changes after 0.15 s').toBeGreaterThanOrEqual(60);
  expect(c1 - c0 + 1, 'columns the hit spans').toBeGreaterThanOrEqual(12);
  expect(r1 - r0 + 1, 'rows the hit spans').toBeGreaterThanOrEqual(6);
});
