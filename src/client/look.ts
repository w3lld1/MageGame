// Colours of the client: elements, mages and arenas. No DOM, no three.js.
import type { Element } from '../rules/data.ts';

/** From the hottest to the darkest, by age of a spark. */
export const ELEMENT_COLOR: Record<Element | 'lava', string[]> = {
  fire: ['#fff2b0', '#ffc845', '#ff8a2a', '#e8481c', '#8a2310'],
  ice: ['#ffffff', '#c9f3ff', '#7fd8ff', '#3fa6e0', '#1d5f8f'],
  lightning: ['#ffffff', '#f0d2ff', '#c77dff', '#9b4dff', '#5a1fa8'],
  lava: ['#fff2b0', '#ffb030', '#ff6a1a', '#c8300e', '#6a140a'],
};

/** The colours of one mage. */
export interface Palette {
  readonly robe: string;
  readonly dark: string;
  readonly trim: string;
  /** Rim light, eyes and the HUD name. */
  readonly ui: string;
}

export const PALETTES: readonly [Palette, Palette] = [
  { robe: '#148a5c', dark: '#0a3f33', trim: '#f0c25a', ui: '#5fe3a0' },
  { robe: '#b3202f', dark: '#4c0f1e', trim: '#f2b866', ui: '#ff7383' },
];

/** What stands far behind the platforms. */
export type Skyline = 'ruins' | 'spires' | 'temples';

/** The look of an arena: sky, light and stone. */
export interface ArenaLook {
  /** Sky colours: overhead, at the horizon, the glow around the moon or the sun. */
  readonly zenith: string;
  readonly horizon: string;
  /** What distance fades to. */
  readonly haze: string;
  readonly halo: string;
  /** Direction to the moon or the sun as seen from the battle plane (x right, y up), and its angular radius. */
  readonly disc: { readonly x: number; readonly y: number; readonly r: number };
  readonly stars: number;
  /** Colour and strength of the key light. */
  readonly key: string;
  readonly keyPower: number;
  /** Light from the sky side. */
  readonly ambient: string;
  readonly stone: string;
  readonly rock: string;
  /** What grows on the stone. */
  readonly moss: string;
  /** Crystals, runes and lanterns. */
  readonly glow: string;
  readonly mountain: string;
  readonly skyline: Skyline;
}

/** One look per arena of `ARENAS`, in the same order: moonlit ruins, violet dusk spires, golden dawn temples. */
const LOOKS: readonly ArenaLook[] = [
  {
    zenith: '#050a1f', horizon: '#2f5c94', haze: '#27477a', halo: '#a9cdff', disc: { x: 0.2, y: 0.13, r: 0.034 }, stars: 1,
    key: '#b4d0ff', keyPower: 2.6, ambient: '#5f86c8', stone: '#8492ab', rock: '#4a5468', moss: '#3f8f6a', glow: '#4fd8ff',
    mountain: '#26395c', skyline: 'ruins',
  },
  {
    zenith: '#120a2c', horizon: '#8a4a78', haze: '#5c3a72', halo: '#ffb9a8', disc: { x: -0.2, y: 0.125, r: 0.055 }, stars: 0.6,
    key: '#ffc4dc', keyPower: 2.5, ambient: '#a066c8', stone: '#977fa6', rock: '#57436a', moss: '#8a4a9c', glow: '#ff7af0',
    mountain: '#33244f', skyline: 'spires',
  },
  {
    zenith: '#2f86bd', horizon: '#ffc98a', haze: '#8cc6dc', halo: '#ffe9b8', disc: { x: 0.13, y: 0.12, r: 0.034 }, stars: 0,
    key: '#ffe2b0', keyPower: 3.9, ambient: '#9fd2e6', stone: '#cfae78', rock: '#77603f', moss: '#6fa52f', glow: '#ffd76a',
    mountain: '#2f7f9c', skyline: 'temples',
  },
];

/** The look of an arena; an index that is not an arena reads as the first one. */
export function arenaLook(arena: number): ArenaLook {
  return LOOKS[arena] ?? LOOKS[0];
}
