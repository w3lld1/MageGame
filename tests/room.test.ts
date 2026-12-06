import { describe, expect, it } from 'vitest';
import { newRoomCode } from '../src/client/net.ts';
import { createBot } from '../src/bot/bot.ts';
import { createLobby } from '../src/server/room.ts';
import { roomCode } from '../src/rules/clean.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { createGame, step, NO_INPUT, type GameEvent, type Input, type State } from '../src/rules/sim.ts';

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

  it('dispose frees the code at once, and a stale handle cannot drop a newer room', () => {
    const lobby = createLobby(() => 'same');
    lobby.create(PRESETS[0], 0);
    lobby.join('same', PRESETS[1]);
    const old = lobby.room('same')!;
    old.dispose();
    expect(lobby.room('same')).toBeNull();
    expect(old.state()).toBeNull();
    expect(lobby.create(PRESETS[0], 0).ok).toBe(true);
    old.dispose();
    expect(lobby.room('same')).not.toBeNull();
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

  it('refuses an unknown or non-string code before it looks at the build', () => {
    const lobby = createLobby(() => 'r');
    lobby.create(PRESETS[0], 0);
    for (const code of ['nosuch', 42, null, undefined]) {
      const e = lobby.join(code, { name: 'x' });
      expect(e.ok === false && e.error).toBe('not-found');
    }
  });

  it('skips random bytes that would bias the code letters', () => {
    const bytes = [255, 248, 0, 247, 31, 30, 62, 1];
    let i = 0;
    // 255 and 248 are dropped; 247 % 31 = 30 is the last letter, 31 and 62 wrap to the first.
    expect(roomCode(() => bytes[i++])).toBe('a9a9ab');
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

  it('hands out a snapshot ack the room does not share', () => {
    const room = duel();
    room.input(0, { seq: 3, input: {} });
    const s = snap(room)!;
    s.ack[0] = 99;
    expect(snap(room)?.ack[0]).toBe(3);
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
  /** A bot plays seat 0 against a seat 1 that stands still, until `done` says stop. */
  const playUntil = (room: ReturnType<typeof duel>['room'], done: (s: State) => boolean) => {
    const bot = createBot(0, { skill: 0.9, seed: 1 });
    for (let i = 0, seq = 0; i < 20000 && !done(room.state()!); i++) {
      room.input(0, { seq: ++seq, input: bot.think(room.state()!) });
      room.tick();
    }
    return room.state()!;
  };
  const stays = (room: ReturnType<typeof duel>['room'], st: State) => {
    for (let i = 0; i < 4; i++) room.tick();
    const after = room.state()!;
    expect(after.matchWinner).toBe(st.matchWinner);
    expect(after.matchOver).toBe(st.matchOver);
    expect(after.wins).toEqual(st.wins);
    expect(room.status()).toBe('over');
  };

  it('gives the match to the other one on a leave in the intro of round 2', () => {
    const { room } = duel();
    const st = playUntil(room, (s) => s.round === 2);
    expect(st.phase).toBe('intro');
    room.leave(1);
    const end = room.state()!;
    expect(end.matchWinner).toBe(0);
    expect(end.matchOver).toBe(true);
    expect(end.wins).toEqual(st.wins);
    stays(room, end);
  });

  it('gives the match to the other one on a leave in the outro of a round that does not decide it', () => {
    const { room } = duel();
    const st = playUntil(room, (s) => s.phase === 'outro');
    expect(st.matchWinner).toBeNull();
    room.leave(0);
    const s = room.tick() ?? room.tick();
    expect(s?.state.matchWinner).toBe(1);
    expect(s?.state.matchOver).toBe(true);
    expect(s?.events).toContainEqual({ type: 'match', winner: 1 });
    stays(room, room.state()!);
  });

  it('keeps the result on a leave in the outro of the last round', () => {
    const { room } = duel();
    const st = playUntil(room, (s) => s.matchWinner !== null);
    expect(st.phase).toBe('outro');
    room.leave(0);
    expect(room.state()).toEqual(st);
    for (let i = 0; i < 200 && room.state()!.phase !== 'over'; i++) room.tick();
    stays(room, st);
  });

  it('closes a finished room once both players have left', () => {
    const { lobby, room } = duel();
    playUntil(room, (s) => s.round === 2);
    room.leave(1);
    room.leave(1);
    expect(lobby.room('r')).toBe(room);
    room.leave(0);
    expect(lobby.room('r')).toBeNull();
  });

  it('does nothing on a second leave of the same seat or on a seat nobody holds', () => {
    const { lobby, room } = duel();
    room.tick();
    room.leave(1);
    room.leave(1);
    room.leave(2 as 0);
    expect(room.status()).toBe('waiting');
    expect(lobby.room('r')).toBe(room);
    expect(lobby.join('r', PRESETS[2]).ok).toBe(true);
    expect(room.status()).toBe('fight');
  });

  it('deletes a reopened room when the one who stayed leaves too', () => {
    const { lobby, room } = duel();
    room.leave(0);
    room.leave(0);
    expect(lobby.room('r')).toBeNull();
  });

  it('lets a stale handle delete no newer room with the same code', () => {
    const lobby = createLobby(() => 'r');
    lobby.create(PRESETS[0], 0);
    const old = lobby.room('r')!;
    old.leave(0);
    lobby.create(PRESETS[1], 0);
    const fresh = lobby.room('r');
    old.leave(0);
    expect(lobby.room('r')).toBe(fresh);
  });

  it('starts the next fight clean after a leave in the intro', () => {
    const { lobby, room } = duel();
    room.tick();
    room.input(0, { seq: 7, input: { mx: 1 } });
    room.leave(1);
    expect(room.state()).toBeNull();
    room.input(0, { seq: 1, input: {} });
    lobby.join('r', PRESETS[2]);
    const s = room.tick() ?? room.tick();
    expect(s?.state.tick).toBe(2);
    expect(s?.ack).toEqual([0, 0]);
    const local = createGame([PRESETS[0], PRESETS[2]], 0);
    expect(s?.events).toEqual([...step(local, [NO_INPUT, NO_INPUT]), ...step(local, [NO_INPUT, NO_INPUT])]);
    expect(s?.state.mages[0].prev.mx).toBe(0);
    room.input(0, { seq: 1, input: {} });
    expect((room.tick() ?? room.tick())?.ack[0]).toBe(1);
  });
});
