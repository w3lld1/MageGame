// The room server's rooms without the network (milestone m1-room, .claude/prds/m1-room.prd.md): a lobby hands out
// room codes, a room runs the rules itself. m2 puts it behind a WebSocket. Never imports src/client/.
import { ARENAS } from '../rules/arena.ts';
import { cleanBuild, cleanInput, cleanSeq, roomCode, takeInput, trimQueue, type Queued } from '../rules/clean.ts';
import { createGame, step, NO_INPUT, type GameEvent, type Input, type State } from '../rules/sim.ts';
import type { Build } from '../rules/spell.ts';

/** Place in the room: 0 is the creator, 1 the one who joined. */
export type Seat = 0 | 1;

/** What the room sends every second rules tick. */
export interface Snapshot {
  state: State;
  events: GameEvent[];
  ack: [number, number];
}

/** Why the lobby refused to seat a player. */
export type RoomError = 'not-found' | 'full' | 'bad-build' | 'bad-arena';

/** The lobby's answer to create or join: a seat, or a refusal with a message for the player. */
export type Entry =
  | { ok: true; code: string; seat: Seat }
  | { ok: false; error: RoomError; message: string };

/** One duel: two seats and the rules state the room steps itself. */
export interface Room {
  readonly code: string;
  readonly arena: number;
  /** waiting: one player; fight: the duel runs; over: the match is decided. */
  status(): 'waiting' | 'fight' | 'over';
  /** Untrusted `{ seq, input }` from the wire; dropped without a fight or when seq is not newer. */
  input(seat: Seat, raw: unknown): void;
  /** One rules step; a snapshot after an even tick, else null. Keeps stepping after `over` (only the tick grows). */
  tick(): Snapshot | null;
  /**
   * A player left. Alone before a fight: the room goes. In the first intro: the fight is called off and the one who
   * stays takes seat 0 (the caller renumbers that connection). Mid-match: the other wins. After the match: the result
   * stands, and the room goes once both seats have left. A repeated leave does nothing.
   */
  leave(seat: Seat): void;
  /** The room goes at once without touching the rules state (the server drops a room whose rules threw). */
  dispose(): void;
  /** A copy of the rules state, null before the fight. */
  state(): State | null;
}

/** Rooms by code. create throws only when makeCode gives no free code in 100 tries (a program error). */
export interface Lobby {
  /** Opens a room with the creator in seat 0. */
  create(build: unknown, arena: unknown): Entry;
  /** Seats the second player and starts the fight. `code` comes from the wire. */
  join(code: unknown, build: unknown): Entry;
  room(code: string): Room | null;
}

const MESSAGES: Record<RoomError, string> = {
  'not-found': 'Комната не найдена',
  full: 'В комнате уже двое',
  'bad-build': 'Билд нарушает правила конструктора',
  'bad-arena': 'Такой арены нет',
};

const refuse = (error: RoomError): Entry => ({ ok: false, error, message: MESSAGES[error] });

const newCode = (): string => roomCode(() => crypto.getRandomValues(new Uint8Array(1))[0]);

interface ServerRoom extends Room {
  /** The second player's build: starts the fight. */
  seat(build: Build): void;
  full(): boolean;
}

/** A fresh idle input: NO_INPUT and its cast array are frozen. */
const idle = (): Input => ({ ...NO_INPUT, cast: [false, false, false, false] });

/** `close` takes the room out of the lobby: its last player left before a fight. */
function createRoom(code: string, arena: number, first: Build, close: () => void): ServerRoom {
  const builds: Build[] = [first];
  let game: State | null = null;
  const queue: [Queued[], Queued[]] = [[], []];
  const last: [Input, Input] = [idle(), idle()];
  const lastQueued: [number, number] = [0, 0];
  const ack: [number, number] = [0, 0];
  const events: GameEvent[] = [];
  const gone = new Set<Seat>();
  /** The fight is called off: the one who stays takes seat 0 and waits for a new second player. */
  const reopen = (seat: Seat) => {
    builds.splice(seat, 1);
    game = null;
    gone.clear();
    for (const i of [0, 1] as const) {
      queue[i] = [];
      last[i] = idle();
      lastQueued[i] = 0;
      ack[i] = 0;
    }
    events.length = 0;
  };
  /** Mid-match: the other one wins. */
  const forfeit = (g: State, seat: Seat) => {
    g.matchWinner = 1 - seat;
    g.matchOver = true;
    g.phase = 'over';
    g.phaseT = 0;
    events.push({ type: 'match', winner: g.matchWinner }); // as step() does when a match ends
  };
  return {
    code,
    arena,
    status: () => (game === null ? 'waiting' : game.phase === 'over' ? 'over' : 'fight'),
    input(seat, raw) {
      if (!game || (seat !== 0 && seat !== 1)) return;
      const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      const seq = cleanSeq(r.seq);
      // Like the host: a repeated, older or junk seq (0) is dropped.
      if (seq <= lastQueued[seat]) return;
      lastQueued[seat] = seq;
      queue[seat].push({ seq, input: cleanInput(r.input) });
      trimQueue(queue[seat]); // a flood between ticks stays bounded; folding now gives what tick() would
    },
    tick() {
      if (!game) return null;
      for (const i of [0, 1] as const) {
        const { input, seq } = takeInput(queue[i], last[i]);
        last[i] = input;
        if (seq !== null) ack[i] = seq;
      }
      events.push(...step(game, last));
      return game.tick % 2 === 0 ? { state: structuredClone(game), events: events.splice(0), ack: [...ack] } : null;
    },
    leave(seat) {
      if ((seat !== 0 && seat !== 1) || seat >= builds.length || gone.has(seat)) return;
      if (!game) {
        builds.length = 0;
        close();
        return;
      }
      gone.add(seat);
      if (game.matchWinner !== null || game.matchOver) {
        // The result stands; the room goes once both players are gone.
        if (gone.size === 2) close();
        return;
      }
      if (game.round === 1 && game.phase === 'intro') reopen(seat);
      else forfeit(game, seat);
    },
    dispose() {
      game = null;
      builds.length = 0;
      close();
    },
    state: () => (game ? structuredClone(game) : null),
    full: () => builds.length === 2,
    seat(build) {
      const next = createGame([builds[0], build], arena); // first: a throw leaves the room joinable
      builds.push(build);
      game = next;
    },
  };
}

/** `makeCode` hands out room codes; tests pass their own to stay deterministic. */
export function createLobby(makeCode: () => string = newCode): Lobby {
  const rooms = new Map<string, ServerRoom>();
  return {
    create(raw, arena) {
      const build = cleanBuild(raw);
      if (!build) return refuse('bad-build');
      if (typeof arena !== 'number' || !Number.isInteger(arena) || arena < 0 || arena >= ARENAS.length) return refuse('bad-arena');
      for (let i = 0; i < 100; i++) {
        const code = makeCode();
        if (rooms.has(code)) continue;
        const room: ServerRoom = createRoom(code, arena, build, () => {
          if (rooms.get(code) === room) rooms.delete(code); // a stale handle must not delete a newer room
        });
        rooms.set(code, room);
        return { ok: true, code, seat: 0 };
      }
      throw new Error('createLobby: no free room code after 100 tries');
    },
    join(code, raw) {
      if (typeof code !== 'string') return refuse('not-found');
      const room = rooms.get(code);
      if (!room) return refuse('not-found');
      const build = cleanBuild(raw);
      if (!build) return refuse('bad-build');
      if (room.full()) return refuse('full');
      room.seat(build);
      return { ok: true, code, seat: 1 };
    },
    room: (code) => rooms.get(code) ?? null,
  };
}
