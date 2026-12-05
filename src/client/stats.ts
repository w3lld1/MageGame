// Numbers for the after-match screen, gathered from the events every client already receives (the guest too).
import { NAMES, encodeBuild, type Build } from '../rules/spell.ts';
import type { GameEvent } from '../rules/sim.ts';

export type Source = Extract<GameEvent, { type: 'hit' }>['element'];

export interface MatchStats {
  casts: [number, number];
  /** Damage each mage took, by source; a mage's own bounced shots count too. */
  taken: [Record<Source, number>, Record<Source, number>];
}

const SOURCES: readonly Source[] = ['fire', 'ice', 'lightning', 'lava'];
const noDamage = (): Record<Source, number> => ({ fire: 0, ice: 0, lightning: 0, lava: 0 });

export function newStats(): MatchStats {
  return { casts: [0, 0], taken: [noDamage(), noDamage()] };
}

export function addEvents(st: MatchStats, events: readonly GameEvent[]): void {
  for (const e of events) {
    // Snapshot events come from the other browser: skip anything that does not name one of the two mages.
    if (!('mage' in e) || (e.mage !== 0 && e.mage !== 1)) continue;
    if (e.type === 'cast') st.casts[e.mage]++;
    else if (e.type === 'hit' && SOURCES.includes(e.element) && Number.isFinite(e.damage) && e.damage >= 0) st.taken[e.mage][e.element] += e.damage;
  }
}

/** A whole non-negative number; anything else (also a string from a bad snapshot) is 0. */
const count = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.round(x) : 0);

/** Rows of the after-match table: label, then the value for each mage. Values are plain numbers, safe for HTML. */
export function statRows(st: MatchStats, wins: readonly unknown[]): [string, number, number][] {
  const total = (i: 0 | 1): number => SOURCES.reduce((a, k) => a + st.taken[i][k], 0);
  return [
    ['Раунды', count(wins[0]), count(wins[1])],
    ['Заклинаний', st.casts[0], st.casts[1]],
    ['Получил урона', count(total(0)), count(total(1))],
    ...(['fire', 'ice', 'lightning'] as const).map((k): [string, number, number] => [`  ${NAMES.element[k]}`, count(st.taken[0][k]), count(st.taken[1][k])]),
    ['  Лава', count(st.taken[0].lava), count(st.taken[1].lava)],
  ];
}

/** A plain-text match summary to paste into a chat after a playtest: builds with their codes, numbers, the winner. */
export function matchReport(st: MatchStats, wins: readonly unknown[], labels: readonly [string, string], builds: readonly [Build, Build],
  arena: string, winner: number | null): string {
  const line = (i: 0 | 1): string => {
    const t = st.taken[i];
    const total = count(t.fire + t.ice + t.lightning + t.lava);
    return `${labels[i]}: ${builds[i].name} ${encodeBuild(builds[i])}, раунды ${count(wins[i])}, заклинаний ${st.casts[i]}, ` +
      `получил урона ${total} (огонь ${count(t.fire)}, лёд ${count(t.ice)}, молния ${count(t.lightning)}, лава ${count(t.lava)})`;
  };
  return [`Глиф, матч на арене ${arena}`, line(0), line(1), winner === 0 || winner === 1 ? `Победа: ${labels[winner]}` : 'Ничья'].join('\n');
}
