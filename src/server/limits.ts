// Every limit of the room server in one place; tests narrow them through ServerOptions.limits.
export const LIMITS = {
  maxRooms: 500, // rooms open on the server at once
  waitTicks: 60 * 60 * 10, // server ticks a room waits for the second player (10 minutes at TICK_RATE 60)
  maxMessageBytes: 4096, // size of one client message
  seqJump: 10_000, // an input with seq >= last + seqJump is dropped
  maxMessagesPerTick: 30, // client messages between two server ticks; more closes the connection (a client sends one)
  maxBufferedBytes: 256 * 1024, // a client's unsent data past which its snapshots are skipped (it does not read)
  heartbeatMs: 30_000, // ping period: no pong by the next ping, or still no seat, closes the connection
  maxCatchUp: 5, // lag in tick periods past which the timer drops the backlog instead of catching up
};
export type Limits = typeof LIMITS;

/** `npm run server` listens here when PORT is not set. */
export const DEFAULT_PORT = 8787;
