// Messages between the room server and its clients (milestone m2-server, .claude/prds/m2-server.prd.md).
import type { Build } from '../rules/spell.ts';
import type { GameEvent, Input, State } from '../rules/sim.ts';
import type { RoomError, Seat } from './room.ts';

/** Version of the server protocol. Raised on any change of the messages. */
export const PROTOCOL = 1;

/** From a client. */
export type ClientMessage =
  | { t: 'create'; v: number; build: Build; arena: number }
  | { t: 'join'; v: number; code: string; build: Build }
  | { t: 'in'; v: number; seq: number; input: Input };

export type Refusal = RoomError | 'bad-version' | 'busy' | 'expired';

/** From the server. */
export type ServerMessage =
  | { t: 'seat'; v: number; code: string; seat: Seat }
  | { t: 'refused'; v: number; error: Refusal; message: string } // message: a plain Russian text for the player
  | { t: 'snap'; v: number; state: State; events: GameEvent[]; ack: number }
  | { t: 'left'; v: number; seat: Seat; status: 'waiting' | 'fight' | 'over' };
