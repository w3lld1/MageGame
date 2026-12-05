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
  const inputAt = (t: number): Input => ({ ...NO_INPUT, jump: t % 30 === 1, cast: [t % 40 === 1, false, false, false] });

  it('drops a repeated or older seq without moving ack, per seat', () => {
    const room = duel();
    room.input(0, { seq: 5, input: { mx: -1 } });
    room.input(1, { seq: 1, input: {} });
    expect(snap(room)?.ack).toEqual([5, 1]);
    room.input(0, { seq: 5, input: { mx: 1 } });
    room.input(0, { seq: 4, input: { mx: 1 } });
    room.input(0, { input: { mx: 1 } });
    const s = snap(room);
    expect(s?.ack[0]).toBe(5);
    expect(s?.state.mages[0].prev.mx).toBe(-1);
  });

  it('ignores input to a waiting room and takes seq 1 once the fight starts', () => {
    const lobby = createLobby(() => 'w');
    lobby.create(PRESETS[0], 0);
    const room = lobby.room('w')!;
    room.input(0, { seq: 9, input: { mx: 1 } });
    expect(room.tick()).toBeNull();
    lobby.join('w', PRESETS[1]);
    expect(snap(room)?.ack).toEqual([0, 0]);
    room.input(0, { seq: 1, input: {} });
    expect(snap(room)?.ack[0]).toBe(1);
  });

  it('ignores a seat that does not exist', () => {
    const room = duel();
    expect(() => room.input(2 as 0, { seq: 1, input: {} })).not.toThrow();
    expect(snap(room)?.ack).toEqual([0, 0]);
  });

  it('keeps a flood of inputs between ticks bounded and keeps its presses', () => {
    const room = duel();
    for (let i = 0; i < 101; i++) room.tick(); // past the intro, one tick before an even one
    for (let seq = 1; seq <= 1000; seq++) room.input(0, { seq, input: { jump: seq === 1 } });
    const s = room.tick();
    expect(s?.ack[0]).toBe(999);
    expect(s?.events.some((e) => e.type === 'jump' && e.mage === 0)).toBe(true);
    expect(snap(room)?.ack[0]).toBe(1000);
  });

  it('sends the events of both ticks in one snapshot', () => {
    const room = duel();
    const local = createGame([PRESETS[0], PRESETS[1]], 0);
    let oddEvents: GameEvent[] = [];
    let checked = 0;
    for (let t = 1; t <= 300; t++) {
      room.input(0, { seq: t, input: inputAt(t) });
      const ev = step(local, [inputAt(t), NO_INPUT]);
      const s = room.tick();
      if (t % 2 === 1) {
        expect(s, `tick ${t}`).toBeNull();
        oddEvents = ev;
      } else {
        expect(s?.events, `tick ${t}`).toEqual([...oddEvents, ...ev]);
        if (oddEvents.length) checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('room leave', () => {
  const duel = () => {
    const lobby = createLobby(() => 'r');
    lobby.create(PRESETS[0], 0);
    lobby.join('r', PRESETS[1]);
    return { lobby, room: lobby.room('r')! };
  };

  it('ends the match for the other one when a player leaves in the intro of round 2', () => {
    const { room } = duel();
    // Seat 1 stands still under seat 0's shots until round 2 starts.
    let seq = 0;
    for (let i = 0; i < 20000 && room.state()!.round < 2; i++) {
      room.input(0, { seq: ++seq, input: { ...NO_INPUT, cast: [i % 20 === 0, false, false, false], aimX: 1, aimY: 0 } });
      room.tick();
    }
    const st = room.state()!;
    expect(st.round).toBe(2);
    expect(st.phase).toBe('intro');
    room.leave(1);
    expect(room.status()).toBe('over');
    expect(room.state()?.matchWinner).toBe(0);
  });

  it('does nothing on a second leave of the same seat or on a seat nobody holds', () => {
    const { lobby, room } = duel();
    room.tick();
    room.leave(1);
    room.leave(1);
    expect(room.status()).toBe('waiting');
    expect(lobby.room('r')).toBe(room);
    expect(lobby.join('r', PRESETS[2]).ok).toBe(true);
    expect(room.status()).toBe('fight');
  });

  it('starts the next fight clean after a leave in the intro', () => {
    const { lobby, room } = duel();
    room.input(0, { seq: 7, input: { mx: 1 } });
    room.tick();
    room.leave(0);
    expect(room.state()).toBeNull();
    room.input(0, { seq: 1, input: {} });
    lobby.join('r', PRESETS[2]);
    const s = room.tick() ?? room.tick();
    expect(s?.state.tick).toBe(2);
    expect(s?.ack).toEqual([0, 0]);
    const local = createGame([PRESETS[1], PRESETS[2]], 0);
    expect(s?.events).toEqual([...step(local, [NO_INPUT, NO_INPUT]), ...step(local, [NO_INPUT, NO_INPUT])]);
    expect(s?.state.mages[0].prev.mx).toBe(0);
    room.input(0, { seq: 1, input: {} });
    expect((room.tick() ?? room.tick())?.ack[0]).toBe(1);
  });
});
