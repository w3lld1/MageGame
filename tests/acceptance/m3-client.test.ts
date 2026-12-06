// Acceptance scenarios of milestone m3-client (.claude/prds/m3-client.prd.md): the client plays through the room
// server instead of PeerJS. The client modules are loaded through a variable: while a function is missing, every
// scenario is red on an assertion, not on an import error. Scenario names are fixed: the loop's judge finds them by name.
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { WebSocketServer } from 'ws';
import { DT, ROUND } from '../../src/rules/data.ts';
import { createGame, step, NO_INPUT, type GameEvent, type Input, type Mage, type State } from '../../src/rules/sim.ts';
import { PRESETS, type Build } from '../../src/rules/spell.ts';
import type { Queued } from '../../src/rules/clean.ts';
import { PROTOCOL } from '../../src/server/protocol.ts';
import { startServer, type RoomServer } from '../../src/server/server.ts';

// The interface the PRD fixes, repeated here so the tests type-check before the client has it.
type Seat = 0 | 1;
interface Snapshot { state: State; events: GameEvent[]; ack: number }
interface Left { seat: Seat; status: 'waiting' | 'fight' | 'over' }
interface Session {
  readonly code: string;
  readonly seat: Seat;
  send(seq: number, input: Input): void;
  onSnap(cb: (snap: Snapshot) => void): void;
  onLeft(cb: (left: Left) => void): void;
  onClose(cb: (reason: string) => void): void;
  close(): void;
}
interface ConnectOptions { timeoutMs?: number }
interface NetModule {
  DEFAULT_SERVER_PORT: number;
  serverUrl(configured: string | undefined, page: { protocol: string; hostname: string }): string;
  RoomRefused: new (...args: never[]) => Error & { readonly error: string };
  createRoom(url: string, build: Build, arena: number, options?: ConnectOptions): Promise<Session>;
  joinRoom(url: string, code: string, build: Build, options?: ConnectOptions): Promise<Session>;
}
interface Prediction { state: State | null }
interface PredictionModule {
  predict(auth: State, unacked: Queued[], seat: Seat): State;
  newPrediction(seat?: Seat): Prediction;
  snapshot(p: Prediction, auth: State, ack: number, drawn: { x: number; y: number } | undefined): void;
  localInput(p: Prediction, input: Input, idle: Input): number;
  ownMage(p: Prediction, auth: Mage | undefined, t: number): Mage | undefined;
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NET_FILE = resolve(ROOT, 'src/client/net.ts');
const PREDICTION_FILE = resolve(ROOT, 'src/client/prediction.ts');
const E2E_FILE = resolve(ROOT, 'tests/e2e/online.e2e.cjs');
const WAIT_MS = 3000;

async function load(file: string): Promise<Record<string, unknown> | null> {
  const path = file;
  return import(/* @vite-ignore */ path).catch((e: unknown) => (console.error(e), null));
}

async function net(): Promise<NetModule> {
  const mod = await load(NET_FILE);
  expect(mod, 'src/client/net.ts loads in Node').not.toBeNull();
  for (const name of ['serverUrl', 'RoomRefused', 'createRoom', 'joinRoom']) {
    expect(typeof mod?.[name], `net.ts exports function ${name}`).toBe('function');
  }
  expect(mod?.DEFAULT_SERVER_PORT).toBe(8787);
  return mod as unknown as NetModule;
}

async function prediction(): Promise<PredictionModule> {
  const mod = await load(PREDICTION_FILE);
  expect(mod, 'src/client/prediction.ts loads').not.toBeNull();
  for (const name of ['predict', 'newPrediction', 'snapshot', 'localInput', 'ownMage']) {
    expect(typeof mod?.[name], `prediction.ts exports function ${name}`).toBe('function');
  }
  return mod as unknown as PredictionModule;
}

const servers: RoomServer[] = [];
const sessions: Session[] = [];
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) {
    try { s.close(); } catch { /* a session the test broke on purpose */ }
  }
  await Promise.all(servers.splice(0).map((s) => s.close()));
  for (const c of cleanups.splice(0)) await c();
});

function codes(prefix: string): () => string {
  let i = 0;
  return () => `${prefix}${++i}`;
}

async function start(): Promise<{ server: RoomServer; url: string }> {
  const server = await startServer({ port: 0, manual: true, makeCode: codes('room') });
  servers.push(server);
  return { server, url: `ws://127.0.0.1:${server.port}` };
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

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown } | { ok: null };

/** The outcome of `p` within `ms`; `{ ok: null }` when it neither resolved nor rejected in time. */
async function settle<T>(p: Promise<T>, ms = WAIT_MS): Promise<Settled<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Settled<T>>((r) => { timer = setTimeout(() => r({ ok: null }), ms); });
  const done = p.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
  const out = await Promise.race([done, late]);
  clearTimeout(timer);
  if (out.ok) sessions.push(out.value as Session);
  return out;
}

async function opened(p: Promise<Session>, what: string): Promise<Session> {
  const out = await settle(p);
  expect(out.ok, `${what} resolves: ${JSON.stringify(out)}`).toBe(true);
  return (out as { value: Session }).value;
}

interface Watch { snaps: Snapshot[]; lefts: Left[]; closes: string[] }

function watch(s: Session): Watch {
  const w: Watch = { snaps: [], lefts: [], closes: [] };
  s.onSnap((snap) => w.snaps.push(snap));
  s.onLeft((left) => w.lefts.push(left));
  s.onClose((reason) => w.closes.push(reason));
  return w;
}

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

interface Duel { server: RoomServer; url: string; code: string; p0: Session; p1: Session; w0: Watch; w1: Watch }

/** A server with one room and two client sessions in it, no tick stepped yet. */
async function duel(arena = 1): Promise<Duel> {
  const m = await net();
  const { server, url } = await start();
  const p0 = await opened(m.createRoom(url, A, arena), 'createRoom');
  const w0 = watch(p0);
  const p1 = await opened(m.joinRoom(url, p0.code, B), 'joinRoom');
  const w1 = watch(p1);
  return { server, url, code: p0.code, p0, p1, w0, w1 };
}

const still = (): Input => ({ ...NO_INPUT, cast: [false, false, false, false] });

test('m3-client: server address from build variable', async () => {
  const m = await net();
  expect(m.serverUrl('wss://rooms.example/glyph', { protocol: 'https:', hostname: 'w3lld1.github.io' })).toBe('wss://rooms.example/glyph');
  expect(m.serverUrl(undefined, { protocol: 'http:', hostname: 'localhost' })).toBe('ws://localhost:8787');
  expect(m.serverUrl('', { protocol: 'https:', hostname: 'w3lld1.github.io' })).toBe('wss://w3lld1.github.io:8787');
  expect(m.serverUrl('http://bad', { protocol: 'http:', hostname: 'localhost' })).toBe('ws://localhost:8787');
});

test('m3-client: create room on local server', async () => {
  const m = await net();
  const { server, url } = await start();
  const s = await opened(m.createRoom(url, A, 1), 'createRoom');
  expect(s.code).toBe('room1');
  expect(s.seat).toBe(0);
  expect(server.rooms()).toBe(1);
});

test('m3-client: join room on local server', async () => {
  const d = await duel(1);
  expect(d.p1.seat).toBe(1);
  expect(d.p1.code).toBe(d.code);
  d.server.step(2);
  for (const w of [d.w0, d.w1]) {
    expect(await until(() => w.snaps.length > 0), 'onSnap after step(2)').toBe(true);
    const st = w.snaps[0].state;
    expect(st.mages).toHaveLength(2);
    expect(st.arena).toBe(1);
    expect(st.mages[0].build.name).toBe(A.name);
    expect(st.mages[1].build.name).toBe(B.name);
  }
});

test('m3-client: refusal rejects with server text', async () => {
  const m = await net();
  const { url } = await start();
  const r1 = await settle(m.joinRoom(url, 'nosuch', A));
  expect(r1.ok, 'joinRoom with an unknown code rejects').toBe(false);
  const e1 = (r1 as { error: unknown }).error;
  expect(e1).toBeInstanceOf(m.RoomRefused);
  expect((e1 as { error: string }).error).toBe('not-found');
  expect((e1 as Error).message).toMatch(/[а-яё]/i);

  const r2 = await settle(m.createRoom(url, OVER_BUDGET, 0));
  expect(r2.ok, 'createRoom with an over-budget build rejects').toBe(false);
  const e2 = (r2 as { error: unknown }).error;
  expect(e2).toBeInstanceOf(m.RoomRefused);
  expect((e2 as { error: string }).error).toBe('bad-build');
  expect((e2 as Error).message.length).toBeGreaterThan(0);
});

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const address = srv.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((r) => srv.close(() => r()));
  return port;
}

test('m3-client: unreachable server rejects', { timeout: 15_000 }, async () => {
  const m = await net();
  const port = await freePort();
  let t = Date.now();
  const r1 = await settle(m.createRoom(`ws://127.0.0.1:${port}`, A, 0), 5000);
  expect(r1.ok, 'createRoom on a closed port rejects within 5 s').toBe(false);
  expect(Date.now() - t).toBeLessThan(5000);
  const e1 = (r1 as { error: unknown }).error;
  expect(e1).toBeInstanceOf(m.RoomRefused);
  expect((e1 as { error: string }).error).toBe('unreachable');

  const silent = createServer();
  const held: Socket[] = [];
  silent.on('connection', (c) => held.push(c));
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', () => r()));
  cleanups.push(() => new Promise<void>((r) => { for (const c of held) c.destroy(); silent.close(() => r()); }));
  const address = silent.address();
  const silentPort = typeof address === 'object' && address ? address.port : 0;
  t = Date.now();
  const r2 = await settle(m.createRoom(`ws://127.0.0.1:${silentPort}`, A, 0, { timeoutMs: 300 }), 2000);
  expect(r2.ok, 'createRoom on a silent server rejects within 2 s').toBe(false);
  expect(Date.now() - t).toBeLessThan(2000);
  const e2 = (r2 as { error: unknown }).error;
  expect(e2).toBeInstanceOf(m.RoomRefused);
  expect((e2 as { error: string }).error).toBe('unreachable');
});

test('m3-client: inputs reach server and come back as ack', async () => {
  const d = await duel();
  const before = d.server.received();
  for (const seq of [1, 2, 3]) d.p1.send(seq, { ...still(), mx: 1 });
  await receivedAtLeast(d.server, before + 3);
  d.server.step(6);
  const at6 = (w: Watch) => w.snaps.find((s) => s.state.tick === 6);
  expect(await until(() => at6(d.w0) !== undefined && at6(d.w1) !== undefined), 'snaps at tick 6').toBe(true);
  expect(d.w1.snaps.at(-1)?.ack).toBe(3);
  expect(d.w0.snaps.at(-1)?.ack).toBe(0);
});

test('m3-client: opponent leave is reported', async () => {
  const d = await duel();
  d.server.step(2);
  expect(await until(() => d.w0.snaps.length > 0), 'snap in intro').toBe(true);
  expect(d.w0.snaps[0].state.phase).toBe('intro');
  d.p1.close();
  expect(await until(() => d.w0.lefts.length > 0), 'onLeft after seat 1 closed').toBe(true);
  expect(d.w0.lefts[0]).toEqual({ seat: 0, status: 'waiting' });
  await sleep(50);
  expect(d.w0.closes).toEqual([]);
  const m = await net();
  const again = await opened(m.joinRoom(d.url, d.code, PRESETS[2]), 'joinRoom after the leave');
  expect(again.seat).toBe(1);
});

test('m3-client: seat moves when creator leaves', async () => {
  const d = await duel();
  d.server.step(2);
  expect(await until(() => d.w1.snaps.length > 0), 'snap in intro').toBe(true);
  d.p0.close();
  expect(await until(() => d.w1.lefts.length > 0), 'onLeft after seat 0 closed').toBe(true);
  expect(d.w1.lefts[0]).toEqual({ seat: 0, status: 'waiting' });
  expect(d.p1.seat).toBe(0);

  const m = await net();
  const fresh = await opened(m.joinRoom(d.url, d.code, PRESETS[2]), 'joinRoom after the leave');
  expect(fresh.seat).toBe(1);
  const before = d.server.received();
  const from = d.w1.snaps.length;
  d.p1.send(4, still());
  await receivedAtLeast(d.server, before + 1);
  d.server.step(2);
  expect(await until(() => d.w1.snaps.length > from), 'snap after the new fight').toBe(true);
  expect(d.w1.snaps.slice(from).map((s) => s.ack)).toEqual([4]);
});

test('m3-client: lost server is reported once', async () => {
  const d = await duel();
  const m = await net();
  const quitter = await opened(m.createRoom(d.url, A, 0), 'createRoom of a second room');
  const wq = watch(quitter);
  quitter.close();
  servers.splice(servers.indexOf(d.server), 1);
  await d.server.close();
  expect(await until(() => d.w0.closes.length > 0 && d.w1.closes.length > 0), 'onClose of both sessions').toBe(true);
  await sleep(100);
  for (const w of [d.w0, d.w1]) {
    expect(w.closes).toHaveLength(1);
    expect(w.closes[0].length).toBeGreaterThan(0);
  }
  expect(wq.closes).toEqual([]);
});

test('m3-client: bad snapshots are dropped', async () => {
  const m = await net();
  const wss = new WebSocketServer({ port: 0 });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  cleanups.push(() => new Promise<void>((r) => { for (const c of wss.clients) c.terminate(); wss.close(() => r()); }));
  const real = createGame([A, B], 1);
  const oneMage = { ...JSON.parse(JSON.stringify(real)), mages: [real.mages[0]] };
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as { t?: string };
      if (msg.t !== 'create') return;
      const v = PROTOCOL;
      ws.send(JSON.stringify({ t: 'seat', v, code: 'fake1', seat: 0 }));
      // After a pause, so the test has subscribed to the session it got from the seat.
      setTimeout(() => {
        ws.send('not json {');
        ws.send(JSON.stringify({ t: 'snap', v, events: [], ack: 0 }));
        ws.send(JSON.stringify({ t: 'snap', v, state: oneMage, events: [], ack: 0 }));
        ws.send(JSON.stringify({ t: 'snap', v, state: real, events: [], ack: 0 }));
      }, 200);
    });
  });
  const address = wss.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const s = await opened(m.createRoom(`ws://127.0.0.1:${port}`, A, 1), 'createRoom on the fake server');
  expect(s.code).toBe('fake1');
  const w = watch(s);
  expect(await until(() => w.snaps.length > 0), 'the real snap arrives').toBe(true);
  await sleep(100);
  expect(w.snaps).toHaveLength(1);
  expect(w.snaps[0].state.mages).toHaveLength(2);
  expect(w.closes).toEqual([]);
});

function fight(): State {
  const s = createGame([A, B], 1);
  for (let i = 0; i < Math.ceil(ROUND.introTime / DT) + 1; i++) step(s, [still(), still()]);
  return s;
}

test('m3-client: prediction follows own seat', async () => {
  const p = await prediction();
  const auth = fight();
  expect(auth.phase).toBe('fight');
  const frozen = JSON.parse(JSON.stringify(auth)) as State;
  const inputs: Queued[] = [1, 2, 3, 4, 5].map((seq) => ({ seq, input: { ...still(), mx: -1 } }));

  const run = (seat: Seat): State => {
    const s = JSON.parse(JSON.stringify(auth)) as State;
    for (const q of inputs) step(s, seat === 0 ? [q.input, still()] : [still(), q.input]);
    return s;
  };
  expect(p.predict(auth, inputs, 0)).toEqual(run(0));
  expect(p.predict(auth, inputs, 1)).toEqual(run(1));
  expect(auth).toEqual(frozen);

  const pr = p.newPrediction(0);
  p.snapshot(pr, auth, 0, undefined);
  const x0 = auth.mages[0].x;
  for (let i = 0; i < 10; i++) p.localInput(pr, { ...still(), mx: -1 }, still());
  expect(pr.state?.mages[0].x ?? x0).toBeLessThan(x0);
  const own = p.ownMage(pr, { ...auth.mages[0], hp: 7 }, 1);
  expect(own, 'ownMage gives the mage of seat 0').toBeDefined();
  expect(own?.hp).toBe(7);
  expect(own?.x).toBeCloseTo(pr.state?.mages[0].x ?? Number.NaN, 9);
});

/** Every `.ts` file under `dir`. */
function tsFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(dir, f));
}

test('m3-client: client does not use peerjs', () => {
  const files = tsFiles(resolve(ROOT, 'src'));
  expect(files.length).toBeGreaterThan(0);
  const offenders = files.filter((f) => {
    const src = readFileSync(f, 'utf8');
    return /(?:from|import)\s*\(?\s*['"]peerjs['"]/.test(src) || src.includes('VITE_PEER_HOST');
  });
  expect(offenders.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
});

test('m3-client: client takes only protocol from server', () => {
  const serverDir = resolve(ROOT, 'src/server');
  const seen: string[] = [];
  const bad: string[] = [];
  for (const file of tsFiles(resolve(ROOT, 'src/client'))) {
    const src = readFileSync(file, 'utf8');
    const statements = [
      ...src.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^'"]*?from\s*['"]([^'"]+)['"]/gm),
      ...[...src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => [m[0], undefined, m[1]] as const),
    ];
    for (const m of statements) {
      const spec = m[2];
      if (!spec.startsWith('.')) continue;
      const target = resolve(dirname(file), spec);
      if (!target.startsWith(serverDir)) continue;
      const rel = target.slice(serverDir.length + 1);
      seen.push(`${file.slice(ROOT.length + 1)} -> ${rel}`);
      const typeOnly = m[1] !== undefined;
      if (!(rel === 'protocol.ts' || (rel === 'room.ts' && typeOnly))) bad.push(`${file.slice(ROOT.length + 1)}: ${m[0].trim()}`);
    }
  }
  expect(bad).toEqual([]);
  expect(seen, 'src/client/net.ts speaks the protocol of src/server/protocol.ts').toContain('src/client/net.ts -> protocol.ts');
});

test('m3-client: e2e uses local room server', () => {
  const src = readFileSync(E2E_FILE, 'utf8');
  expect(src).not.toMatch(/require\(\s*['"]peer['"]\s*\)|from\s+['"]peer['"]|import\(\s*['"]peer['"]\s*\)/);
  expect(src).toMatch(/npm(?:['"]\s*,\s*\[\s*['"]|\s+)run(?:['"]\s*,\s*['"]|\s+)server\b/);
  expect(src).toContain('VITE_ROOM_SERVER');
});
