// Online duel by link (GDD step 5, first cut): peer to peer over WebRTC through the public PeerJS broker.
// The host runs the rules and sends snapshots; the guest sends its input every tick and draws the snapshots.
// There is no server yet, so the host is the authority. The guest predicts its own mage from the last snapshot and the
// inputs the host has not applied yet (`predict` in prediction.ts); the host applies the guest's inputs one per step (`takeInput`).
import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import type { GameEvent, Input, State } from '../rules/sim.ts';
import { ARENAS } from '../rules/arena.ts';
import type { Build } from '../rules/spell.ts';
import { cleanSeq, roomCode } from '../rules/clean.ts';
import { PROTOCOL as SERVER_PROTOCOL, type ClientMessage, type Refusal } from '../server/protocol.ts';
import type { Seat } from '../server/room.ts';

/** Raised whenever the messages change, so peers on different builds refuse each other with a clear message. */
export const PROTOCOL = 3;

export type NetMessage =
  | { t: 'hello'; build: Build; v: number }
  | { t: 'start'; builds: [Build, Build]; v: number; arena: number }
  /** `seq` numbers the guest's inputs; the host echoes the last one it applied as `ack` for the guest's prediction. */
  | { t: 'in'; input: Input; seq: number }
  | { t: 'snap'; state: State; events: GameEvent[]; ack: number };

const PREFIX = 'glyph-duel-';

/** The signalling broker: the public PeerJS cloud unless the build sets VITE_PEER_HOST (local tests use their own). */
function brokerOptions(): PeerOptions {
  const host = import.meta.env.VITE_PEER_HOST as string | undefined;
  if (!host) return {};
  const [name, port] = host.split(':');
  return { host: name, port: Number(port) || 9000, path: '/', secure: false };
}

export interface Link {
  send(m: NetMessage): void;
  /** Messages arrive as they came off the wire: the receiver checks them (`cleanInput`, `cleanBuild`, `isSnapshot`). */
  onMessage(cb: (m: unknown) => void): void;
  /** Called once, when the connection drops. A deliberate `close()` does not call it. */
  onClose(cb: (reason: string) => void): void;
  close(): void;
}

/** Milliseconds every message waits before it is sent; set only by the end-to-end test build (VITE_NET_DELAY). */
const SEND_DELAY = Number(import.meta.env.VITE_NET_DELAY) || 0;

function wrap(peer: Peer, conn: DataConnection): Link {
  let closed = false;
  let closeCb: ((reason: string) => void) | null = null;
  const drop = (reason: string): void => {
    if (closed) return;
    closed = true;
    peer.destroy();
    closeCb?.(reason);
  };
  conn.on('close', () => drop('close'));
  conn.on('error', (e) => { console.warn('Glyph: connection error', e.type, e); drop(e.type); });
  // Losing the broker after the peers met does not break the duel: only the data connection matters.
  peer.on('error', (e) => console.warn('Glyph: broker error', e.type, e));
  return {
    send: (m) => {
      if (closed || !conn.open) return;
      if (!SEND_DELAY) { void conn.send(m); return; }
      // Test builds only: a fixed delay stands in for a slow network. The message is copied now, as sending would.
      const copy = structuredClone(m);
      setTimeout(() => { if (!closed && conn.open) void conn.send(copy); }, SEND_DELAY);
    },
    onMessage: (cb) => conn.on('data', (d: unknown) => { if (!closed) cb(d); }),
    onClose: (cb) => { closeCb = cb; },
    close: () => { if (closed) return; closed = true; conn.close(); peer.destroy(); },
  };
}

/** A host snapshot that has the shape the scene draws; anything else from the peer is dropped. */
export function isSnapshot(m: unknown): m is Extract<NetMessage, { t: 'snap' }> {
  if (typeof m !== 'object' || m === null) return false;
  const r = m as Record<string, unknown>;
  const st = r.state as Record<string, unknown> | null;
  if (r.t !== 'snap' || !Array.isArray(r.events) || r.events.length > 500 || typeof st !== 'object' || st === null) return false;
  const lists = ['mages', 'projectiles', 'zones', 'lingering', 'blocks'].map((k) => st[k]);
  return Array.isArray(st.mages) && st.mages.length === 2 && lists.every((l) => Array.isArray(l) && l.length < 1000)
    && typeof st.phase === 'string' && typeof st.tick === 'number' && Array.isArray(st.wins)
    && Number.isInteger(st.arena) && (st.arena as number) >= 0 && (st.arena as number) < ARENAS.length;
}

/** A short room code from letters that are easy to read aloud. */
export const newRoomCode = (): string => roomCode(() => crypto.getRandomValues(new Uint8Array(1))[0]);

export interface Room {
  link: Promise<Link>;
  /** Stops waiting and frees the room code. */
  cancel(): void;
}

/** Opens a room; `link` resolves when a guest connects. `onReady` runs once the broker accepted the code. */
export function hostRoom(code: string, onReady: () => void): Room {
  const peer = new Peer(PREFIX + code, brokerOptions());
  let linked = false;
  const link = new Promise<Link>((resolve, reject) => {
    peer.on('open', onReady);
    peer.on('error', (e) => { if (!linked) { peer.destroy(); reject(e); } });
    // One guest per room: the first connection that opens wins, later ones are closed. A connection that never opens
    // does not lock the room, so the same link can be retried.
    peer.on('connection', (conn) => conn.on('open', () => {
      if (linked) { conn.close(); return; }
      linked = true;
      resolve(wrap(peer, conn));
    }));
  });
  return { link, cancel: () => { if (!linked) peer.destroy(); } };
}

/** Joins a room by its code. */
export function joinPeerRoom(code: string): Promise<Link> {
  return new Promise((resolve, reject) => {
    const peer = new Peer(brokerOptions());
    let done = false;
    const fail = (e: unknown): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      peer.destroy();
      reject(e);
    };
    const timer = setTimeout(() => fail(new Error('Комната не отвечает')), 15000);
    peer.on('error', fail);
    peer.on('open', () => {
      const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
      conn.on('open', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(wrap(peer, conn));
      });
      conn.on('error', fail);
    });
  });
}

// Room server session (milestone m3-client): the server runs the rules, every client sends its input and draws snapshots.

/** Port of the room server by default, as DEFAULT_PORT of the server. */
export const DEFAULT_SERVER_PORT = 8787;

/** The room server address: VITE_ROOM_SERVER as is when it is a ws:// or wss:// URL, else the page host on 8787. */
export function serverUrl(configured: string | undefined, page: { protocol: string; hostname: string }): string {
  if (configured && /^wss?:\/\//i.test(configured)) return configured;
  return `${page.protocol === 'https:' ? 'wss' : 'ws'}://${page.hostname}:${DEFAULT_SERVER_PORT}`;
}

/** A refusal of the server, or `unreachable` when no answer came; `message` is plain Russian for the player. */
export class RoomRefused extends Error {
  readonly error: Refusal | 'unreachable';
  constructor(error: Refusal | 'unreachable', message: string) {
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
  /** Each `on*` keeps one callback, a later call replaces it, as in `Link`. Only snapshots of the shape `isSnapshot` accepts; anything else from the server is dropped. */
  onSnap(cb: (snap: Snapshot) => void): void;
  onLeft(cb: (left: Left) => void): void;
  /** Called once, when the connection drops or the room expires. A deliberate `close()` does not call it. */
  onClose(cb: (reason: string) => void): void;
  /** Closes the connection without calling `onClose`. */
  close(): void;
}

/** `timeoutMs`: how long to wait for the seat, 10 000 by default. */
export interface ConnectOptions { timeoutMs?: number }

const UNREACHABLE = 'Сервер комнат недоступен';
const LOST = 'Связь с сервером потеряна';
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
      if (m === null || closed) return;
      const text = typeof m.message === 'string' && m.message ? m.message : 'Сервер отказал';
      if (!seated) {
        // An unknown refusal code still rejects with the server's text, under the neutral `unreachable`.
        if (m.t === 'refused') fail(new RoomRefused(isRefusal(m.error) ? m.error : 'unreachable', text));
        if (m.t !== 'seat' || typeof m.code !== 'string' || !/^[A-Za-z0-9]{1,16}$/.test(m.code) || !isSeat(m.seat)) return;
        seated = true;
        clearTimeout(timer);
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
          close: () => { if (closed) return; closed = true; ws.close(); },
        });
        return;
      }
      if (isSnapshot(m)) snapCb?.({ state: m.state, events: m.events, ack: cleanSeq(m.ack) });
      else if (m.t === 'left' && isSeat(m.seat) && isStatus(m.status)) {
        seat = m.seat;
        leftCb?.({ seat, status: m.status });
      } else if (m.t === 'refused') drop(text); // any refusal after the seat ends the session; the server sends only `expired`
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
