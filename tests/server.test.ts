// Edges of the room server that the m2-server acceptance scenarios do not pin.
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket as WsClient } from 'ws';
import { NO_INPUT } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { LIMITS, type Limits } from '../src/server/limits.ts';
import { PROTOCOL, type ServerMessage } from '../src/server/protocol.ts';
import { TICK_RATE } from '../src/rules/data.ts';
import { catchUp, MAX_CATCH_UP, startServer, type RoomServer } from '../src/server/server.ts';

const servers: RoomServer[] = [];
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.close();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function until(cond: () => boolean, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 1));
  }
  return true;
}

async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.push(ws);
  const msgs: ServerMessage[] = [];
  const state = { closed: false };
  ws.addEventListener('message', (e) => msgs.push(JSON.parse(String(e.data)) as ServerMessage));
  ws.addEventListener('close', () => { state.closed = true; });
  await new Promise((ok, fail) => {
    ws.addEventListener('open', ok);
    ws.addEventListener('error', fail);
  });
  return { ws, msgs, state, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

async function server(limits?: Partial<Limits>): Promise<RoomServer> {
  let i = 0;
  const s = await startServer({ port: 0, manual: true, makeCode: () => `r${++i}`, limits });
  servers.push(s);
  return s;
}

describe('room server', () => {
  it('rejects the promise on a busy port instead of crashing', async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, () => r()));
    const address = blocker.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      await expect(startServer({ port, manual: true })).rejects.toThrow();
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  });

  it('drops an input exactly seqJump ahead and takes one just below it', async () => {
    const s = await server();
    const p0 = await client(s.port);
    p0.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
    await until(() => p0.msgs.some((m) => m.t === 'seat'));
    const p1 = await client(s.port);
    p1.send({ t: 'join', v: PROTOCOL, code: 'r1', build: PRESETS[1] });
    await until(() => p1.msgs.some((m) => m.t === 'seat'));
    const acks: number[] = [];
    for (const seq of [1, 1 + LIMITS.seqJump, LIMITS.seqJump]) {
      const before = s.received();
      p1.send({ t: 'in', v: PROTOCOL, seq, input: NO_INPUT });
      await until(() => s.received() > before);
      s.step(2);
      const tick = acks.length * 2 + 2;
      await until(() => p1.msgs.some((m) => m.t === 'snap' && m.state.tick === tick));
      const snap = p1.msgs.find((m) => m.t === 'snap' && m.state.tick === tick);
      acks.push(snap?.t === 'snap' ? snap.ack : -1);
    }
    expect(acks).toEqual([1, 1, LIMITS.seqJump]);
  });

  it('ignores create and join from a connection that already has a seat', async () => {
    const s = await server();
    const c = await client(s.port);
    c.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
    await until(() => c.msgs.length > 0);
    const before = s.received();
    c.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
    c.send({ t: 'join', v: PROTOCOL, code: 'zz', build: PRESETS[0] });
    await until(() => s.received() >= before + 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(c.msgs).toEqual([{ t: 'seat', v: PROTOCOL, code: 'r1', seat: 0 }]);
    expect(s.rooms()).toBe(1);
  });

  it('refuses a message without v as bad-version and closes', async () => {
    const s = await server();
    const c = await client(s.port);
    c.send({ t: 'create', build: PRESETS[0], arena: 0 });
    expect(await until(() => c.state.closed)).toBe(true);
    expect(c.msgs).toEqual([expect.objectContaining({ t: 'refused', error: 'bad-version' })]);
    expect(s.rooms()).toBe(0);
  });

  async function duel(s: RoomServer) {
    const p0 = await client(s.port);
    p0.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
    await until(() => p0.msgs.some((m) => m.t === 'seat'));
    const p1 = await client(s.port);
    p1.send({ t: 'join', v: PROTOCOL, code: 'r1', build: PRESETS[1] });
    await until(() => p1.msgs.some((m) => m.t === 'seat'));
    return { p0, p1 };
  }

  it('sends one left when an oversized message closes seat 1 in the intro (error and close both fire)', async () => {
    const s = await server();
    const { p0, p1 } = await duel(s);
    s.step(2);
    expect(await until(() => p0.msgs.some((m) => m.t === 'snap'))).toBe(true);
    p1.ws.send('x'.repeat(LIMITS.maxMessageBytes + 1));
    expect(await until(() => p1.state.closed)).toBe(true);
    await until(() => p0.msgs.some((m) => m.t === 'left'));
    await new Promise((r) => setTimeout(r, 50));
    expect(p0.msgs.filter((m) => m.t === 'left')).toEqual([{ t: 'left', v: PROTOCOL, seat: 0, status: 'waiting' }]);
    expect(p0.state.closed).toBe(false);
    expect(s.rooms()).toBe(1);
    const c = await client(s.port);
    c.send({ t: 'join', v: PROTOCOL, code: 'r1', build: PRESETS[2] });
    expect(await until(() => c.msgs.some((m) => m.t === 'seat' && m.seat === 1))).toBe(true);
  });

  it('closes the room once both players leave after a forfeit', async () => {
    const s = await server();
    const { p0, p1 } = await duel(s);
    s.step(120);
    p0.ws.close();
    await until(() => p1.msgs.some((m) => m.t === 'left'));
    expect(p1.msgs.find((m) => m.t === 'left')).toMatchObject({ seat: 1, status: 'over' });
    expect(s.rooms()).toBe(1);
    p1.ws.close();
    expect(await until(() => s.rooms() === 0)).toBe(true);
  });

  it('counts the wait anew for a room that went back to waiting', async () => {
    const s = await server({ waitTicks: 10 });
    const { p0, p1 } = await duel(s);
    s.step(8); // more than half the wait passes in the intro: it must not count
    p1.ws.close();
    await until(() => p0.msgs.some((m) => m.t === 'left'));
    s.step(10);
    await new Promise((r) => setTimeout(r, 50));
    expect(p0.msgs.some((m) => m.t === 'refused')).toBe(false);
    expect(s.rooms()).toBe(1);
    s.step(1);
    expect(await until(() => p0.msgs.some((m) => m.t === 'refused' && m.error === 'expired'))).toBe(true);
    expect(await until(() => s.rooms() === 0)).toBe(true);
  });

  it('keeps the player moved to seat 0 when an oversized message closes the creator', async () => {
    const s = await server();
    const { p0, p1 } = await duel(s);
    s.step(2);
    expect(await until(() => p1.msgs.some((m) => m.t === 'snap'))).toBe(true);
    p0.ws.send('x'.repeat(LIMITS.maxMessageBytes + 1));
    expect(await until(() => p0.state.closed)).toBe(true);
    expect(await until(() => p1.msgs.some((m) => m.t === 'left'))).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(p1.msgs.filter((m) => m.t === 'left')).toEqual([{ t: 'left', v: PROTOCOL, seat: 0, status: 'waiting' }]);
    expect(s.rooms()).toBe(1);
    const c = await client(s.port);
    c.send({ t: 'join', v: PROTOCOL, code: 'r1', build: PRESETS[2] });
    expect(await until(() => c.msgs.some((m) => m.t === 'seat' && m.seat === 1))).toBe(true);
  });

  it('resets the wait when a join and a leave fall between two ticks', async () => {
    const s = await server({ waitTicks: 10 });
    const p0 = await client(s.port);
    p0.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
    expect(await until(() => p0.msgs.some((m) => m.t === 'seat'))).toBe(true);
    s.step(9);
    const p1 = await client(s.port);
    p1.send({ t: 'join', v: PROTOCOL, code: 'r1', build: PRESETS[1] });
    expect(await until(() => p1.msgs.some((m) => m.t === 'seat'))).toBe(true);
    p1.ws.close();
    expect(await until(() => p0.msgs.some((m) => m.t === 'left'))).toBe(true);
    s.step(10);
    await new Promise((r) => setTimeout(r, 50));
    expect(p0.msgs.some((m) => m.t === 'refused')).toBe(false);
    expect(s.rooms()).toBe(1);
  });

  it('lets a join into a room past maxRooms', async () => {
    const s = await server({ maxRooms: 1 });
    const { p1 } = await duel(s);
    expect(p1.msgs).toEqual([{ t: 'seat', v: PROTOCOL, code: 'r1', seat: 1 }]);
    expect(s.rooms()).toBe(1);
  });
  it('drops a message of unknown type without v and keeps the connection', async () => {
    const s = await server();
    const c = await client(s.port);
    for (const junk of [{ t: 'zzz' }, {}, []]) c.send(junk);
    c.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
    expect(await until(() => c.msgs.some((m) => m.t === 'seat'))).toBe(true);
    expect(c.msgs).toEqual([{ t: 'seat', v: PROTOCOL, code: 'r1', seat: 0 }]);
    expect(c.state.closed).toBe(false);
  });

  it('ends a connection that sends more than maxMessagesPerTick between two ticks', async () => {
    const s = await server({ maxMessagesPerTick: 5 });
    const { p0, p1 } = await duel(s);
    s.step(1);
    for (let i = 1; i <= 5; i++) p1.send({ t: 'in', v: PROTOCOL, seq: i, input: NO_INPUT });
    await new Promise((r) => setTimeout(r, 50));
    expect(p1.state.closed).toBe(false);
    p1.send({ t: 'in', v: PROTOCOL, seq: 6, input: NO_INPUT });
    expect(await until(() => p1.state.closed)).toBe(true);
    expect(await until(() => p0.msgs.some((m) => m.t === 'left'))).toBe(true);
  });

  it('skips a snapshot for a client whose send buffer is over maxBufferedBytes', async () => {
    const s = await server({ maxBufferedBytes: -1 });
    const { p0, p1 } = await duel(s);
    s.step(4);
    await new Promise((r) => setTimeout(r, 50));
    expect([...p0.msgs, ...p1.msgs].some((m) => m.t === 'snap')).toBe(false);
    const ok = await server(); // the same steps under the default limit do send snapshots
    const d = await duel(ok);
    ok.step(4);
    expect(await until(() => d.p0.msgs.some((m) => m.t === 'snap'))).toBe(true);
  });

  it('terminates a client that does not answer the heartbeat', async () => {
    const s = await startServer({ port: 0, manual: true, limits: { heartbeatMs: 30 } });
    servers.push(s);
    const deaf = new WsClient(`ws://127.0.0.1:${s.port}`, { autoPong: false });
    let closed = false;
    deaf.on('close', () => { closed = true; });
    await new Promise((ok) => deaf.on('open', ok));
    deaf.send(JSON.stringify({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 }));
    expect(await until(() => s.rooms() === 1)).toBe(true);
    expect(await until(() => closed, 2000)).toBe(true);
    expect(await until(() => s.rooms() === 0)).toBe(true);
  });

  it('closes a connection that never takes a seat, but keeps a seated one', async () => {
    const s = await startServer({ port: 0, manual: true, limits: { heartbeatMs: 30 } });
    servers.push(s);
    const idle = await client(s.port);
    const seated = await client(s.port);
    seated.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
    expect(await until(() => idle.state.closed, 2000)).toBe(true);
    await new Promise((r) => setTimeout(r, 150));
    expect(seated.state.closed).toBe(false);
  });

  it('resets the seq of the one who stays after a call-off', async () => {
    const s = await server();
    const { p0, p1 } = await duel(s);
    const before = s.received();
    p1.send({ t: 'in', v: PROTOCOL, seq: 9000, input: NO_INPUT });
    await until(() => s.received() > before);
    p0.ws.close();
    expect(await until(() => p1.msgs.some((m) => m.t === 'left'))).toBe(true);
    const p2 = await client(s.port);
    p2.send({ t: 'join', v: PROTOCOL, code: 'r1', build: PRESETS[2] });
    expect(await until(() => p2.msgs.some((m) => m.t === 'seat'))).toBe(true);
    const sent = s.received();
    p1.send({ t: 'in', v: PROTOCOL, seq: LIMITS.seqJump, input: NO_INPUT });
    await until(() => s.received() > sent);
    s.step(2);
    expect(await until(() => p1.msgs.some((m) => m.t === 'snap'))).toBe(true);
    const snap = p1.msgs.find((m) => m.t === 'snap');
    expect(snap?.t === 'snap' && snap.ack).toBe(0);
  });

  it('expires the room for the player moved to seat 0', async () => {
    const s = await server({ waitTicks: 5 });
    const { p0, p1 } = await duel(s);
    p0.ws.close();
    expect(await until(() => p1.msgs.some((m) => m.t === 'left'))).toBe(true);
    s.step(6);
    expect(await until(() => p1.msgs.some((m) => m.t === 'refused' && m.error === 'expired'))).toBe(true);
    expect(await until(() => p1.state.closed)).toBe(true);
    expect(s.rooms()).toBe(0);
  });

  it('ticks by itself at TICK_RATE without manual and stops after close', async () => {
    const set = vi.spyOn(globalThis, 'setInterval');
    const s = await startServer({ port: 0, makeCode: () => 'auto' });
    const timer = set.mock.results[0]?.value;
    set.mockRestore();
    servers.push(s);
    const p0 = await client(s.port);
    p0.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
    const p1 = await client(s.port);
    await until(() => p0.msgs.some((m) => m.t === 'seat'));
    // Arrival time of each snapshot: the rate is taken between snapshots, never from when a poll saw them.
    const seen: [tick: number, at: number][] = [];
    p0.ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data)) as ServerMessage;
      if (m.t === 'snap') seen.push([m.state.tick, performance.now()]);
    });
    p1.send({ t: 'join', v: PROTOCOL, code: 'auto', build: PRESETS[1] });
    expect(await until(() => seen.length >= 30)).toBe(true);
    expect(seen.slice(1).map(([t], i) => t - seen[i][0])).toEqual(seen.slice(1).map(() => 2)); // one snapshot per two ticks
    const [[t0, a0], [t1, a1]] = [seen[0], seen.at(-1)!];
    const rate = ((t1 - t0) * 1000) / (a1 - a0);
    // A timer that ran one tick per callback (every half period) would be near 2x; a stall of the box loses ticks.
    expect(rate).toBeGreaterThan(TICK_RATE * 0.7);
    expect(rate).toBeLessThan(TICK_RATE * 1.4);
    const clear = vi.spyOn(globalThis, 'clearInterval');
    try {
      await s.close();
      // close() also terminates the sockets, so silence on p0 alone would not prove the timer stopped.
      expect(timer).toBeDefined();
      expect(clear).toHaveBeenCalledWith(timer);
    } finally {
      clear.mockRestore();
    }
    servers.splice(servers.indexOf(s), 1);
  });
});

describe('catchUp', () => {
  const p = 10;
  it('runs one tick when the interval is on time', () => {
    expect(catchUp(100, 100, p)).toEqual({ ticks: 1, due: 110 });
    expect(catchUp(110, 105, p)).toEqual({ ticks: 0, due: 110 });
  });
  it('catches up on the ticks a late interval missed', () => {
    expect(catchUp(100, 135, p)).toEqual({ ticks: 4, due: 140 });
    expect(catchUp(100, 100 + MAX_CATCH_UP * p, p)).toEqual({ ticks: MAX_CATCH_UP + 1, due: 160 });
  });
  it('drops the backlog after a stall instead of bursting', () => {
    expect(catchUp(100, 100_000, p)).toEqual({ ticks: 2, due: 100_010 });
  });
});

describe('npm run server', () => {
  // Runs main.ts until it exits, or until `until` shows on stdout; then runs `act` and stops the child with SIGTERM.
  // Never leaves the child running.
  const run = (port: string, until?: string, act: (out: string) => Promise<void> = async () => {}) =>
    new Promise<{ code: number | null; out: string; err: string }>((ok) => {
      const child = spawn(process.execPath, ['--experimental-strip-types', 'src/server/main.ts'], { env: { ...process.env, PORT: port } });
      let [out, err, acting] = ['', '', false];
      const kill = setTimeout(() => child.kill('SIGKILL'), 4000);
      child.stdout.on('data', (b: Buffer) => {
        out += b.toString();
        if (until && out.includes(until) && !acting) {
          acting = true;
          act(out).catch((e: unknown) => { err += `act failed: ${String(e)}`; }).finally(() => child.kill('SIGTERM'));
        }
      });
      child.stderr.on('data', (b: Buffer) => { err += b.toString(); });
      child.on('exit', (code) => {
        clearTimeout(kill);
        ok({ code, out, err });
      });
    });
  it('listens on a valid PORT and closes on SIGTERM', async () => {
    let opened = false;
    const { code, out, err } = await run('0', 'glyph server: listening on', async (o) => {
      const ws = new WebSocket(`ws://127.0.0.1:${/listening on (\d+)/.exec(o)?.[1]}`);
      await new Promise((ok, fail) => {
        ws.addEventListener('open', ok);
        ws.addEventListener('error', fail);
      });
      opened = true; // the printed port really accepts a client
    });
    expect(out).toMatch(/glyph server: listening on [1-9]\d*/);
    expect(opened, err).toBe(true);
    // SIGTERM closed the server and the process ended by itself, not killed (Windows cannot deliver signals).
    if (process.platform !== 'win32') expect(code).toBe(0);
  });
  it.each(['', ' ', 'abc', '-1', '65536', '1e3', '0x10'])('exits 1 on a bad PORT %j', async (port) => {
    const { code, err } = await run(port);
    expect(code).toBe(1);
    expect(err).toContain('glyph server: bad PORT');
  });
  it('exits 1 with a readable line when the port is taken', async () => {
    const blocker = createServer();
    await new Promise<void>((ok) => blocker.listen(0, ok)); // the default host, as the server's
    try {
      const port = (blocker.address() as { port: number }).port;
      const { code, err } = await run(String(port));
      expect(code).toBe(1);
      expect(err).toContain(`glyph server: cannot listen on ${port}`);
    } finally {
      blocker.close();
    }
  });
});
