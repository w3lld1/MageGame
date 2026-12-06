import { afterEach, describe, expect, it } from 'vitest';
import { NO_INPUT } from '../src/rules/sim.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { startServer, type RoomServer } from '../src/server/server.ts';
import { createRoom, serverUrl } from '../src/client/net.ts';

const servers: RoomServer[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.close())); });

describe('serverUrl', () => {
  it('keeps a configured wss address on an https page', () => {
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
    s.close();
    expect(() => s.send(1, { ...NO_INPUT, cast: [false, false, false, false] })).not.toThrow();
    expect(() => s.close()).not.toThrow();
    await new Promise((r) => setTimeout(r, 50));
    expect(closes).toEqual([]);
  });
});
