// The mage sprite: 10 x 11 characters of strict ASCII, so that it fits the camera's mage box (MAGE_BOX) at the
// cell size of camera.ts. Composed from hand-drawn parts so that every pose and animation frame stays consistent.
// Drawn facing right; mirrored for the left. The staff is drawn by code so that it points where the mage aims.

import type { Form } from '../rules/data.ts';

export const SPRITE_W = 10;
export const SPRITE_H = 11;
/** The front hand of the cast torso, facing right: the staff starts there. */
export const HAND = { col: 9, row: 5 } as const;

/** Colour roles a sprite cell can take; the renderer maps them to the mage's palette. */
export type Role = 'hat' | 'accent' | 'skin' | 'beard' | 'eye' | 'robe' | 'trim' | 'cloak' | 'boot' | 'glow';

export interface SpriteCell {
  ch: string;
  role: Role;
}

export type Frame = (SpriteCell | null)[][];

interface Part {
  rows: string[];
  role: Role;
  /** Chars that take another role than the part's own. */
  special?: Record<string, Role>;
}

const HAT_TIPS = [['     /\\   '], ['     /\\_  '], ['    _/\\   ']];
const HAT_BODY = ['    /* \\  ', ' __/_.__\\_'];
const HEADS = {
  normal: ['   ( o )> ', '    \\vV/  '],
  blink: ['   ( - )> ', '    \\vV/  '],
  hurt: ['   ( x )> ', '    \\vo/  '],
  cast: ['   ( O )> ', '    \\vV/  '],
};
const TORSOS = {
  idle: ['  /|vv|\\  ', '  (|=#|)  '],
  cast: ['  /|vv|\\__', '  (|=#|   '],
  up: ['  /|vv|\\ )', '  (|=#|/  '],
  hurt: [' \\/|vv|\\/ ', '   |=#|   '],
  dash: ['__/|vv|\\  ', '(_/|=#|\\  '],
};
/**
 * Cast overlay per spell form: the torso (the front hand stays at HAND, where the staff starts) and a glow of
 * 4 phases (frame % 4) stamped from `at`, both facing right.
 */
const CASTS: Record<Form, { torso: string[]; at: { row: number; col: number }; glow: [string[], string[], string[], string[]] }> = {
  // A push forward: a spark grows in front of the hand.
  projectile: { torso: TORSOS.cast, at: { row: 4, col: 8 }, glow: [['. '], ['o '], ['o-'], ['*=']] },
  // Both hands forward, the light pulses along them.
  beam: { torso: ['  /|vv|\\__', '  (|=#|=__'], at: { row: 4, col: 8 }, glow: [['=-'], ['-='], ['=='], ['--']] },
  // The free arm points down, dust rises under it.
  zone: { torso: ['  /|vv|\\__', '  (|=#|\\  '], at: { row: 6, col: 8 }, glow: [[' .'], ['. '], ['..'], [':.']] },
  // An open palm raises a wall in front.
  block: { torso: ['  /|vv|\\__', '  (|=#|  |'], at: { row: 4, col: 9 }, glow: [['|'], ['['], ['#'], ['H']] },
  // Arms crossed over the chest, a ring flickers around the hand.
  shield: { torso: ['  /|vv|\\__', '  (|X#|   '], at: { row: 4, col: 8 }, glow: [['()'], ['(o'], ['o)'], ['{}']] },
};
// Two rows of robe down to the boots, so the legs show under the hem with no gap.
const SKIRTS = [
  ['  / || \\  ', ' /__||__\\ '],
  ['  / ||  \\ ', ' /__||___\\'],
  [' /  ||  \\ ', '/___||__\\ '],
  ['  | || |  ', ' /__||__\\ '],
];
const LEGS = {
  stand: ['   |  |   ', '  _|  |_  '],
  run: [
    ['   |  \\   ', '  _|   \\_ '],
    ['   |   \\  ', '  /     \\_'],
    ['  /   |   ', '_/   _|   '],
    [' /    |   ', '/    _|   '],
    ['   \\ |    ', '    \\_|_  '],
    ['   / \\    ', ' _/   \\_  '],
    ['  |   \\   ', ' _|    \\_ '],
    ['   | /    ', '  _|_/    '],
  ],
  jump: ['   /  \\   ', '  /_  _\\  '],
  fall: ['   |  |   ', '   /  \\   '],
  hover: ['    \\/    ', '    ``    '],
  wall: ['   |  |>  ', '   |  |>  '],
  land: ['  _\\  /_  ', ' /__  __\\ '],
  dash: ['  \\   \\   ', '   \\_  \\_ '],
};
const CLOAKS = [
  ['(', '\\', ' |', '/'],
  ['(', ' \\', ' |', '|'],
  [' (', '|', '/', ' \\'],
  ['(', '/', '\\', '/'],
];

export type Pose = 'idle' | 'run' | 'jump' | 'fall' | 'hover' | 'cast' | 'castUp' | 'hurt' | 'wall' | 'land' | 'dash' | 'dead';

export interface PoseParams {
  pose: Pose;
  frame: number; // animation frame counter (grows with time)
  blink: boolean;
  /** Form of the spell being cast: the side cast pose ('cast') of each form has its own animation; other poses and none ignore it. */
  form?: Form;
}

const EMPTY_ROW = (): (SpriteCell | null)[] => Array<SpriteCell | null>(SPRITE_W).fill(null);

function stamp(out: Frame, part: Part, row: number, col = 0): void {
  part.rows.forEach((line, r) => {
    const y = row + r;
    if (y < 0 || y >= SPRITE_H) return;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const x = col + i;
      if (ch === ' ' || x < 0 || x >= SPRITE_W) continue;
      out[y][x] = { ch, role: part.special?.[ch] ?? part.role };
    }
  });
}

/** Builds one frame of the mage, facing right. */
export function mageFrame(p: PoseParams): Frame {
  const out: Frame = Array.from({ length: SPRITE_H }, EMPTY_ROW);
  const f = Math.max(0, Math.floor(p.frame || 0));
  // Landing squashes the whole mage one row down; idle breathes, running bobs.
  const bob = p.pose === 'land' ? 1 : p.pose === 'idle' ? (Math.floor(f / 2) % 2) : p.pose === 'run' ? (f % 2) : 0;
  const tip = p.pose === 'dash' ? 1 : p.pose === 'run' || p.pose === 'fall' || p.pose === 'hover' ? 1 + (Math.floor(f / 2) % 2) : (Math.floor(f / 3) % 3 === 2 ? 2 : 0);
  // Cloak flutters behind (left side when facing right).
  const cloak = CLOAKS[(Math.floor(f / 2) + (p.pose === 'run' || p.pose === 'hover' ? 1 : 0)) % CLOAKS.length];
  // The cloak and robe end at row 8 whatever the bob, so they never cover the boots.
  stamp(out, { rows: bob ? cloak.slice(0, -1) : cloak, role: 'cloak' }, 5 + bob);
  stamp(out, { rows: HAT_TIPS[tip], role: 'hat' }, 0 + bob);
  stamp(out, { rows: HAT_BODY, role: 'hat', special: { '*': 'accent', '.': 'accent' } }, 1 + bob);
  const head = p.pose === 'hurt' || p.pose === 'dead' ? HEADS.hurt : p.pose === 'cast' || p.pose === 'castUp' ? HEADS.cast : p.blink ? HEADS.blink : HEADS.normal;
  stamp(out, { rows: head, role: 'skin', special: { o: 'eye', O: 'eye', x: 'eye', '-': 'eye', v: 'beard', V: 'beard' } }, 3 + bob);
  const cast = p.pose === 'cast' && p.form ? CASTS[p.form] : undefined;
  const torso = cast ? cast.torso : p.pose === 'cast' ? TORSOS.cast : p.pose === 'castUp' ? TORSOS.up : p.pose === 'hurt' ? TORSOS.hurt : p.pose === 'dash' ? TORSOS.dash : TORSOS.idle;
  stamp(out, { rows: torso, role: 'robe', special: { v: 'beard', '=': 'trim', '#': 'accent', '(': 'skin', ')': 'skin', _: 'skin' } }, HAND.row + bob);
  if (cast) stamp(out, { rows: cast.glow[f % 4], role: 'glow' }, cast.at.row + bob, cast.at.col);
  const skirt = SKIRTS[p.pose === 'run' ? Math.floor(f / 2) % 3 : p.pose === 'hover' || p.pose === 'dash' ? 2 : p.pose === 'jump' ? 3 : 0];
  stamp(out, { rows: bob ? [skirt[1]] : skirt, role: 'robe', special: { _: 'trim' } }, 7 + bob);
  let legs: string[];
  if (p.pose === 'run') legs = LEGS.run[f % LEGS.run.length];
  else if (p.pose === 'jump') legs = LEGS.jump;
  else if (p.pose === 'fall') legs = LEGS.fall;
  else if (p.pose === 'hover') legs = LEGS.hover;
  else if (p.pose === 'wall') legs = LEGS.wall;
  else if (p.pose === 'land') legs = LEGS.land;
  else if (p.pose === 'dash') legs = LEGS.dash;
  else legs = LEGS.stand;
  // Boots stay on the two ground rows; the robe hem ends on the row above them whatever the bob.
  stamp(out, { rows: legs, role: 'boot', special: { '`': 'glow' } }, SPRITE_H - 2);
  if (p.pose === 'dead') return collapse(out, f);
  return out;
}

/** The death animation: the mage crumbles row by row over 8 frames. */
function collapse(frame: Frame, f: number): Frame {
  const k = Math.min(8, f);
  const out: Frame = Array.from({ length: SPRITE_H }, EMPTY_ROW);
  const drop = Math.round((k / 8) * SPRITE_H * 0.6);
  for (let y = 0; y < SPRITE_H; y++) {
    for (let x = 0; x < SPRITE_W; x++) {
      const c = frame[y][x];
      if (!c) continue;
      const ny = Math.min(SPRITE_H - 1, y + Math.round(drop * (y / SPRITE_H) + drop * 0.5));
      if ((x * 7 + y * 3 + k) % 8 < k * 0.7) continue;
      out[ny][x] = { ch: k > 4 ? '.' : c.ch, role: c.role };
    }
  }
  return out;
}

const MIRROR: Record<string, string> = {
  '/': '\\', '\\': '/', '(': ')', ')': '(', '<': '>', '>': '<', '[': ']', ']': '[', '{': '}', '}': '{', d: 'b', b: 'd', p: 'q', q: 'p',
};

/** Mirrors a frame horizontally (for a mage facing left). */
export function mirror(frame: Frame): Frame {
  return frame.map((row) => [...row].reverse().map((c) => (c ? { ch: MIRROR[c.ch] ?? c.ch, role: c.role } : null)));
}

/** The staff as a line of characters from the hand, pointing at `angle` (radians, y down). */
export function staffChars(angle: number): string {
  const a = ((angle % Math.PI) + Math.PI) % Math.PI; // 0..PI, direction-insensitive for the line char
  if (a < Math.PI / 8 || a > (7 * Math.PI) / 8) return '-';
  if (a < (3 * Math.PI) / 8) return '\\';
  if (a < (5 * Math.PI) / 8) return '|';
  return '/';
}

/** Big title lettering for the menu (ASCII, 5 rows). */
export const TITLE = [
  '  ____  _  __   __ ____   _   _ ',
  ' / ___|| | \\ \\ / /|  _ \\ | | | |',
  '| |  _ | |  \\ V / | |_) || |_| |',
  '| |_| || |___| |  |  __/ |  _  |',
  ' \\____||_____|_|  |_|    |_| |_|',
];
