// The room server's rooms without the network (milestone m1-room, .claude/prds/m1-room.prd.md): a lobby hands out
// room codes, a room runs the rules itself. m2 puts it behind a WebSocket. Never imports src/client/.
import { ARENAS } from '../rules/arena.ts';
import { cleanBuild } from '../rules/clean.ts';
import { createGame, type GameEvent, type State } from '../rules/sim.ts';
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
  status(): 'waiting' | 'fight' | 'over';
  input(seat: Seat, raw: unknown): void;
  tick(): Snapshot | null;
  leave(seat: Seat): void;
  state(): State | null;
}

/** Rooms by code. create throws only when makeCode gives no free code in 100 tries (a program error). */
export interface Lobby {
  create(build: unknown, arena: unknown): Entry;
  join(code: string, build: unknown): Entry;
  room(code: string): Room | null;
}

const MESSAGES: Record<RoomError, string> = {
  'not-found': 'Комната не найдена',
  full: 'В комнате уже двое',
  'bad-build': 'Билд нарушает правила конструктора',
  'bad-arena': 'Такой арены нет',
};

const refuse = (error: RoomError): Entry => ({ ok: false, error, message: MESSAGES[error] });

/** Same alphabet as the client's newRoomCode, copied on purpose: the room does not import the client. */
function newCode(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(6))) s += abc[b % abc.length];
  return s;
}

interface ServerRoom extends Room {
  /** The second player's build: starts the fight. */
  seat(build: Build): void;
  full(): boolean;
}

function createRoom(code: string, arena: number, first: Build): ServerRoom {
  const builds: Build[] = [first];
  let game: State | null = null;
  return {
    code,
    arena,
    status: () => (game === null ? 'waiting' : game.phase === 'over' ? 'over' : 'fight'),
    input: () => {},
    tick: () => null,
    leave: () => {},
    state: () => (game ? structuredClone(game) : null),
    full: () => builds.length === 2,
    seat(build) {
      builds.push(build);
      game = createGame([builds[0], build], arena);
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
        rooms.set(code, createRoom(code, arena, build));
        return { ok: true, code, seat: 0 };
      }
      throw new Error('createLobby: no free room code after 100 tries');
    },
    join(code, raw) {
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
