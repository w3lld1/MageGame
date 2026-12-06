// The room server (milestone m2-server, .claude/prds/m2-server.prd.md): the lobby of room.ts behind a WebSocket.
// Clients are not trusted: every message is parsed as unknown and junk is dropped without a word.
import { WebSocketServer, type WebSocket as Socket } from 'ws';
import { cleanSeq } from '../rules/clean.ts';
import { TICK_RATE } from '../rules/data.ts';
import { DEFAULT_PORT, LIMITS, type Limits } from './limits.ts';
import { PROTOCOL, type Refusal, type ServerMessage } from './protocol.ts';
import { createLobby, type Room, type RoomError, type Seat } from './room.ts';

export interface ServerOptions {
  port?: number; // 0 = a free port; DEFAULT_PORT by default
  manual?: boolean; // true: no timer, step() moves the ticks
  makeCode?: () => string; // as in createLobby: tests pass codes without randomness
  limits?: Partial<Limits>; // tests narrow the limits, LIMITS by default
}

export interface RoomServer {
  readonly port: number; // the port the server really listens on
  /** Manual mode only: n server ticks (1 by default), snapshots go out as from the timer. */
  step(n?: number): void;
  /** Client messages parsed so far, dropped ones included. A test waits on it to know an input arrived. */
  received(): number;
  /** Rooms open now. */
  rooms(): number;
  /** Closes every connection and the port. */
  close(): Promise<void>;
}

interface Conn {
  ws: Socket;
  code: string | null;
  seat: Seat | null;
  lastSeq: number;
  messages: number; // since the last server tick
  alive: boolean; // answered the last ping
  seen: boolean; // a heartbeat has passed since the connection opened
}

interface Entry {
  room: Room;
  conns: [Conn | null, Conn | null];
  waited: number; // server ticks spent in waiting since the room last entered it
}

const MESSAGES: Record<Exclude<Refusal, RoomError>, string> = {
  busy: 'Сервер переполнен, попробуйте позже',
  expired: 'Никто не пришёл, комната закрыта',
  'bad-version': 'Версия игры устарела, обновите страницу',
};

/** Lag in tick periods past which the timer drops the backlog instead of catching up. */
export const MAX_CATCH_UP = LIMITS.maxCatchUp;

/** Ticks owed by the clock at `now` and the next due time: a late interval catches up so the game keeps its pace,
 * but a lag over MAX_CATCH_UP periods (a stalled process) drops the backlog and resyncs instead of bursting. */
export function catchUp(due: number, now: number, period: number): { ticks: number; due: number } {
  let next = now - due > MAX_CATCH_UP * period ? now - period : due; // resync: this tick and the one before it
  let ticks = 0;
  for (; next <= now; next += period) ticks++;
  return { ticks, due: next };
}

/** Opens the port and resolves once it listens; rejects when the port cannot be bound. */
export async function startServer(options: ServerOptions = {}): Promise<RoomServer> {
  const limits: Limits = { ...LIMITS, ...options.limits };
  const lobby = createLobby(options.makeCode);
  const rooms = new Map<string, Entry>();
  const conns = new Set<Conn>();
  let received = 0;

  const wss = new WebSocketServer({ port: options.port ?? DEFAULT_PORT, maxPayload: limits.maxMessageBytes });
  await new Promise<void>((ok, fail) => {
    wss.once('listening', () => {
      wss.off('error', fail);
      ok();
    });
    wss.once('error', fail);
  });
  // An accept failure later (EMFILE under a connection flood) must not kill every room.
  wss.on('error', (err) => console.error('glyph server:', err));

  const send = (conn: Conn, msg: ServerMessage): void => {
    if (conn.ws.readyState === conn.ws.OPEN) conn.ws.send(JSON.stringify(msg));
  };

  const handle = (conn: Conn, msg: Record<string, unknown>): void => {
    if (msg.t !== 'create' && msg.t !== 'join' && msg.t !== 'in') return; // junk is dropped, the connection stays
    if (msg.v !== PROTOCOL) {
      send(conn, { t: 'refused', v: PROTOCOL, error: 'bad-version', message: MESSAGES['bad-version'] });
      conn.ws.close();
      return;
    }
    if (msg.t === 'create' || msg.t === 'join') {
      if (conn.seat !== null) return;
      if (msg.t === 'create' && rooms.size >= limits.maxRooms) {
        send(conn, { t: 'refused', v: PROTOCOL, error: 'busy', message: MESSAGES.busy });
        return;
      }
      const entry = msg.t === 'create' ? lobby.create(msg.build, msg.arena) : lobby.join(msg.code, msg.build);
      if (!entry.ok) {
        send(conn, { t: 'refused', v: PROTOCOL, error: entry.error, message: entry.message });
        return;
      }
      // The lobby just seated this player, so the room and (for seat 1) its entry exist.
      const room = lobby.room(entry.code);
      const joined = rooms.get(entry.code);
      if (entry.seat === 0 && room) rooms.set(entry.code, { room, conns: [conn, null], waited: 0 });
      else if (entry.seat === 1 && joined) joined.conns[1] = conn;
      else throw new Error(`seated in room ${entry.code} that the server does not hold`); // guard drops the room
      conn.code = entry.code;
      conn.seat = entry.seat;
      send(conn, { t: 'seat', v: PROTOCOL, code: entry.code, seat: entry.seat });
    } else if (msg.t === 'in') {
      if (conn.code === null || conn.seat === null) return;
      const seq = cleanSeq(msg.seq);
      if (seq >= conn.lastSeq + limits.seqJump) return; // a forged far seq would freeze the seat's later inputs
      conn.lastSeq = Math.max(conn.lastSeq, seq);
      rooms.get(conn.code)?.room.input(conn.seat, { seq: msg.seq, input: msg.input });
    }
  };

  /** The connection is gone. Idempotent: an oversized message fires both 'error' and 'close' on one socket. */
  const detach = (conn: Conn): void => {
    const { code, seat } = conn;
    if (code === null || seat === null) return;
    conn.code = null;
    conn.seat = null;
    const entry = rooms.get(code);
    if (!entry) return;
    entry.conns[seat] = null;
    entry.room.leave(seat);
    if (lobby.room(code) === null) {
      rooms.delete(code);
      return;
    }
    const status = entry.room.status();
    if (status === 'waiting') {
      // The fight was called off in the intro: the one who stays holds seat 0, and the room reset its seqs.
      // A join and a leave between two ticks never show the fight to tickAll, so reset the wait here.
      entry.conns = [entry.conns[0] ?? entry.conns[1], null];
      entry.waited = 0;
    }
    const stays: Seat = entry.conns[0] ? 0 : 1;
    const other = entry.conns[stays];
    if (!other) return;
    if (status === 'waiting') {
      other.seat = 0;
      other.lastSeq = 0;
    }
    send(other, { t: 'left', v: PROTOCOL, seat: stays, status });
  };

  wss.on('connection', (ws) => {
    const conn: Conn = { ws, code: null, seat: null, lastSeq: 0, messages: 0, alive: true, seen: false };
    conns.add(conn);
    // Before anything else: ws emits 'error' on an oversized message, and an unhandled 'error' kills the process.
    ws.on('error', (err) => {
      if ((err as { code?: string }).code !== 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') console.warn('glyph server: socket error:', err);
      guard(conn, () => detach(conn));
    });
    ws.on('pong', () => { conn.alive = true; });
    ws.on('close', () => {
      conns.delete(conn);
      guard(conn, () => detach(conn));
    });
    ws.on('message', (data) => {
      received++;
      if (++conn.messages > limits.maxMessagesPerTick) {
        ws.close(1008, 'too many messages');
        return;
      }
      let msg: unknown;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (typeof msg === 'object' && msg !== null && !Array.isArray(msg)) {
        guard(conn, () => handle(conn, msg as Record<string, unknown>));
      }
    });
  });

  // A throw while handling a socket event (a rules bug reached by a message or a leave) drops the player's room,
  // or closes that one socket if it has no room yet: an uncaught throw in a ws listener would kill the process.
  const guard = (conn: Conn, fn: () => void): void => {
    const code = conn.code; // detach clears conn.code before the room code that may throw
    try {
      fn();
    } catch (err) {
      conn.ws.close(1011, 'internal error'); // a second close (drop closes it too) does nothing
      const entry = code === null ? undefined : rooms.get(code);
      if (code !== null && entry) drop(code, entry, err);
      else console.error('glyph server: socket event failed, socket closed:', err);
    }
  };

  // A throw in one room's tick or socket event (a rules bug) drops that room, never the process and every other room.
  const drop = (code: string, entry: Entry, err: unknown): void => {
    console.error(`glyph server: room ${code} dropped:`, err);
    rooms.delete(code);
    for (const seat of [0, 1] as const) {
      const conn = entry.conns[seat];
      if (conn) {
        conn.code = null;
        conn.seat = null;
        conn.ws.close(1011, 'internal error');
      }
    }
    entry.room.dispose(); // no leave(): it would run the rules code that just threw; the lobby frees the code
  };

  const tickRoom = (code: string, entry: Entry): void => {
    const { room, conns } = entry;
    entry.waited = room.status() === 'waiting' ? entry.waited + 1 : 0;
    if (entry.waited > limits.waitTicks) {
      room.leave(0); // alone before a fight: the lobby drops the room
      rooms.delete(code);
      const creator = conns[0];
      if (creator) {
        creator.code = null;
        creator.seat = null;
        send(creator, { t: 'refused', v: PROTOCOL, error: 'expired', message: MESSAGES.expired });
        creator.ws.close();
      }
      return;
    }
    const snap = room.tick();
    if (!snap) return;
    for (const i of [0, 1] as const) {
      const conn = conns[i];
      if (conn && conn.ws.bufferedAmount <= limits.maxBufferedBytes) send(conn, { t: 'snap', v: PROTOCOL, state: snap.state, events: snap.events, ack: snap.ack[i] });
    }
  };

  const tickAll = (): void => {
    for (const conn of conns) conn.messages = 0;
    for (const [code, entry] of rooms) {
      try {
        tickRoom(code, entry);
      } catch (err) {
        drop(code, entry, err);
      }
    }
  };

  const period = 1000 / TICK_RATE;
  let due = performance.now();
  const timer = options.manual
    ? undefined
    : setInterval(() => {
        const next = catchUp(due, performance.now(), period);
        due = next.due;
        for (let i = 0; i < next.ticks; i++) tickAll();
      }, period / 2);

  // A half-open connection never fires 'close': no pong by the next ping ends it. So does a socket that never takes
  // a seat, which would otherwise hold a connection for nothing.
  const heartbeat = setInterval(() => {
    for (const conn of conns) {
      if (!conn.alive || (conn.seen && conn.seat === null)) {
        conn.ws.terminate();
        continue;
      }
      conn.alive = false;
      conn.seen = true;
      conn.ws.ping();
    }
  }, limits.heartbeatMs);

  const address = wss.address();
  return {
    port: typeof address === 'object' && address ? address.port : 0,
    step(n = 1) {
      for (let i = 0; i < n; i++) tickAll();
    },
    received: () => received,
    rooms: () => rooms.size,
    close() {
      clearInterval(timer);
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      return new Promise<void>((ok, fail) => wss.close((err) => (err ? fail(err) : ok())));
    },
  };
}
