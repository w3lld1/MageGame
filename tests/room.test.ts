import { describe, expect, it } from 'vitest';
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
    const lobby = createLobby(() => 'same');
    expect(lobby.create(PRESETS[0], 0).ok).toBe(true);
    expect(() => lobby.create(PRESETS[0], 0)).toThrow();
  });

  it('makes six-letter codes by default', () => {
    const e = createLobby().create(PRESETS[0], 0);
    expect(e.ok && e.code).toMatch(/^[a-z2-9]{6}$/);
  });
});
