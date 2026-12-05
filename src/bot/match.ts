import { createBot } from './bot.ts';
import { createGame, step, type State } from '../rules/sim.ts';
import type { Build } from '../rules/spell.ts';

export interface MatchResult {
  winner: number | null;
  rounds: number;
  ticks: number;
  hp: [number, number];
}

/** Plays a whole bot-vs-bot match without graphics. Used by tests and the balance tool. */
export function simulateMatch(builds: [Build, Build], seed: number, skill = 0.7, maxTicks = 60 * 60 * 5, arena = 0): MatchResult {
  const s: State = createGame(builds, arena);
  const bots = [createBot(0, { skill, seed: seed * 2 + 1 }), createBot(1, { skill, seed: seed * 2 + 2 })];
  while (s.phase !== 'over' && s.tick < maxTicks) step(s, [bots[0].think(s), bots[1].think(s)]);
  return { winner: s.matchWinner, rounds: s.round, ticks: s.tick, hp: [s.mages[0].hp, s.mages[1].hp] };
}
