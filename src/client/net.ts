// Online duel by link (GDD step 5, first cut): peer to peer over WebRTC through the public PeerJS broker.
// The host runs the rules and sends snapshots; the guest sends its input every tick and draws the snapshots.
// There is no server yet, so the host is the authority. The guest predicts its own mage from the last snapshot and the
// inputs the host has not applied yet (`predict` in prediction.ts); the host applies the guest's inputs one per step (`takeInput`).
import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import type { GameEvent, Input, State } from '../rules/sim.ts';
import { ARENAS } from '../rules/arena.ts';
import type { Build } from '../rules/spell.ts';
import { roomCode } from '../rules/clean.ts';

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
export function joinRoom(code: string): Promise<Link> {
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
