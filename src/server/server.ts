// The room server (milestone m2-server, .claude/prds/m2-server.prd.md): the lobby of room.ts behind a WebSocket.
// Clients are not trusted: every message is parsed as unknown and junk is dropped without a word.
import { WebSocketServer, type WebSocket as Socket } from 'ws';
import { cleanSeq } from '../rules/clean.ts';
import { LIMITS, type Limits } from './limits.ts';
import { PROTOCOL, type Refusal, type ServerMessage } from './protocol.ts';
import { createLobby, type Room, type RoomError, type Seat } from './room.ts';

export interface ServerOptions {
  port?: number; // 0 = a free port; 8787 by default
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
}

interface Entry {
  room: Room;
  conns: [Conn | null, Conn | null];
}

const MESSAGES: Record<Exclude<Refusal, RoomError>, string> = {
  busy: 'Сервер переполнен, попробуйте позже',
  expired: 'Никто не пришёл, комната закрыта',
  'bad-version': 'Версия игры устарела, обновите страницу',
};

/** Opens the port and resolves once it listens; rejects when the port cannot be bound. */
export async function startServer(options: ServerOptions = {}): Promise<RoomServer> {
  const limits: Limits = { ...LIMITS, ...options.limits };
  const lobby = createLobby(options.makeCode);
  const rooms = new Map<string, Entry>();
  let received = 0;

  const wss = new WebSocketServer({ port: options.port ?? 8787, maxPayload: limits.maxMessageBytes });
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
    if (msg.v !== PROTOCOL) {
      send(conn, { t: 'refused', v: PROTOCOL, error: 'bad-version', message: MESSAGES['bad-version'] });
      conn.ws.close();
      return;
    }
    if (msg.t === 'create' || msg.t === 'join') {
      if (conn.seat !== null) return;
      const entry = msg.t === 'create' ? lobby.create(msg.build, msg.arena) : lobby.join(msg.code, msg.build);
      if (!entry.ok) {
        send(conn, { t: 'refused', v: PROTOCOL, error: entry.error, message: entry.message });
        return;
      }
      // The lobby just seated this player, so the room and (for seat 1) its entry exist.
      if (entry.seat === 0) rooms.set(entry.code, { room: lobby.room(entry.code) as Room, conns: [conn, null] });
      else (rooms.get(entry.code) as Entry).conns[1] = conn;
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

  wss.on('connection', (ws) => {
    // Before anything else: ws emits 'error' on an oversized message, and an unhandled 'error' kills the process.
    ws.on('error', () => {});
    const conn: Conn = { ws, code: null, seat: null, lastSeq: 0 };
    ws.on('message', (data) => {
      received++;
      let msg: unknown;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (typeof msg === 'object' && msg !== null && !Array.isArray(msg)) handle(conn, msg as Record<string, unknown>);
    });
  });

  const tickAll = (): void => {
    for (const { room, conns } of rooms.values()) {
      const snap = room.tick();
      if (!snap) continue;
      for (const i of [0, 1] as const) {
        const conn = conns[i];
        if (conn) send(conn, { t: 'snap', v: PROTOCOL, state: snap.state, events: snap.events, ack: snap.ack[i] });
      }
    }
  };

  const address = wss.address();
  return {
    port: typeof address === 'object' && address ? address.port : 0,
    step(n = 1) {
      for (let i = 0; i < n; i++) tickAll();
    },
    received: () => received,
    rooms: () => rooms.size,
    close() {
      for (const ws of wss.clients) ws.terminate();
      return new Promise<void>((ok, fail) => wss.close((err) => (err ? fail(err) : ok())));
    },
  };
}
