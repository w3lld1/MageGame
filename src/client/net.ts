// Online duel by link (GDD step 5, first cut): peer to peer over WebRTC through the public PeerJS broker.
// The host runs the rules and sends snapshots; the guest sends its input every tick and draws the snapshots.
// There is no server yet, so the host is the authority; client prediction comes with the room server.
import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import type { GameEvent, Input, State } from '../rules/sim.ts';
import type { Build } from '../rules/spell.ts';

export type NetMessage =
  | { t: 'hello'; build: Build }
  | { t: 'start'; builds: [Build, Build] }
  | { t: 'in'; input: Input }
  | { t: 'snap'; state: State; events: GameEvent[] };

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
  onMessage(cb: (m: NetMessage) => void): void;
  onClose(cb: () => void): void;
  close(): void;
}

function wrap(peer: Peer, conn: DataConnection): Link {
  return {
    send: (m) => { if (conn.open) void conn.send(m); },
    onMessage: (cb) => conn.on('data', (d) => cb(d as NetMessage)),
    onClose: (cb) => { conn.on('close', cb); conn.on('error', cb); peer.on('disconnected', cb); },
    close: () => { conn.close(); peer.destroy(); },
  };
}

/** A short room code from letters that are easy to read aloud. */
export function newRoomCode(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  for (const b of bytes) s += abc[b % abc.length];
  return s;
}

/** Opens a room and resolves when a guest connects. `onReady` gets the code once the broker accepted it. */
export function hostRoom(code: string, onReady: () => void): Promise<Link> {
  return new Promise((resolve, reject) => {
    const peer = new Peer(PREFIX + code, brokerOptions());
    peer.on('open', onReady);
    peer.on('error', (e) => reject(e));
    peer.on('connection', (conn) => conn.on('open', () => resolve(wrap(peer, conn))));
  });
}

/** Joins a room by its code. */
export function joinRoom(code: string): Promise<Link> {
  return new Promise((resolve, reject) => {
    const peer = new Peer(brokerOptions());
    peer.on('error', (e) => reject(e));
    peer.on('open', () => {
      const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
      conn.on('open', () => resolve(wrap(peer, conn)));
      conn.on('error', (e) => reject(e));
    });
    setTimeout(() => reject(new Error('Комната не отвечает')), 15000);
  });
}
