import { describe, expect, it } from 'vitest';
import { newRoomCode } from '../src/client/net.ts';
import { createLobby } from '../src/server/room.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { createGame, step, NO_INPUT, type GameEvent, type Input } from '../src/rules/sim.ts';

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

describe('room tick and input', () => {
  const duel = () => {
    const lobby = createLobby(() => 'r');
    lobby.create(PRESETS[0], 0);
    lobby.join('r', PRESETS[1]);
    return lobby.room('r')!;
  };
  const snap = (room: ReturnType<typeof duel>) => room.tick() ?? room.tick();

  it('drops a repeated or older seq without moving ack', () => {
    const room = duel();
    room.input(0, { seq: 5, input: {} });
    expect(snap(room)?.ack[0]).toBe(5);
    room.input(0, { seq: 5, input: {} });
    room.input(0, { seq: 4, input: {} });
    room.input(0, { input: {} });
    expect(snap(room)?.ack[0]).toBe(5);
  });

  it('ignores input to a waiting room', () => {
    const lobby = createLobby(() => 'w');
    lobby.create(PRESETS[0], 0);
    const room = lobby.room('w')!;
    room.input(0, { seq: 9, input: { mx: 1 } });
    expect(room.tick()).toBeNull();
    lobby.join('w', PRESETS[1]);
    expect(snap(room)?.ack).toEqual([0, 0]);
  });

  it('sends the events of both ticks in one snapshot', () => {
    const room = duel();
    const local = createGame([PRESETS[0], PRESETS[1]], 0);
    const fromRoom: GameEvent[] = [];
    const oddTicks: number[] = [];
    for (let t = 1; t <= 300; t++) {
      const input = { ...NO_INPUT, jump: t % 30 === 1, cast: [t % 40 === 1, false, false, false] as Input['cast'] };
      room.input(0, { seq: t, input });
      const ev = step(local, [input, NO_INPUT]);
      if (ev.length && t % 2 === 1) oddTicks.push(t);
      const s = room.tick();
      if (s) fromRoom.push(...s.events);
      if (t % 2 === 0) expect(s, `tick ${t}`).not.toBeNull();
    }
    expect(oddTicks.length).toBeGreaterThan(0);
    const again = createGame([PRESETS[0], PRESETS[1]], 0);
    const want: GameEvent[] = [];
    for (let t = 1; t <= 300; t++) {
      want.push(...step(again, [{ ...NO_INPUT, jump: t % 30 === 1, cast: [t % 40 === 1, false, false, false] }, NO_INPUT]));
    }
    expect(fromRoom).toEqual(want);
  });
});
