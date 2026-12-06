// Every limit of the room server in one place; tests narrow them through ServerOptions.limits.
export const LIMITS = {
  maxRooms: 500, // rooms open on the server at once
  waitTicks: 60 * 60 * 10, // server ticks a room waits for the second player (10 minutes at TICK_RATE 60)
  maxMessageBytes: 4096, // size of one client message
  seqJump: 10_000, // an input with seq >= last + seqJump is dropped
};
export type Limits = typeof LIMITS;
