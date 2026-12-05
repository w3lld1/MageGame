// Numbers for the after-match screen, gathered from the events every client already receives (the guest too).
import type { Element } from '../rules/data.ts';
import type { GameEvent } from '../rules/sim.ts';

export type Source = Element | 'lava';

export interface MatchStats {
  casts: [number, number];
  deaths: [number, number];
  /** Damage each mage took, by source. */
  taken: [Record<Source, number>, Record<Source, number>];
}

const noDamage = (): Record<Source, number> => ({ fire: 0, ice: 0, lightning: 0, lava: 0 });

export function newStats(): MatchStats {
  return { casts: [0, 0], deaths: [0, 0], taken: [noDamage(), noDamage()] };
}

export function addEvents(st: MatchStats, events: readonly GameEvent[]): void {
  for (const e of events) {
    // Snapshot events come from the other browser: skip anything that does not name one of the two mages.
    if (!('mage' in e) || (e.mage !== 0 && e.mage !== 1)) continue;
    if (e.type === 'cast') st.casts[e.mage]++;
    else if (e.type === 'death') st.deaths[e.mage]++;
    else if (e.type === 'hit' && e.element in st.taken[e.mage] && Number.isFinite(e.damage)) st.taken[e.mage][e.element] += e.damage;
  }
}
