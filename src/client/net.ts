// Online duel by link (milestone m3-client): the room server (src/server/) runs the rules. Every client sends its
// input each step, draws the server's snapshots and predicts its own mage (prediction.ts) from the inputs the server
// has not applied yet (`ack`).
import type { GameEvent, Input, State } from '../rules/sim.ts';
import { ARENAS } from '../rules/arena.ts';
import type { Build } from '../rules/spell.ts';
import { cleanSeq } from '../rules/clean.ts';
import { PROTOCOL as SERVER_PROTOCOL, type ClientMessage, type Refusal } from '../server/protocol.ts';
import type { Seat } from '../server/room.ts';

/** Milliseconds every message waits before it is sent; set only by the end-to-end test build (VITE_NET_DELAY). */
const SEND_DELAY = Number(import.meta.env?.VITE_NET_DELAY) || 0; // `?.`: plain Node has no import.meta.env

/** A server snapshot message that has the shape the scene draws; anything else from the server is dropped. */
export function isSnapshot(m: unknown): m is { t: 'snap'; state: State; events: GameEvent[]; ack: unknown } {
  if (typeof m !== 'object' || m === null) return false;
  const r = m as Record<string, unknown>;
  const st = r.state as Record<string, unknown> | null;
  if (r.t !== 'snap' || !Array.isArray(r.events) || r.events.length > 500 || typeof st !== 'object' || st === null) return false;
  const lists = ['mages', 'projectiles', 'zones', 'lingering', 'blocks'].map((k) => st[k]);
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const placed = (v: unknown): boolean => obj(v) && Number.isFinite(v.x) && Number.isFinite(v.y);
  return Array.isArray(st.mages) && st.mages.length === 2 && lists.every((l) => Array.isArray(l) && l.length < 1000)
    && st.mages.every(placed) && r.events.every((e) => obj(e) && typeof e.type === 'string')
    && typeof st.phase === 'string' && typeof st.tick === 'number' && Array.isArray(st.wins)
    && Number.isInteger(st.arena) && (st.arena as number) >= 0 && (st.arena as number) < ARENAS.length;
}

/** Port of the room server by default, as DEFAULT_PORT of the server. */
export const DEFAULT_SERVER_PORT = 8787;

/** The room server address: VITE_ROOM_SERVER as is when it is a ws:// or wss:// URL, else the page host on 8787. */
export function serverUrl(configured: string | undefined, page: { protocol: string; hostname: string }): string {
  if (configured && /^wss?:\/\//i.test(configured)) return configured;
  return `${page.protocol === 'https:' ? 'wss' : 'ws'}://${page.hostname}:${DEFAULT_SERVER_PORT}`;
}

/** A refusal of the server, `unreachable` when no answer came, `unknown` for an answer the client does not know;
 * `message` is plain Russian for the player. */
export class RoomRefused extends Error {
  readonly error: Refusal | 'unreachable' | 'unknown';
  constructor(error: Refusal | 'unreachable' | 'unknown', message: string) {
    super(message);
    this.name = 'RoomRefused';
    this.error = error;
  }
}

/** A server snapshot; `ack` is the last input `seq` of this seat the server applied. */
export interface Snapshot { state: State; events: GameEvent[]; ack: number }
/** The opponent left: `seat` is this player's seat from now on, `status` what the room does next. */
export interface Left { seat: Seat; status: 'waiting' | 'fight' | 'over' }

export interface Session {
  readonly code: string;
  /** Changes to 0 when the opponent of seat 1 leaves in the first intro (`left`). */
  readonly seat: Seat;
  /** Sends one input numbered `seq`; does nothing once the session is closed. */
  send(seq: number, input: Input): void;
  /** Each `on*` keeps one callback, a later call replaces it. Only snapshots of the shape `isSnapshot` accepts; anything else from the server is dropped. */
  onSnap(cb: (snap: Snapshot) => void): void;
  onLeft(cb: (left: Left) => void): void;
  /** Called once, when the connection drops or the room expires. A deliberate `close()` does not call it. */
  onClose(cb: (reason: string) => void): void;
  /** Closes the connection without calling `onClose`. */
  close(): void;
}

/** `timeoutMs`: how long to wait for the seat, 10 000 by default. `staleMs`: silence in a fight after which the
 * connection counts as lost (a half-open socket never fires close), 3 000 by default; snapshots come 30 times a second. */
export interface ConnectOptions { timeoutMs?: number; staleMs?: number }

const UNREACHABLE = 'Сервер комнат недоступен';
export const LOST = 'Связь с сервером потеряна';
const REFUSALS: readonly unknown[] = ['not-found', 'full', 'bad-build', 'bad-arena', 'bad-version', 'busy', 'expired'] satisfies Refusal[];
const STATUSES: readonly unknown[] = ['waiting', 'fight', 'over'] satisfies Left['status'][];
const isSeat = (v: unknown): v is Seat => v === 0 || v === 1;
const isRefusal = (v: unknown): v is Refusal => REFUSALS.includes(v);
const isStatus = (v: unknown): v is Left['status'] => STATUSES.includes(v);

/** A server message as an object, or null for anything that is not JSON of an object. */
function parse(data: unknown): Record<string, unknown> | null {
  try {
    const raw: unknown = JSON.parse(String(data));
    return typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : null;
  } catch { return null; }
}

/** Connects, sends `hello` and resolves once the server gives a seat; rejects with RoomRefused otherwise. */
function open(url: string, hello: ClientMessage, options: ConnectOptions): Promise<Session> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch (e) {
      // A bad VITE_ROOM_SERVER or ws:// from an https page throws here: the player sees «unreachable», the console why.
      console.warn('Glyph: cannot open the room server socket', url, e);
      reject(new RoomRefused('unreachable', UNREACHABLE));
      return;
    }
    const timer = setTimeout(() => fail(new RoomRefused('unreachable', UNREACHABLE)), options.timeoutMs ?? 10_000);
    let seated = false;
    let closed = false;
    let seat: Seat = 0;
    let snapCb: ((snap: Snapshot) => void) | null = null;
    let leftCb: ((left: Left) => void) | null = null;
    let closeCb: ((reason: string) => void) | null = null;
    let lostReason: string | null = null; // replayed to an `onClose` registered after the drop
    let fighting = false; // snapshots are flowing; the waiting room is silent by design
    let heard = 0; // performance.now() of the last snapshot
    let warned = false;
    let watch: ReturnType<typeof setInterval> | undefined;
    const warnOnce = (what: string, m: unknown): void => {
      if (!warned) console.warn('Glyph: dropped a server message:', what, m);
      warned = true;
    };
    const fail = (e: RoomRefused): void => {
      if (seated || closed) return;
      closed = true;
      clearTimeout(timer);
      ws.close();
      reject(e);
    };
    const drop = (reason: string): void => {
      if (closed) return;
      closed = true;
      clearInterval(watch);
      lostReason = reason;
      ws.close();
      closeCb?.(reason);
    };
    ws.addEventListener('open', () => ws.send(JSON.stringify(hello)));
    // A browser fires `close` after every `error`; both are handled so neither order leaves the promise pending.
    ws.addEventListener('error', () => fail(new RoomRefused('unreachable', UNREACHABLE)));
    ws.addEventListener('close', (e) => {
      if (!seated) { fail(new RoomRefused('unreachable', UNREACHABLE)); return; }
      if (!closed) console.warn('Glyph: room server closed the connection', e.code, e.reason);
      drop(LOST); // the server's own close reason is English ('internal error'), the player gets a fixed text
    });
    ws.addEventListener('message', (e) => {
      const m = parse(e.data);
      if (closed) return;
      if (m === null) { warnOnce('not JSON of an object', e.data); return; }
      const text = typeof m.message === 'string' && m.message ? m.message : 'Сервер отказал';
      if (!seated) {
        // An unknown refusal code still rejects with the server's text, under `unknown`.
        if (m.t === 'refused') fail(new RoomRefused(isRefusal(m.error) ? m.error : 'unknown', text));
        if (m.t !== 'seat') return;
        if (typeof m.code !== 'string' || !/^[A-Za-z0-9]{1,16}$/.test(m.code) || !isSeat(m.seat)) {
          console.warn('Glyph: the room server sent a bad seat', m);
          fail(new RoomRefused('unknown', 'Сервер ответил непонятно'));
          return;
        }
        seated = true;
        clearTimeout(timer);
        const staleMs = options.staleMs ?? 3000;
        watch = setInterval(() => {
          if (fighting && performance.now() - heard > staleMs) {
            console.warn('Glyph: no snapshot from the room server for', staleMs, 'ms');
            drop(LOST);
          }
        }, Math.min(1000, staleMs / 2));
        seat = m.seat;
        resolve({
          code: m.code,
          get seat() { return seat; },
          send: (seq, input) => {
            if (closed || ws.readyState !== WebSocket.OPEN) return;
            const msg = JSON.stringify({ t: 'in', v: SERVER_PROTOCOL, seq, input } satisfies ClientMessage);
            if (!SEND_DELAY) { ws.send(msg); return; }
            // Test builds only: a fixed delay stands in for a slow network.
            setTimeout(() => { if (!closed && ws.readyState === WebSocket.OPEN) ws.send(msg); }, SEND_DELAY);
          },
          onSnap: (cb) => { snapCb = cb; },
          onLeft: (cb) => { leftCb = cb; },
          onClose: (cb) => { closeCb = cb; if (lostReason !== null) cb(lostReason); },
          close: () => { if (closed) return; closed = true; clearInterval(watch); ws.close(); },
        });
        return;
      }
      if (isSnapshot(m)) {
        fighting = true;
        heard = performance.now(); // only a snapshot proves the fight is alive
        snapCb?.({ state: m.state, events: m.events, ack: cleanSeq(m.ack) });
      } else if (m.t === 'left' && isSeat(m.seat) && isStatus(m.status)) {
        // The server renumbers only when the room goes back to waiting (a leave in the first intro).
        if (m.status === 'waiting') { seat = m.seat; fighting = false; }
        leftCb?.({ seat, status: m.status });
      } else if (m.t === 'refused') drop(text); // any refusal after the seat ends the session; the server sends only `expired`
      else warnOnce(String(m.t), m);
    });
  });
}

/** Creates a room: resolves with seat 0 and the room code. */
export function createRoom(url: string, build: Build, arena: number, options: ConnectOptions = {}): Promise<Session> {
  return open(url, { t: 'create', v: SERVER_PROTOCOL, build, arena }, options);
}

/** Joins a room by its code: resolves with seat 1. */
export function joinRoom(url: string, code: string, build: Build, options: ConnectOptions = {}): Promise<Session> {
  return open(url, { t: 'join', v: SERVER_PROTOCOL, code, build }, options);
}
