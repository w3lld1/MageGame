import { afterEach, describe, expect, it } from 'vitest';
import { NO_INPUT } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { startServer, type RoomServer } from '../src/server/server.ts';
import { createRoom, RoomRefused, serverUrl } from '../src/client/net.ts';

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
