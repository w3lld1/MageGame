// A rules throw in one room's tick drops that room only: the server and the other rooms go on.
import { afterEach, expect, it, vi } from 'vitest';
import { PRESETS } from '../src/rules/spell.ts';
import { PROTOCOL, type ServerMessage } from '../src/server/protocol.ts';
import { startServer, type RoomServer } from '../src/server/server.ts';

const fault = vi.hoisted(() => ({ arena: -1 }));
vi.mock('../src/rules/sim.ts', async (orig) => {
  const sim = await orig<typeof import('../src/rules/sim.ts')>();
  return {
    ...sim,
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
});

async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const msgs: ServerMessage[] = [];
  const state = { closed: false };
  ws.addEventListener('message', (e) => msgs.push(JSON.parse(String(e.data)) as ServerMessage));
  ws.addEventListener('close', () => { state.closed = true; });
  await new Promise((ok) => ws.addEventListener('open', ok));
  return { msgs, state, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

async function until(cond: () => boolean): Promise<void> {
  const end = Date.now() + 3000;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 1));
}

it('drops only the room whose tick throws and frees its code', async () => {
  const codes = ['bad', 'good', 'bad'];
  s = await startServer({ port: 0, manual: true, makeCode: () => codes.shift() ?? 'x' });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const pair = async (arena: number) => {
    const a = await client(s!.port);
    a.send({ t: 'create', v: PROTOCOL, build: PRESETS[0], arena });
    await until(() => a.msgs.some((m) => m.t === 'seat'));
    const code = (a.msgs.find((m) => m.t === 'seat') as { code: string }).code;
    const b = await client(s!.port);
    b.send({ t: 'join', v: PROTOCOL, code, build: PRESETS[1] });
    await until(() => b.msgs.some((m) => m.t === 'seat'));
    return { a, b, code };
  };
  const bad = await pair(0);
  const good = await pair(1);
  fault.arena = 0;
  s.step(2);
  await until(() => bad.a.state.closed && bad.b.state.closed && good.a.msgs.some((m) => m.t === 'snap'));
  expect(bad.a.state.closed && bad.b.state.closed).toBe(true);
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
