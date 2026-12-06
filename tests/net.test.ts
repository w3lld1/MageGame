import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_INPUT } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { startServer, type RoomServer } from '../src/server/server.ts';
import { WebSocketServer } from 'ws';
import { createGame } from '../src/rules/sim.ts';
import { createRoom, isSnapshot, joinRoom, LOST, RoomRefused, serverUrl } from '../src/client/net.ts';

const servers: RoomServer[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.close())); });

describe('serverUrl', () => {
  it('keeps a configured ws address even on an https page', () => {
    expect(serverUrl('ws://x:1', { protocol: 'https:', hostname: 'h' })).toBe('ws://x:1');
  });

  it('falls back to the page host for a non-websocket scheme', () => {
    expect(serverUrl('ftp://x', { protocol: 'https:', hostname: 'h' })).toBe('wss://h:8787');
  });
});

describe('session', () => {
  it('ignores send after close and a second close', async () => {
    const server = await startServer({ port: 0, manual: true });
    servers.push(server);
    const s = await createRoom(`ws://127.0.0.1:${server.port}`, PRESETS[0], 0);
    const closes: string[] = [];
    s.onClose((r) => closes.push(r));
    const before = server.received();
    s.close();
    expect(() => s.send(1, { ...NO_INPUT, cast: [false, false, false, false] })).not.toThrow();
    expect(() => s.close()).not.toThrow();
    await new Promise((r) => setTimeout(r, 50));
    expect(closes).toEqual([]);
    expect(server.received()).toBe(before);
  });

  it('reports an expired room once with the server text', async () => {
    const server = await startServer({ port: 0, manual: true, limits: { waitTicks: 1 } });
    servers.push(server);
    const s = await createRoom(`ws://127.0.0.1:${server.port}`, PRESETS[0], 0);
    const closes: string[] = [];
    s.onClose((r) => closes.push(r));
    server.step(3);
    await new Promise((r) => setTimeout(r, 100));
    expect(closes).toEqual(['Никто не пришёл, комната закрыта']);
  });

  it('replays a lost connection to a late onClose', async () => {
    const server = await startServer({ port: 0, manual: true });
    servers.push(server);
    const s = await createRoom(`ws://127.0.0.1:${server.port}`, PRESETS[0], 0);
    await server.close();
    servers.splice(0);
    await new Promise((r) => setTimeout(r, 100));
    const closes: string[] = [];
    s.onClose((r) => closes.push(r));
    expect(closes).toEqual(['Связь с сервером потеряна']);
  });

  it('rejects a malformed address as unreachable', async () => {
    const out = createRoom('ws://a b', PRESETS[0], 0);
    await expect(out).rejects.toBeInstanceOf(RoomRefused);
    await expect(out).rejects.toMatchObject({ error: 'unreachable' });
  });
});

describe('session liveness and odd answers', () => {
  it('reports a lost connection when snapshots stop in a fight, but not while waiting', async () => {
    const server = await startServer({ port: 0, manual: true });
    servers.push(server);
    const url = `ws://127.0.0.1:${server.port}`;
    const host = await createRoom(url, PRESETS[0], 0, { staleMs: 100 });
    const closes: string[] = [];
    host.onClose((r) => closes.push(r));
    await new Promise((r) => setTimeout(r, 250)); // waiting: the server is silent by design
    expect(closes).toEqual([]);
    const guest = await joinRoom(url, host.code, PRESETS[1], { staleMs: 60_000 });
    let snaps = 0;
    host.onSnap(() => { snaps++; });
    server.step(2);
    await vi.waitFor(() => expect(snaps).toBe(1));
    await vi.waitFor(() => expect(closes).toEqual([LOST]), { timeout: 3000 }); // no more steps: a frozen server
    guest.close();
  });

  it('rejects an unknown refusal code and a bad seat as unknown, not unreachable', async () => {
    const fake = new WebSocketServer({ port: 0 });
    const port = (fake.address() as { port: number }).port;
    const answers = [{ t: 'refused', error: 'zzz', message: 'Странный отказ' }, { t: 'seat', code: '<b>', seat: 7 }];
    let i = 0;
    fake.on('connection', (ws) => { const a = answers[i++]; ws.on('message', () => ws.send(JSON.stringify(a))); });
    try {
      const first = await createRoom(`ws://127.0.0.1:${port}`, PRESETS[0], 0).catch((e: unknown) => e);
      expect(first).toBeInstanceOf(RoomRefused);
      expect((first as RoomRefused).error).toBe('unknown');
      expect((first as RoomRefused).message).toBe('Странный отказ');
      const second = await createRoom(`ws://127.0.0.1:${port}`, PRESETS[0], 0).catch((e: unknown) => e);
      expect(second).toBeInstanceOf(RoomRefused);
      expect((second as RoomRefused).error).toBe('unknown');
      expect((second as RoomRefused).message).toBe('Сервер ответил непонятно');
    } finally {
      await new Promise((r) => fake.close(r));
    }
  });

  it('drops a snapshot whose mage has no position or whose event has no type', () => {
    const state = createGame([PRESETS[0], PRESETS[1]], 0);
    const good = { t: 'snap', state, events: [], ack: 0 };
    expect(isSnapshot(good)).toBe(true);
    expect(isSnapshot({ ...good, state: { ...state, mages: [{ ...state.mages[0], x: 'a' }, state.mages[1]] } })).toBe(false);
    expect(isSnapshot({ ...good, events: [{ mage: 0 }] })).toBe(false);
  });
});
