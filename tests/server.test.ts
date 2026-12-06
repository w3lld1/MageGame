// Edges of the room server that the m2-server acceptance scenarios do not pin.
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { NO_INPUT } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { LIMITS } from '../src/server/limits.ts';
import { PROTOCOL, type ServerMessage } from '../src/server/protocol.ts';
import { startServer, type RoomServer } from '../src/server/server.ts';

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

async function server(): Promise<RoomServer> {
  let i = 0;
  const s = await startServer({ port: 0, manual: true, makeCode: () => `r${++i}` });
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
});
