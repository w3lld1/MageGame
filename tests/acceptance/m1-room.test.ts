// Acceptance scenarios of milestone m1-room (.claude/prds/m1-room.prd.md): the offline room module src/server/room.ts.
// The module is loaded through a variable: while the file does not exist, every scenario is red on its first
// assertion, not on an import error. Scenario names are fixed: the loop's judge finds them by name.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createBot } from '../../src/bot/bot.ts';
import { createGame, step, NO_INPUT, type GameEvent, type Input, type State } from '../../src/rules/sim.ts';
import { PRESETS, type Build } from '../../src/rules/spell.ts';

// The interface the PRD fixes, repeated here so the tests type-check before the module exists.
type Seat = 0 | 1;
interface Snapshot { state: State; events: GameEvent[]; ack: [number, number] }
type Entry = { ok: true; code: string; seat: Seat } | { ok: false; error: 'not-found' | 'full' | 'bad-build' | 'bad-arena'; message: string };
interface Room {
  readonly code: string;
  readonly arena: number;
  status(): 'waiting' | 'fight' | 'over';
  input(seat: Seat, raw: unknown): void;
  tick(): Snapshot | null;
  leave(seat: Seat): void;
  state(): State | null;
}
interface Lobby {
  create(build: unknown, arena: unknown): Entry;
  join(code: string, build: unknown): Entry;
  room(code: string): Room | null;
}
interface RoomModule { createLobby(makeCode?: () => string): Lobby }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROOM_FILE = resolve(ROOT, 'src/server/room.ts');
const CLEAN_FILE = resolve(ROOT, 'src/rules/clean.ts');

// Only a missing file reads as a red scenario; a module that is there but does not load fails the run as an error.
async function load(file: string): Promise<Record<string, unknown> | null> {
  if (!existsSync(file)) return null;
  const path = file;
  return import(/* @vite-ignore */ path);
}

async function lobby(codes: string[] = ['room1', 'room2', 'room3']): Promise<Lobby> {
  const mod = (await load(ROOM_FILE)) as RoomModule | null;
  expect(mod).not.toBeNull();
  expect(typeof mod?.createLobby).toBe('function');
  let i = 0;
  return (mod as RoomModule).createLobby(() => codes[i++ % codes.length]);
}

const A: Build = PRESETS[0];
const B: Build = PRESETS[1];
/** Four spells with two expensive modifiers each: far over BUILD_BUDGET. */
const OVER_BUDGET: Build = {
  name: 'Жадный',
  movement: 'hover',
  spells: [
    { form: 'projectile', element: 'fire', mods: ['homing', 'charge'] },
    { form: 'beam', element: 'ice', mods: ['homing', 'explode'] },
    { form: 'zone', element: 'lightning', mods: ['split', 'charge'] },
    { form: 'projectile', element: 'ice', mods: ['homing', 'split'] },
  ],
};

function ok(e: Entry): { code: string; seat: Seat } {
  expect(e.ok, JSON.stringify(e)).toBe(true);
  return e as { ok: true; code: string; seat: Seat };
}

/** A room with two players in it, the fight already started. */
async function duel(arena = 1): Promise<{ lobby: Lobby; room: Room }> {
  const l = await lobby();
  const { code } = ok(l.create(A, arena));
  ok(l.join(code, B));
  const room = l.room(code);
  expect(room).not.toBeNull();
  return { lobby: l, room: room as Room };
}

/** Deterministic varied inputs: moves, jumps, dashes, aims and casts that change every few ticks. */
function script(seed: number): (tick: number, seat: Seat) => Input {
  return (tick, seat) => {
    const k = Math.floor(tick / 7) * 31 + seat * 17 + seed;
    const bit = (n: number): boolean => ((k >> n) & 1) === 1;
    return {
      mx: [-1, 0, 1][k % 3],
      jump: bit(2) && bit(4),
      dash: k % 23 === 0,
      aimX: (k * 13) % 240,
      aimY: (k * 7) % 120,
      cast: [k % 5 === 0, k % 11 === 1, k % 13 === 2, k % 17 === 3],
    };
  };
}

/** Feeds both seats one scripted input per tick and collects every snapshot. */
function drive(room: Room, ticks: number, inputs: (tick: number, seat: Seat) => Input): Snapshot[] {
  const snaps: Snapshot[] = [];
  for (let t = 1; t <= ticks; t++) {
    room.input(0, { seq: t, input: inputs(t, 0) });
    room.input(1, { seq: t, input: inputs(t, 1) });
    const s = room.tick();
    if (s) snaps.push(s);
  }
  return snaps;
}

function untilSnapshot(room: Room): Snapshot {
  for (let i = 0; i < 4; i++) {
    const s = room.tick();
    if (s) return s;
  }
  throw new Error('no snapshot in 4 ticks');
}

test('m1-room: create waits for second player', async () => {
  const l = await lobby(['abc234']);
  const e = ok(l.create(A, 1));
  expect(e.seat).toBe(0);
  expect(e.code).toBe('abc234');
  const room = l.room(e.code);
  expect(room).not.toBeNull();
  expect(room?.status()).toBe('waiting');
  expect(room?.arena).toBe(1);
  expect(room?.code).toBe('abc234');
  expect(room?.tick()).toBeNull();
  expect(room?.state()).toBeNull();
});

test('m1-room: join starts the fight', async () => {
  const l = await lobby();
  const { code } = ok(l.create(A, 2));
  const j = ok(l.join(code, B));
  expect(j.seat).toBe(1);
  expect(j.code).toBe(code);
  const room = l.room(code) as Room;
  expect(room.status()).toBe('fight');
  const snap = untilSnapshot(room);
  expect(snap.state.arena).toBe(2);
  expect(snap.state.mages).toHaveLength(2);
  expect(snap.state.mages[0].build.name).toBe(A.name);
  expect(snap.state.mages[1].build.name).toBe(B.name);
  expect(snap.ack).toEqual([0, 0]);

  // A snapshot and state() are copies: changing them does not change the room.
  snap.state.mages[0].hp = -999;
  const st = room.state() as State;
  expect(st.mages[0].hp).not.toBe(-999);
  st.mages[1].hp = -999;
  expect(untilSnapshot(room).state.mages[1].hp).not.toBe(-999);
});

test('m1-room: bad build is refused', async () => {
  const l = await lobby();
  const bad = l.create(OVER_BUDGET, 0);
  expect(bad.ok).toBe(false);
  expect(bad.ok === false && bad.error).toBe('bad-build');
  expect(bad.ok === false && bad.message.length > 0).toBe(true);

  const { code } = ok(l.create(A, 0));
  const refused = l.join(code, OVER_BUDGET);
  expect(refused.ok).toBe(false);
  expect(refused.ok === false && refused.error).toBe('bad-build');
  expect(refused.ok === false && refused.message.length > 0).toBe(true);
  expect(l.room(code)?.status()).toBe('waiting');
  expect(l.join(code, B).ok).toBe(true);

  // The arena is checked on create as well: an integer index into ARENAS.
  for (const arena of [-1, 99, 1.5, '1', null]) {
    const e = l.create(A, arena);
    expect(e.ok).toBe(false);
    expect(e.ok === false && e.error).toBe('bad-arena');
    expect(e.ok === false && e.message.length > 0).toBe(true);
  }
});

test('m1-room: unknown code is refused', async () => {
  const l = await lobby();
  const e = l.join('nosuch', A);
  expect(e.ok).toBe(false);
  expect(e.ok === false && e.error).toBe('not-found');
  expect(e.ok === false && e.message.length > 0).toBe(true);
  expect(l.room('nosuch')).toBeNull();
});

test('m1-room: third player is refused', async () => {
  const inputs = script(3);
  const { lobby: l, room } = await duel();
  const control = (await duel()).room;
  const before = drive(room, 50, inputs);
  expect(drive(control, 50, inputs)).toEqual(before);

  const e = l.join(room.code, PRESETS[2]);
  expect(e.ok).toBe(false);
  expect(e.ok === false && e.error).toBe('full');
  expect(e.ok === false && e.message.length > 0).toBe(true);
  expect(room.status()).toBe('fight');
  expect(drive(room, 200, inputs)).toEqual(drive(control, 200, inputs));
});

test('m1-room: snapshot every second tick', async () => {
  const { room } = await duel();
  const ticks: number[] = [];
  for (let i = 0; i < 10; i++) {
    const s = room.tick();
    if (s) ticks.push(s.state.tick);
  }
  expect(ticks).toEqual([2, 4, 6, 8, 10]);
});

test('m1-room: room steps the rules itself', async () => {
  const inputs = script(5);
  const { room } = await duel(2);
  const snaps = drive(room, 600, inputs);
  const local = createGame([A, B], 2);
  const events: GameEvent[] = [];
  const byTick = new Map<number, { state: State; events: GameEvent[] }>();
  for (let t = 1; t <= 600; t++) {
    events.push(...step(local, [inputs(t, 0), inputs(t, 1)]));
    if (t % 2 === 0) byTick.set(t, { state: structuredClone(local), events: events.splice(0) });
  }
  expect(snaps).toHaveLength(300);
  for (const s of snaps) {
    const want = byTick.get(s.state.tick);
    expect(want, `tick ${s.state.tick}`).toBeDefined();
    expect(s.state).toEqual(want?.state);
    expect(s.events).toEqual(want?.events);
  }
  expect(room.state()).toEqual(local);
});

test('m1-room: ack reports last applied input', async () => {
  const { room } = await duel();
  room.input(1, { seq: 7, input: { ...NO_INPUT, mx: 1 } });
  const s = untilSnapshot(room);
  expect(s.ack[1]).toBe(7);
  expect(s.ack[0]).toBe(0);
  room.input(0, { seq: 3, input: NO_INPUT });
  const s2 = untilSnapshot(room);
  expect(s2.ack).toEqual([3, 7]);
});

test('m1-room: queued presses are not lost', async () => {
  const { room } = await duel(1);
  // Past the intro (1.5 s = 90 ticks), standing on the ground, one tick before an even one.
  for (let i = 0; i < 101; i++) room.tick();
  const before = room.state() as State;
  expect(before.phase).toBe('fight');
  expect(before.mages[0].grounded).toBe(true);

  room.input(0, { seq: 1, input: { ...NO_INPUT, jump: true } });
  room.input(0, { seq: 2, input: { ...NO_INPUT, cast: [false, false, false, false] } });
  room.input(0, { seq: 3, input: { ...NO_INPUT, cast: [false, false, false, false] } });
  const s = room.tick();
  expect(s).not.toBeNull();
  expect(s?.ack[0]).toBe(2);
  expect(s?.state.mages[0].grounded).toBe(false);
  expect(s?.state.mages[0].y).toBeLessThan(before.mages[0].y);
  expect(s?.events.some((e) => e.type === 'jump' && e.mage === 0)).toBe(true);
});

test('m1-room: bad input is cleaned', async () => {
  const { room } = await duel();
  const junk: unknown[] = [
    null, 42, 'jump', [],
    { seq: 'x', input: { mx: 'abc', jump: 'yes', aimX: Number.NaN, aimY: 1e308, cast: 'zzz', extra: { a: 1 } } },
    { seq: Number.NaN, input: { mx: 1e9, aimX: Number.POSITIVE_INFINITY, cast: [1, 'a', null, true, true] } },
    { seq: -5, input: { mx: -1e9 }, junk: true },
    { seq: 2 ** 60, input: null },
  ];
  let snap: Snapshot | null = null;
  for (const raw of junk) {
    expect(() => room.input(0, raw)).not.toThrow();
    expect(() => room.input(1, raw)).not.toThrow();
    expect(() => { snap = room.tick() ?? snap; }).not.toThrow();
  }
  for (let i = 0; i < 2; i++) snap = room.tick() ?? snap;
  expect(snap).not.toBeNull();
  for (const m of (snap as unknown as Snapshot).state.mages) {
    expect(m.prev.mx).toBeGreaterThanOrEqual(-1);
    expect(m.prev.mx).toBeLessThanOrEqual(1);
    expect(Number.isFinite(m.prev.aimX) && Number.isFinite(m.prev.aimY)).toBe(true);
    expect(Number.isFinite(m.x) && Number.isFinite(m.y)).toBe(true);
  }
});

test('m1-room: leave before fight reopens room', async () => {
  const { lobby: l, room } = await duel(2);
  for (let i = 0; i < 10; i++) room.tick();
  expect(room.state()?.phase).toBe('intro');
  room.leave(1);
  expect(room.status()).toBe('waiting');
  expect(l.room(room.code)).toBe(room);
  expect(room.arena).toBe(2);
  expect(room.tick()).toBeNull();
  const again = ok(l.join(room.code, PRESETS[2]));
  expect(again.seat).toBe(1);
  expect(room.status()).toBe('fight');
  const s = untilSnapshot(room);
  expect(s.state.tick).toBe(2);
  expect(s.state.mages[1].build.name).toBe(PRESETS[2].name);

  // The creator leaves in the intro: the one who stays takes seat 0.
  const second = await duel(1);
  second.room.tick();
  second.room.leave(0);
  expect(second.room.status()).toBe('waiting');
  ok(second.lobby.join(second.room.code, PRESETS[2]));
  const s2 = untilSnapshot(second.room);
  expect(s2.state.mages[0].build.name).toBe(B.name);
  expect(s2.state.mages[1].build.name).toBe(PRESETS[2].name);

  // A creator who is alone and leaves deletes the room.
  const l2 = await lobby(['solo1']);
  const { code } = ok(l2.create(A, 0));
  l2.room(code)?.leave(0);
  expect(l2.room(code)).toBeNull();
  const e = l2.join(code, B);
  expect(e.ok === false && e.error).toBe('not-found');
});

test('m1-room: leave mid-match gives win to other', async () => {
  const { room } = await duel();
  for (let i = 0; i < 120; i++) room.tick();
  expect(room.state()?.phase).toBe('fight');
  room.leave(0);
  expect(room.status()).toBe('over');
  const s = untilSnapshot(room);
  expect(s.state.phase).toBe('over');
  expect(s.state.matchWinner).toBe(1);
  expect(s.state.matchOver).toBe(true);
});

test('m1-room: leave after match keeps result', async () => {
  for (const seat of [0, 1] as const) {
    const { room } = await duel(1);
    // A bot plays seat 0 against an idle seat 1 and wins in about a thousand ticks.
    const bot = createBot(0, { skill: 0.9, seed: 1 });
    let seq = 0;
    for (let i = 0; i < 20000 && room.status() !== 'over'; i++) {
      const st = room.state();
      if (st) room.input(0, { seq: ++seq, input: bot.think(st) });
      room.tick();
    }
    expect(room.status()).toBe('over');
    const end = room.state() as State;
    expect(end.phase).toBe('over');
    expect(end.matchWinner).toBe(0);
    room.leave(seat);
    for (let i = 0; i < 4; i++) room.tick();
    const after = room.state() as State;
    expect(after.matchWinner).toBe(end.matchWinner);
    expect(after.wins).toEqual(end.wins);
    expect(after.matchOver).toBe(end.matchOver);
    expect(room.status()).toBe('over');
  }
});

test('m1-room: room is deterministic', async () => {
  const inputs = script(11);
  const a = (await duel(2)).room;
  const b = (await duel(2)).room;
  const sa = drive(a, 3000, inputs);
  const sb = drive(b, 3000, inputs);
  expect(sa).toHaveLength(1500);
  expect(sa).toEqual(sb);
});

test('m1-room: room does not import client', async () => {
  expect(existsSync(ROOM_FILE), 'src/server/room.ts exists').toBe(true);
  const seen = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s*['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]/g)) {
      const next = resolve(dirname(file), m[1] ?? m[2]);
      expect(next.startsWith(resolve(ROOT, 'src/client')), `${file} imports ${next}`).toBe(false);
      if (existsSync(next)) walk(next);
    }
  };
  walk(ROOM_FILE);
  expect(seen.has(CLEAN_FILE), 'room.ts uses src/rules/clean.ts').toBe(true);

  const clean = await load(CLEAN_FILE);
  expect(clean).not.toBeNull();
  for (const name of ['cleanInput', 'cleanSeq', 'cleanBuild', 'takeInput']) expect(typeof clean?.[name], name).toBe('function');
  expect(typeof clean?.MAX_QUEUE).toBe('number');
});
