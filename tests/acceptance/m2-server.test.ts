// Acceptance scenarios of milestone m2-server (.claude/prds/m2-server.prd.md): the room server behind a WebSocket.
// The server modules are loaded through a variable: while a file does not exist, every scenario is red on its first
// assertion, not on an import error. The tests connect with the WebSocket client built into Node 22. Scenario names
// are fixed: the loop's judge finds them by name.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { createGame, step, NO_INPUT, type GameEvent, type Input, type State } from '../../src/rules/sim.ts';
import { PRESETS, type Build } from '../../src/rules/spell.ts';

// The interface the PRD fixes, repeated here so the tests type-check before the modules exist.
type Seat = 0 | 1;
type ServerMessage =
  | { t: 'seat'; v: number; code: string; seat: Seat }
  | { t: 'refused'; v: number; error: string; message: string }
  | { t: 'snap'; v: number; state: State; events: GameEvent[]; ack: number }
  | { t: 'left'; v: number; seat: Seat; status: 'waiting' | 'fight' | 'over' };
type Snap = Extract<ServerMessage, { t: 'snap' }>;
interface Limits { maxRooms: number; waitTicks: number; maxMessageBytes: number; seqJump: number }
interface ServerOptions { port?: number; manual?: boolean; makeCode?: () => string; limits?: Partial<Limits> }
interface RoomServer {
  readonly port: number;
  step(n?: number): void;
  received(): number;
  rooms(): number;
  close(): Promise<void>;
}
interface ServerModule { startServer(options?: ServerOptions): Promise<RoomServer> }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SERVER_DIR = resolve(ROOT, 'src/server');
const SERVER_FILE = resolve(SERVER_DIR, 'server.ts');
const PROTOCOL_FILE = resolve(SERVER_DIR, 'protocol.ts');
const LIMITS_FILE = resolve(SERVER_DIR, 'limits.ts');
const MAIN_FILE = resolve(SERVER_DIR, 'main.ts');
const ROOM_FILE = resolve(SERVER_DIR, 'room.ts');
const WAIT_MS = 3000;

// Only a missing file reads as a red scenario; a module that is there but does not load fails the run as an error.
async function load(file: string): Promise<Record<string, unknown> | null> {
  if (!existsSync(file)) return null;
  const path = file;
  return import(/* @vite-ignore */ path);
}

async function protocol(): Promise<number> {
  const mod = await load(PROTOCOL_FILE);
  expect(mod, 'src/server/protocol.ts exists').not.toBeNull();
  expect(typeof mod?.PROTOCOL).toBe('number');
  return mod?.PROTOCOL as number;
}

const servers: RoomServer[] = [];
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.close();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

function codes(prefix: string): () => string {
  let i = 0;
  return () => `${prefix}${++i}`;
}

async function start(options: ServerOptions = {}): Promise<RoomServer> {
  const mod = (await load(SERVER_FILE)) as ServerModule | null;
  expect(mod, 'src/server/server.ts exists').not.toBeNull();
  expect(typeof mod?.startServer).toBe('function');
  await protocol();
  const server = await (mod as ServerModule).startServer({ port: 0, manual: true, makeCode: codes('room'), ...options });
  servers.push(server);
  expect(server.port).toBeGreaterThan(0);
  return server;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Polls `cond` until it holds or `ms` pass; the caller asserts the result, so a wait never ends in a timeout. */
async function until(cond: () => boolean, ms = WAIT_MS): Promise<boolean> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) return false;
    await sleep(1);
  }
  return true;
}

interface Client {
  ws: WebSocket;
  msgs: ServerMessage[];
  closed: boolean;
  send(msg: unknown): void;
}

async function connect(port: number): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.push(ws);
  const c: Client = {
    ws,
    msgs: [],
    closed: false,
    send: (msg) => ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)),
  };
  ws.addEventListener('message', (e) => c.msgs.push(JSON.parse(String(e.data)) as ServerMessage));
  ws.addEventListener('close', () => { c.closed = true; });
  await new Promise<void>((done) => {
    ws.addEventListener('open', () => done());
    ws.addEventListener('error', () => done());
  });
  expect(ws.readyState, `connected to port ${port}`).toBe(WebSocket.OPEN);
  return c;
}

/** The first message from index `from` on that matches, or null after the wait. */
async function next<T extends ServerMessage>(c: Client, match: (m: ServerMessage) => m is T, from = 0): Promise<T | null> {
  const find = (): T | undefined => c.msgs.slice(from).find(match);
  await until(() => find() !== undefined);
  return find() ?? null;
}

const isSeat = (m: ServerMessage): m is Extract<ServerMessage, { t: 'seat' }> => m.t === 'seat';
const isRefused = (m: ServerMessage): m is Extract<ServerMessage, { t: 'refused' }> => m.t === 'refused';
const isLeft = (m: ServerMessage): m is Extract<ServerMessage, { t: 'left' }> => m.t === 'left';
const isSnap = (m: ServerMessage): m is Snap => m.t === 'snap';
const snapAt = (tick: number) => (m: ServerMessage): m is Snap => m.t === 'snap' && m.state.tick === tick;
const snaps = (c: Client): Snap[] => c.msgs.filter(isSnap);

async function seated(c: Client, from = 0): Promise<{ code: string; seat: Seat }> {
  const m = await next(c, isSeat, from);
  expect(m, `seat for ${JSON.stringify(c.msgs)}`).not.toBeNull();
  return m as { code: string; seat: Seat };
}

async function refused(c: Client, from = 0): Promise<{ error: string; message: string }> {
  const m = await next(c, isRefused, from);
  expect(m, `refused for ${JSON.stringify(c.msgs)}`).not.toBeNull();
  return m as { error: string; message: string };
}

/** Waits until the server has parsed `n` client messages in all. */
async function receivedAtLeast(server: RoomServer, n: number): Promise<void> {
  expect(await until(() => server.received() >= n), `received() reached ${n}, is ${server.received()}`).toBe(true);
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

interface Duel { server: RoomServer; v: number; code: string; p0: Client; p1: Client }

/** A server with one room and two players in it, the fight started and no tick stepped yet. */
async function duel(options: ServerOptions = {}, arena = 1, server?: RoomServer): Promise<Duel> {
  const s = server ?? (await start(options));
  const v = await protocol();
  const p0 = await connect(s.port);
  p0.send({ t: 'create', v, build: A, arena });
  const { code, seat } = await seated(p0);
  expect(seat).toBe(0);
  const p1 = await connect(s.port);
  p1.send({ t: 'join', v, code, build: B });
  expect((await seated(p1)).seat).toBe(1);
  return { server: s, v, code, p0, p1 };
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

/** Sends both players one scripted input per tick over the wire, steps once it arrived, returns each player's snaps. */
async function play(d: Duel, ticks: number, inputs: (tick: number, seat: Seat) => Input): Promise<[Snap[], Snap[]]> {
  let expected = d.server.received();
  for (let t = 1; t <= ticks; t++) {
    d.p0.send({ t: 'in', v: d.v, seq: t, input: inputs(t, 0) });
    d.p1.send({ t: 'in', v: d.v, seq: t, input: inputs(t, 1) });
    expected += 2;
    await receivedAtLeast(d.server, expected);
    d.server.step();
  }
  const last = ticks - (ticks % 2);
  expect(await next(d.p0, snapAt(last)), `seat 0 snap at tick ${last}`).not.toBeNull();
  expect(await next(d.p1, snapAt(last)), `seat 1 snap at tick ${last}`).not.toBeNull();
  return [snaps(d.p0), snaps(d.p1)];
}

test('m2-server: create gives code and seat', async () => {
  const server = await start({ makeCode: codes('abc') });
  const v = await protocol();
  const c = await connect(server.port);
  c.send({ t: 'create', v, build: A, arena: 1 });
  const s = await seated(c);
  expect(s.code).toBe('abc1');
  expect(s.seat).toBe(0);
  expect(server.rooms()).toBe(1);
});

test('m2-server: join starts the fight', async () => {
  const d = await duel({}, 2);
  d.server.step(2);
  for (const c of [d.p0, d.p1]) {
    const s = await next(c, isSnap);
    expect(s, 'snap after step(2)').not.toBeNull();
    expect(s?.state.arena).toBe(2);
    expect(s?.state.mages).toHaveLength(2);
    expect(s?.state.mages[0].build.name).toBe(A.name);
    expect(s?.state.mages[1].build.name).toBe(B.name);
    expect(s?.ack).toBe(0);
  }
});

test('m2-server: refusal keeps connection', async () => {
  const server = await start();
  const v = await protocol();
  const c = await connect(server.port);
  c.send({ t: 'join', v, code: 'nosuch', build: A });
  const r1 = await refused(c);
  expect(r1.error).toBe('not-found');
  expect(r1.message.length).toBeGreaterThan(0);

  let from = c.msgs.length;
  c.send({ t: 'create', v, build: OVER_BUDGET, arena: 0 });
  const r2 = await refused(c, from);
  expect(r2.error).toBe('bad-build');
  expect(r2.message.length).toBeGreaterThan(0);
  expect(c.closed).toBe(false);

  from = c.msgs.length;
  c.send({ t: 'create', v, build: A, arena: 0 });
  expect((await seated(c, from)).seat).toBe(0);
  expect(server.rooms()).toBe(1);
});

test('m2-server: third player is refused', async () => {
  const d = await duel();
  const c = await connect(d.server.port);
  c.send({ t: 'join', v: d.v, code: d.code, build: PRESETS[2] });
  const r = await refused(c);
  expect(r.error).toBe('full');
  expect(r.message.length).toBeGreaterThan(0);
  d.server.step(4);
  for (const p of [d.p0, d.p1]) expect(await next(p, snapAt(4)), 'fight goes on').not.toBeNull();
  expect(snaps(d.p1).at(-1)?.state.mages[1].build.name).toBe(B.name);
});

test('m2-server: snapshot every second tick', async () => {
  const d = await duel();
  d.server.step(10);
  for (const p of [d.p0, d.p1]) {
    expect(await next(p, snapAt(10)), 'snap at tick 10').not.toBeNull();
    await sleep(100);
    expect(snaps(p).map((s) => s.state.tick)).toEqual([2, 4, 6, 8, 10]);
  }
});

test('m2-server: ack is per player', async () => {
  const d = await duel();
  const before = d.server.received();
  d.p1.send({ t: 'in', v: d.v, seq: 7, input: { ...NO_INPUT, mx: 1 } });
  await receivedAtLeast(d.server, before + 1);
  d.server.step(2);
  expect((await next(d.p1, snapAt(2)))?.ack).toBe(7);
  expect((await next(d.p0, snapAt(2)))?.ack).toBe(0);
});

test('m2-server: server steps the rules like local run', async () => {
  const inputs = script(5);
  const d = await duel({}, 2);
  const [s0, s1] = await play(d, 400, inputs);

  const local = createGame([A, B], 2);
  const events: GameEvent[] = [];
  const byTick = new Map<number, { state: State; events: GameEvent[] }>();
  for (let t = 1; t <= 400; t++) {
    events.push(...step(local, [inputs(t, 0), inputs(t, 1)]));
    if (t % 2 === 0) byTick.set(t, JSON.parse(JSON.stringify({ state: local, events: events.splice(0) })));
  }
  for (const list of [s0, s1]) {
    expect(list).toHaveLength(200);
    for (const s of list) {
      const want = byTick.get(s.state.tick);
      expect(want, `tick ${s.state.tick}`).toBeDefined();
      expect(s.state).toEqual(want?.state);
      expect(s.events).toEqual(want?.events);
    }
  }
});

test('m2-server: leave in intro reopens room', async () => {
  const d = await duel();
  d.server.step(2);
  expect((await next(d.p0, snapAt(2)))?.state.phase).toBe('intro');
  d.p1.ws.close();
  const left = await next(d.p0, isLeft);
  expect(left, 'left after seat 1 closed').not.toBeNull();
  expect({ seat: left?.seat, status: left?.status }).toEqual({ seat: 0, status: 'waiting' });

  const c = await connect(d.server.port);
  c.send({ t: 'join', v: d.v, code: d.code, build: PRESETS[2] });
  expect((await seated(c)).seat).toBe(1);
  const from = d.p0.msgs.length;
  d.server.step(2);
  const s = await next(d.p0, isSnap, from);
  expect(s, 'fight goes on after rejoin').not.toBeNull();
  expect(s?.state.tick).toBe(2);
  expect(s?.state.mages[1].build.name).toBe(PRESETS[2].name);
  expect((await next(c, isSnap))?.state.tick).toBe(2);
});

test('m2-server: creator leaves in intro, other takes seat 0', async () => {
  const d = await duel();
  d.server.step(2);
  expect(await next(d.p1, snapAt(2))).not.toBeNull();
  d.p0.ws.close();
  const left = await next(d.p1, isLeft);
  expect(left, 'left after seat 0 closed').not.toBeNull();
  expect({ seat: left?.seat, status: left?.status }).toEqual({ seat: 0, status: 'waiting' });

  const c = await connect(d.server.port);
  c.send({ t: 'join', v: d.v, code: d.code, build: PRESETS[2] });
  expect((await seated(c)).seat).toBe(1);
  const before = d.server.received();
  const from = d.p1.msgs.length;
  d.p1.send({ t: 'in', v: d.v, seq: 3, input: NO_INPUT });
  await receivedAtLeast(d.server, before + 1);
  d.server.step(2);
  const moved = await next(d.p1, isSnap, from);
  expect(moved, 'snap for the player who moved to seat 0').not.toBeNull();
  expect(moved?.ack).toBe(3);
  expect(moved?.state.mages[0].build.name).toBe(B.name);
  const fresh = await next(c, isSnap);
  expect(fresh, 'snap for the new player').not.toBeNull();
  expect(fresh?.ack).toBe(0);
});

test('m2-server: leave mid-match gives win to other', async () => {
  const d = await duel();
  d.server.step(120);
  expect((await next(d.p1, snapAt(120)))?.state.phase).toBe('fight');
  d.p0.ws.close();
  const left = await next(d.p1, isLeft);
  expect(left, 'left after seat 0 closed').not.toBeNull();
  expect(left?.status).toBe('over');
  const from = d.p1.msgs.indexOf(left as ServerMessage);
  d.server.step(2);
  const s = await next(d.p1, isSnap, from);
  expect(s, 'snap after left').not.toBeNull();
  expect(s?.state.matchWinner).toBe(1);
  expect(s?.state.matchOver).toBe(true);
});

test('m2-server: wrong version is refused', async () => {
  const server = await start();
  const v = await protocol();
  const c = await connect(server.port);
  c.send({ t: 'create', v: v + 1, build: A, arena: 1 });
  expect((await refused(c)).error).toBe('bad-version');
  expect(await until(() => c.closed), 'server closed the connection').toBe(true);
  expect(server.rooms()).toBe(0);
});

test('m2-server: garbage does not break server', async () => {
  const d = await duel();
  const g = await connect(d.server.port);
  const before = d.server.received();
  const junk: unknown[] = [
    'not json {',
    'null',
    '42',
    { t: 'zzz', v: d.v },
    { t: 'in', v: d.v, seq: 1, input: NO_INPUT },
    { t: 'create', v: d.v, build: 'x', arena: { a: 1 } },
    { t: 'join', v: d.v, code: 17, build: [1, 2] },
  ];
  for (const m of junk) g.send(m);
  await receivedAtLeast(d.server, before + junk.length);
  expect(g.closed).toBe(false);
  d.server.step(2);
  for (const p of [d.p0, d.p1]) expect(await next(p, snapAt(2)), 'other room goes on').not.toBeNull();

  const from = g.msgs.length;
  g.send({ t: 'create', v: d.v, build: A, arena: 0 });
  expect((await seated(g, from)).seat).toBe(0);
  expect(d.server.rooms()).toBe(2);
});

test('m2-server: oversized message closes connection', async () => {
  const d = await duel({ limits: { maxMessageBytes: 1024 } });
  const big = await connect(d.server.port);
  big.send({ t: 'create', v: d.v, build: { ...A, name: 'x'.repeat(2000) }, arena: 0 });
  expect(await until(() => big.closed), 'server closed the oversized sender').toBe(true);
  expect(d.server.rooms()).toBe(1);
  d.server.step(2);
  for (const p of [d.p0, d.p1]) expect(await next(p, snapAt(2)), 'other room goes on').not.toBeNull();
});

test('m2-server: room limit refuses create', async () => {
  const server = await start({ limits: { maxRooms: 2 } });
  const v = await protocol();
  const [c1, c2, c3] = [await connect(server.port), await connect(server.port), await connect(server.port)];
  c1.send({ t: 'create', v, build: A, arena: 0 });
  await seated(c1);
  c2.send({ t: 'create', v, build: A, arena: 0 });
  await seated(c2);
  c3.send({ t: 'create', v, build: A, arena: 0 });
  const r = await refused(c3);
  expect(r.error).toBe('busy');
  expect(r.message.length).toBeGreaterThan(0);
  expect(server.rooms()).toBe(2);

  c1.ws.close();
  expect(await until(() => server.rooms() === 1), 'room of the closed creator is gone').toBe(true);
  const from = c3.msgs.length;
  c3.send({ t: 'create', v, build: A, arena: 0 });
  expect((await seated(c3, from)).seat).toBe(0);
  expect(server.rooms()).toBe(2);
});

test('m2-server: waiting room expires', async () => {
  const server = await start({ limits: { waitTicks: 100 } });
  const v = await protocol();
  const c = await connect(server.port);
  c.send({ t: 'create', v, build: A, arena: 0 });
  const { code } = await seated(c);
  server.step(101);
  expect((await refused(c)).error).toBe('expired');
  expect(await until(() => c.closed), 'server closed the creator').toBe(true);
  expect(server.rooms()).toBe(0);

  const other = await connect(server.port);
  other.send({ t: 'join', v, code, build: B });
  expect((await refused(other)).error).toBe('not-found');
});

test('m2-server: big seq jump is dropped', async () => {
  const d = await duel();
  const acks: (number | undefined)[] = [];
  let tick = 0;
  for (const seq of [5, 20005, 6]) {
    const before = d.server.received();
    d.p1.send({ t: 'in', v: d.v, seq, input: NO_INPUT });
    await receivedAtLeast(d.server, before + 1);
    d.server.step(2);
    tick += 2;
    acks.push((await next(d.p1, snapAt(tick)))?.ack);
  }
  expect(acks).toEqual([5, 5, 6]);
});

test('m2-server: server is deterministic', { timeout: 120_000 }, async () => {
  const inputs = script(11);
  const a = await play(await duel({}, 2), 3000, inputs);
  const b = await play(await duel({}, 2), 3000, inputs);
  expect(a[0]).toHaveLength(1500);
  expect(a).toEqual(b);
  const end = a[0].at(-1)?.state;
  expect(end?.matchWinner).toBe(b[0].at(-1)?.state.matchWinner);
  expect(end?.matchOver).toBe(b[0].at(-1)?.state.matchOver);
});

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const address = srv.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((r) => srv.close(() => r()));
  return port;
}

test('m2-server: npm run server listens on PORT', { timeout: 30_000 }, async () => {
  expect(existsSync(MAIN_FILE), 'src/server/main.ts exists').toBe(true);
  const v = await protocol();
  const port = await freePort();
  const child = spawn('npm', ['run', 'server'], { cwd: ROOT, env: { ...process.env, PORT: String(port) }, detached: true });
  let out = '';
  child.stdout.on('data', (b: Buffer) => { out += b.toString(); });
  child.stderr.on('data', (b: Buffer) => { out += b.toString(); });
  try {
    const line = `glyph server: listening on ${port}`;
    expect(await until(() => out.includes(line), 15_000), `stdout has "${line}":\n${out}`).toBe(true);
    const c = await connect(port);
    c.send({ t: 'create', v, build: A, arena: 1 });
    expect((await seated(c)).seat).toBe(0);
    c.ws.close();
  } finally {
    if (child.pid) process.kill(-child.pid, 'SIGTERM');
  }
});

test('m2-server: server does not import client', async () => {
  const files = [SERVER_FILE, PROTOCOL_FILE, LIMITS_FILE, MAIN_FILE, ROOM_FILE];
  for (const f of files) expect(existsSync(f), `${f} exists`).toBe(true);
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
  for (const f of files) walk(f);
  expect(seen.has(ROOM_FILE), 'the server uses src/server/room.ts').toBe(true);
});
