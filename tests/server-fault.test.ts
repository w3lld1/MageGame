// A rules throw in one room (its tick or a message) drops that room only: the server and the other rooms go on.
import { afterEach, expect, it, vi } from 'vitest';
import { ROUND, TICK_RATE } from '../src/rules/data.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { PROTOCOL, type ServerMessage } from '../src/server/protocol.ts';
import { startServer, type RoomServer } from '../src/server/server.ts';

const fault = vi.hoisted(() => ({ arena: -1, leave: false }));
vi.mock('../src/rules/clean.ts', async (orig) => {
  const clean = await orig<typeof import('../src/rules/clean.ts')>();
  return {
    ...clean,
    cleanSeq: (raw: unknown) => {
      if (raw === 666) throw new Error('input bug');
      return clean.cleanSeq(raw);
    },
    cleanBuild: (raw: unknown) => {
      if (raw === 'boom') throw new Error('build bug');
      return clean.cleanBuild(raw);
    },
  };
});
vi.mock('../src/server/room.ts', async (orig) => {
  const mod = await orig<typeof import('../src/server/room.ts')>();
  return {
    ...mod,
    createLobby: (...args: Parameters<typeof mod.createLobby>) => {
      const lobby = mod.createLobby(...args);
      const patched = new WeakSet<object>();
      return {
        ...lobby,
        room: (code: string) => {
          const room = lobby.room(code);
          if (room && !patched.has(room)) {
            patched.add(room);
            const leave = room.leave.bind(room);
            room.leave = (seat) => {
              if (fault.leave) throw new Error('leave bug');
              leave(seat);
            };
          }
          return room;
        },
      };
    },
  };
});
vi.mock('../src/rules/sim.ts', async (orig) => {
  const sim = await orig<typeof import('../src/rules/sim.ts')>();
  return {
    ...sim,
    createGame: (...args: Parameters<typeof sim.createGame>) => {
      if (args[1] === fault.arena) throw new Error('rules bug');
      return sim.createGame(...args);
    },
    step: (...args: Parameters<typeof sim.step>) => {
      if (args[0].arena === fault.arena) throw new Error('rules bug');
      return sim.step(...args);
    },
  };
});

let s: RoomServer | undefined;
afterEach(async () => {
  await s?.close();
  vi.restoreAllMocks();
  fault.arena = -1;
  fault.leave = false;
});

async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const msgs: ServerMessage[] = [];
  const state = { closed: false, code: 0 };
  ws.addEventListener('message', (e) => msgs.push(JSON.parse(String(e.data)) as ServerMessage));
  ws.addEventListener('close', (e) => Object.assign(state, { closed: true, code: e.code }));
  await new Promise((ok) => ws.addEventListener('open', ok));
  return { msgs, state, send: (m: unknown) => ws.send(JSON.stringify(m)), close: () => ws.close() };
}

async function until(cond: () => boolean): Promise<void> {
  const end = Date.now() + 3000;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 1));
}

async function pair(arena: number) {
  const a = await client(s!.port);
  a.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena });
  await until(() => a.msgs.some((m) => m.t === 'seat'));
  const code = (a.msgs.find((m) => m.t === 'seat') as { code: string }).code;
  const b = await client(s!.port);
  b.send({ t: 'join', v: PROTOCOL, code, build: PRESETS[1] });
  await until(() => b.msgs.some((m) => m.t === 'seat'));
  return { a, b, code };
}

it('drops only the room whose tick throws and frees its code', async () => {
  const codes = ['bad', 'good', 'bad'];
  s = await startServer({ port: 0, manual: true, makeCode: () => codes.shift() ?? 'x' });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bad = await pair(0);
  const good = await pair(1);
  fault.arena = 0;
  s.step(2);
  await until(() => bad.a.state.closed && bad.b.state.closed && good.a.msgs.some((m) => m.t === 'snap'));
  expect([bad.a.state.code, bad.b.state.code]).toEqual([1011, 1011]); // a server error, not a plain close
  expect(good.a.state.closed).toBe(false);
  expect(good.a.msgs.some((m) => m.t === 'snap')).toBe(true);
  expect(s.rooms()).toBe(1);
  expect(error).toHaveBeenCalledWith('glyph server: room bad dropped:', expect.any(Error));
  const last = () => Math.max(...good.a.msgs.flatMap((m) => (m.t === 'snap' ? [m.state.tick] : [])));
  const before = last();
  s.step(2);
  await until(() => last() > before);
  expect(last()).toBeGreaterThan(before); // the healthy room keeps ticking
  // The lobby freed "bad": a new room may take that code again.
  fault.arena = -1;
  expect((await pair(0)).code).toBe('bad');
});

it('frees the code of a room whose tick throws in the middle of a fight', async () => {
  const codes = ['bad', 'bad'];
  s = await startServer({ port: 0, manual: true, makeCode: () => codes.shift() ?? 'x' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const bad = await pair(0);
  s.step(ROUND.introTime * TICK_RATE + 10); // past the intro: the room holds a running game
  fault.arena = 0;
  s.step(1);
  await until(() => bad.a.state.closed && bad.b.state.closed);
  expect([bad.a.state.code, bad.b.state.code]).toEqual([1011, 1011]);
  expect(s.rooms()).toBe(0);
  fault.arena = -1;
  expect((await pair(0)).code).toBe('bad');
});

it('drops the room when handling a message throws, and the server goes on', async () => {
  const codes = ['bad', 'good', 'bad'];
  s = await startServer({ port: 0, manual: true, makeCode: () => codes.shift() ?? 'x' });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bad = await pair(0);
  const good = await pair(1);
  bad.a.send({ t: 'in', v: PROTOCOL, seq: 666, input: {} });
  await until(() => bad.a.state.closed && bad.b.state.closed);
  expect([bad.a.state.code, bad.b.state.code]).toEqual([1011, 1011]);
  expect(error).toHaveBeenCalledWith('glyph server: room bad dropped:', expect.any(Error));
  expect(s.rooms()).toBe(1);
  s.step(2);
  await until(() => good.a.msgs.some((m) => m.t === 'snap'));
  expect(good.a.msgs.some((m) => m.t === 'snap')).toBe(true);
  expect((await pair(0)).code).toBe('bad');
});

it('drops the room when a leave throws, though the leaving socket is already gone', async () => {
  const codes = ['bad', 'bad'];
  s = await startServer({ port: 0, manual: true, makeCode: () => codes.shift() ?? 'x' });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bad = await pair(0);
  fault.leave = true;
  bad.b.close();
  await until(() => bad.a.state.closed);
  expect(bad.a.state.code).toBe(1011); // the one who stayed is not left in a broken room
  expect(error).toHaveBeenCalledWith('glyph server: room bad dropped:', expect.any(Error));
  expect(s.rooms()).toBe(0);
  fault.leave = false;
  expect((await pair(0)).code).toBe('bad');
});

it('closes the socket whose create throws, and the server goes on', async () => {
  s = await startServer({ port: 0, manual: true, makeCode: () => 'ok' });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const c = await client(s.port);
  c.send({ t: 'create', v: PROTOCOL, build: 'boom', arena: 0 });
  await until(() => c.state.closed);
  expect(c.state.code).toBe(1011);
  expect(error).toHaveBeenCalledWith('glyph server: socket event failed, socket closed:', expect.any(Error));
  expect(s.rooms()).toBe(0);
  expect((await pair(0)).code).toBe('ok');
});

it('keeps the room joinable when starting the fight throws on a join', async () => {
  s = await startServer({ port: 0, manual: true, makeCode: () => 'r' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const a = await client(s.port);
  a.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena: 0 });
  await until(() => a.msgs.some((m) => m.t === 'seat'));
  fault.arena = 0; // createGame throws for this arena
  const b = await client(s.port);
  b.send({ t: 'join', v: PROTOCOL, code: 'r', build: PRESETS[1] });
  await until(() => b.state.closed);
  expect(b.state.code).toBe(1011);
  fault.arena = -1;
  const c = await client(s.port);
  c.send({ t: 'join', v: PROTOCOL, code: 'r', build: PRESETS[1] });
  await until(() => c.msgs.some((m) => m.t === 'seat'));
  expect(c.msgs.find((m) => m.t === 'seat')).toMatchObject({ code: 'r', seat: 1 }); // not refused as full
  expect(a.state.closed).toBe(false);
});
