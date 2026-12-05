import {
  BUILD_BUDGET, COST_PER_POINT, ELEMENTS, FORM, FORMS, MAX_MODS, MOD_COST, MODS, MOVEMENTS,
  type Element, type Form, type Mod, type Movement,
} from './data.ts';

/** A spell is data: form + element + up to two modifiers (GDD Spell Builder). */
export interface Spell {
  form: Form;
  element: Element;
  mods: Mod[];
}

/** A build: 4 spells and one movement choice. */
export interface Build {
  name: string;
  spells: Spell[];
  movement: Movement;
}

/** Modifier points a spell spends from the build budget. */
export function spellPoints(spell: Spell): number {
  return spell.mods.reduce((sum, m) => sum + MOD_COST[m], 0);
}

/** Mana cost and cooldown grow with every modifier point. */
export function spellCost(spell: Spell): { mana: number; cooldown: number } {
  const p = spellPoints(spell);
  const base = FORM[spell.form];
  return {
    mana: Math.round(base.mana * (1 + COST_PER_POINT.mana * p)),
    cooldown: +(base.cooldown * (1 + COST_PER_POINT.cooldown * p)).toFixed(2),
  };
}

export function buildPoints(build: Build): number {
  return build.spells.reduce((sum, s) => sum + spellPoints(s), 0);
}

/** Returns the reasons a build is invalid, or an empty list. Accepts anything (saved builds come from storage). */
export function validateBuild(input: unknown): string[] {
  if (typeof input !== 'object' || input === null) return ['Билд не прочитан'];
  const build = input as Partial<Build>;
  const errors: string[] = [];
  if (typeof build.name !== 'string') errors.push('У билда нет имени');
  if (!Array.isArray(build.spells) || build.spells.length !== 4) return [...errors, 'В билде должно быть 4 заклинания'];
  build.spells.forEach((s: Partial<Spell> | null, i) => {
    if (!s || !FORMS.includes(s.form as Form) || !ELEMENTS.includes(s.element as Element) || !Array.isArray(s.mods)
      || !s.mods.every((m) => MODS.includes(m))) {
      errors.push(`Заклинание ${i + 1}: неизвестная деталь`);
      return;
    }
    if (s.mods.length > MAX_MODS) errors.push(`Заклинание ${i + 1}: больше двух модификаторов`);
    if (new Set(s.mods).size !== s.mods.length) errors.push(`Заклинание ${i + 1}: модификатор повторяется`);
  });
  if (errors.length) return errors;
  const pts = buildPoints(build as Build);
  if (!Number.isFinite(pts) || pts > BUILD_BUDGET) errors.push(`Очков больше ${BUILD_BUDGET}`);
  if (!MOVEMENTS.includes(build.movement as Movement)) errors.push('Неизвестный способ движения');
  return errors;
}

const sp = (form: Form, element: Element, ...mods: Mod[]): Spell => ({ form, element, mods });

/** The three presets of the GDD. */
export const PRESETS: Build[] = [
  {
    name: 'Снайпер',
    spells: [sp('beam', 'lightning', 'charge'), sp('block', 'ice'), sp('projectile', 'ice', 'fast'), sp('shield', 'lightning')],
    movement: 'hover',
  },
  {
    name: 'Архитектор',
    spells: [sp('block', 'ice'), sp('block', 'fire'), sp('zone', 'fire', 'explode', 'charge'), sp('projectile', 'ice', 'bounce', 'split')],
    movement: 'walljump',
  },
  {
    name: 'Комета',
    spells: [sp('projectile', 'fire', 'split'), sp('zone', 'fire'), sp('shield', 'ice'), sp('projectile', 'lightning', 'homing')],
    movement: 'dash3',
  },
];

// Build code, 9 chars: the movement, then 2 chars per spell: form*3+element (0..14) and the modifier pair m1*7+m2
// (0 = no modifier, 0..48).
const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Encodes a build to a short shareable code, e.g. "0a7f3K0b2..." (name not included). */
export function encodeBuild(build: Build): string {
  let out = ALPHA[MOVEMENTS.indexOf(build.movement)];
  for (const s of build.spells) {
    out += ALPHA[FORMS.indexOf(s.form) * 3 + ELEMENTS.indexOf(s.element)];
    const m1 = s.mods[0] ? MODS.indexOf(s.mods[0]) + 1 : 0;
    const m2 = s.mods[1] ? MODS.indexOf(s.mods[1]) + 1 : 0;
    out += ALPHA[m1 * 7 + m2];
  }
  return out;
}

/** Decodes a build code; returns null for a malformed or invalid code. */
export function decodeBuild(code: string, name = 'Билд по коду'): Build | null {
  const c = code.trim();
  if (c.length !== 9) return null;
  const idx = [...c].map((ch) => ALPHA.indexOf(ch));
  if (idx.some((i) => i < 0)) return null;
  const movement = MOVEMENTS[idx[0]];
  if (!movement) return null;
  const spells: Spell[] = [];
  for (let i = 0; i < 4; i++) {
    const fe = idx[1 + i * 2];
    const mm = idx[2 + i * 2];
    const form = FORMS[Math.floor(fe / 3)];
    const element = ELEMENTS[fe % 3];
    if (!form || mm >= 49) return null;
    const mods = [Math.floor(mm / 7), mm % 7].filter((m) => m > 0).map((m) => MODS[m - 1]);
    spells.push({ form, element, mods });
  }
  const build = { name, spells, movement };
  return validateBuild(build).length ? null : build;
}

/** A link to the game page that opens this build in the builder (?build=CODE); other query and hash are dropped. */
export function buildLink(page: string, build: Build): string {
  const u = new URL(page);
  u.search = '';
  u.hash = '';
  u.searchParams.set('build', encodeBuild(build));
  return u.href;
}

/** Human-readable spell names for the UI. */
export const NAMES = {
  form: { projectile: 'Снаряд', beam: 'Луч', zone: 'Зона', block: 'Блок', shield: 'Щит' } as Record<Form, string>,
  element: { fire: 'Огонь', ice: 'Лёд', lightning: 'Молния' } as Record<Element, string>,
  mod: { fast: 'Быстрый', bounce: 'Отскок', split: 'Раздвоение', explode: 'Взрыв', charge: 'Заряд', homing: 'Наведение' } as Record<Mod, string>,
  movement: { hover: 'Парение', walljump: 'Прыжок от стены', dash3: 'Третий рывок' } as Record<Movement, string>,
};

export function spellName(s: Spell): string {
  return [NAMES.form[s.form], NAMES.element[s.element].toLowerCase(), ...s.mods.map((m) => NAMES.mod[m].toLowerCase())].join(' · ');
}
