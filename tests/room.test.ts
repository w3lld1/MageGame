import { describe, expect, it } from 'vitest';
import { newRoomCode } from '../src/client/net.ts';
import { createLobby } from '../src/server/room.ts';
import { PRESETS } from '../src/rules/spell.ts';

describe('room lobby', () => {
  it('draws a new code when the made one is taken', () => {
    const codes = ['aaa', 'aaa', 'bbb'];
    let i = 0;
    const lobby = createLobby(() => codes[i++]);
    const a = lobby.create(PRESETS[0], 0);
    const b = lobby.create(PRESETS[0], 0);
    expect(a.ok && a.code).toBe('aaa');
    expect(b.ok && b.code).toBe('bbb');
    expect(lobby.room('aaa')).not.toBe(lobby.room('bbb'));
  });

  it('throws instead of hanging when every code is taken', () => {
    let calls = 0;
    const lobby = createLobby(() => (calls++, 'same'));
    expect(lobby.create(PRESETS[0], 0).ok).toBe(true);
    expect(() => lobby.create(PRESETS[0], 0)).toThrow(/no free room code/);
    expect(calls).toBe(1 + 100);
  });

  it('makes codes from the client alphabet by default', () => {
    const code = /^[abcdefghjkmnpqrstuvwxyz23456789]{6}$/;
    const lobby = createLobby();
    for (let i = 0; i < 200; i++) {
      const e = lobby.create(PRESETS[0], 0);
      expect(e.ok && e.code).toMatch(code);
      expect(newRoomCode()).toMatch(code);
    }
  });

  it('spends no code on a refused create', () => {
    let calls = 0;
    const lobby = createLobby(() => `c${calls++}`);
    expect(lobby.create({ name: 'x' }, 0).ok).toBe(false);
    expect(lobby.create(PRESETS[0], 99).ok).toBe(false);
    expect(calls).toBe(0);
    const e = lobby.create(PRESETS[0], 0);
    expect(e.ok && e.code).toBe('c0');
  });

  it('checks the build before the seats and leaves a full room as it was', () => {
    const lobby = createLobby(() => 'r');
    lobby.create(PRESETS[0], 0);
    lobby.join('r', PRESETS[1]);
    const e = lobby.join('r', { name: 'x' });
    expect(e.ok === false && e.error).toBe('bad-build');
    expect(lobby.room('r')?.status()).toBe('fight');
  });
});
