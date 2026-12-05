// Spell modifiers, movement choices and element blocks (issue #2: tests deferred from PRs 3 and 4).
import { describe, expect, it } from 'vitest';
import { BLOCK, DT, ELEMENT_FX, MAGE, MOD_FX, PROJECTILE, ROUND, ROW } from '../src/rules/data.ts';
import { NO_INPUT, createGame, step, type GameEvent, type Input, type State } from '../src/rules/sim.ts';
import { PRESETS, type Build, type Spell } from '../src/rules/spell.ts';

const center = (s: State, i: number): { aimX: number; aimY: number } => ({ aimX: s.mages[i].x, aimY: s.mages[i].y - MAGE.hitH / 2 });
const idle = (s: State): [Input, Input] => [{ ...NO_INPUT, ...center(s, 1) }, { ...NO_INPUT, ...center(s, 0) }];
const run = (s: State, ticks: number, f: (s: State) => [Input, Input] = idle): GameEvent[] => {
  const all: GameEvent[] = [];
  for (let i = 0; i < ticks; i++) all.push(...step(s, f(s)));
  return all;
};
const build = (spell: Spell, movement: Build['movement'] = PRESETS[0].movement): Build => ({ ...PRESETS[0], movement, spells: [spell, ...PRESETS[0].spells.slice(1)] });
const hold = (aim?: { aimX: number; aimY: number }) => (st: State): [Input, Input] => {
  const i = idle(st);
  i[0] = { ...i[0], ...(aim ?? {}), cast: [true, false, false, false] };
  return i;
};

/** A fight with mage 0 using `spell` in slot 1, both mages on the centre platform `gap` apart. */
function duel(spell: Spell, gap = 60, movement?: Build['movement']): State {
  const s = createGame([build(spell, movement), PRESETS[2]]);
  run(s, Math.ceil(ROUND.introTime / DT) + 1);
  s.mages[0].x = 120 - gap / 2; s.mages[0].y = 50 * ROW;
  s.mages[1].x = 120 + gap / 2; s.mages[1].y = 50 * ROW;
  return s;
}
const bolt = (element: Spell['element'], ...mods: Spell['mods']): Spell => ({ form: 'projectile', element, mods });
/** Presses slot 1 for one tick and returns that tick's events. */
const tap = (s: State, aim?: { aimX: number; aimY: number }): GameEvent[] => run(s, 1, hold(aim));

describe('projectile modifiers', () => {
  it('fast makes the bolt quicker than a plain one', () => {
    const plain = duel(bolt('fire'));
    const fast = duel(bolt('fire', 'fast'));
    tap(plain); tap(fast);
    const speed = (s: State) => Math.hypot(s.projectiles[0].vx, s.projectiles[0].vy);
    expect(speed(fast)).toBeCloseTo(speed(plain) * MOD_FX.fastSpeed, 5);
  });
  it('split fires two weaker bolts that spread apart', () => {
    const s = duel(bolt('fire', 'split'));
    tap(s);
    expect(s.projectiles).toHaveLength(2);
    for (const p of s.projectiles) expect(p.damage).toBeCloseTo(PROJECTILE.damage * PROJECTILE.splitDamage, 5);
    const [a, b] = s.projectiles;
    expect(Math.sign(a.vy - b.vy)).not.toBe(0);
  });
  it('bounce lets a bolt come back off a wall instead of vanishing', () => {
    const s = duel(bolt('ice', 'bounce'), 30);
    const me = s.mages[0];
    // Shoot straight up into the ceiling area: a plain bolt would die on the first hit.
    tap(s, { aimX: me.x, aimY: 0 });
    const p = s.projectiles[0];
    expect(p.bounces).toBe(PROJECTILE.bounces);
    let bounced = 0;
    for (let k = 0; k < 300 && s.projectiles.length; k++) { run(s, 1); bounced = Math.max(bounced, s.projectiles[0]?.bounced ?? bounced); }
    expect(bounced).toBeGreaterThan(0);
  });
  it('homing turns the bolt toward the enemy', () => {
    const s = duel(bolt('fire', 'homing'), 80);
    const me = s.mages[0];
    // Aim well above the enemy; a homing bolt bends down toward it.
    tap(s, { aimX: me.x + 50, aimY: me.y - 60 });
    const vy0 = s.projectiles[0].vy;
    run(s, 20);
    expect(s.projectiles).toHaveLength(1);
    expect(s.projectiles[0].vy).toBeGreaterThan(vy0);
  });
  it('explode adds an area burst where the bolt lands', () => {
    const s = duel(bolt('fire', 'explode'), 40);
    tap(s);
    const ev = run(s, 120);
    expect(ev.some((e) => e.type === 'explode')).toBe(true);
  });
  it('charge: holding longer hits harder than a quick release', () => {
    const hit = (holdTicks: number): number => {
      // Ice: no burn damage over time to blur the hit itself.
      const s = duel(bolt('ice', 'charge'), 40);
      run(s, holdTicks, hold());
      const hp = s.mages[1].hp;
      run(s, 120);
      return hp - s.mages[1].hp;
    };
    const quick = hit(1);
    const full = hit(Math.ceil(MOD_FX.chargeMax / DT) + 5);
    expect(quick).toBeGreaterThan(0);
    expect(full).toBeGreaterThan(quick * 1.5);
  });
});

describe('element blocks', () => {
  it('a lightning block shocks the enemy who touches it', () => {
    const s = duel(bolt('fire'));
    const b = s.mages[1];
    s.blocks.push({ id: 9, owner: 0, element: 'lightning', x: b.x - 6, y: b.y, w: 12, h: 4, hp: 35, maxHp: 35, life: 5, explode: false, drift: false, contactCd: [0, 0] });
    const stamina = b.stamina;
    const ev = run(s, 3);
    expect(ev.filter((e) => e.type === 'hit' && e.mage === 1 && e.damage === BLOCK.contactDamage)).toHaveLength(1);
    expect(b.shockT).toBeGreaterThan(0);
    // Stamina refills a little each tick, so allow a few ticks of regeneration.
    expect(b.stamina).toBeLessThan(stamina - ELEMENT_FX.lightning.shockStamina / 2);
  });
  it('a lightning block hits once per contact cooldown and never its owner', () => {
    const s = duel(bolt('fire'));
    const [a, b] = s.mages;
    const at = (m: typeof a, id: number) => ({ id, owner: 0, element: 'lightning' as const, x: m.x - 6, y: m.y, w: 12, h: 4, hp: 35, maxHp: 35, life: 5, explode: false, drift: false, contactCd: [0, 0] as [number, number] });
    s.blocks.push(at(a, 10), at(b, 11));
    const ev = run(s, Math.floor(BLOCK.contactCooldown / DT) - 5);
    expect(ev.filter((e) => e.type === 'hit' && e.mage === 1)).toHaveLength(1);
    expect(ev.some((e) => e.type === 'hit' && e.mage === 0)).toBe(false);
    expect(a.shockT).toBe(0);
  });
  it('a held charged block that cannot be placed gives its mana and cooldown back', () => {
    const s = duel({ form: 'block', element: 'ice', mods: ['charge'] }, 30);
    const [me, foe] = s.mages;
    const mana = me.mana;
    // Hold the cast on the enemy (a block there would trap it), then release.
    run(s, 20, hold(center(s, 1)));
    const ev = run(s, 2);
    expect(ev.some((e) => e.type === 'fizzle')).toBe(true);
    expect(s.blocks.length).toBe(0);
    expect(me.cooldowns[0]).toBe(0);
    expect(me.mana).toBeGreaterThanOrEqual(mana - 1);
    expect(foe.hp).toBe(MAGE.hp);
  });
});

describe('movement choices', () => {
  it('walljump: jumping while touching a wall in the air pushes away from it', () => {
    const s = duel(bolt('fire'), 60, 'walljump');
    const me = s.mages[0];
    // Put the mage in the air right next to an ice wall on its left.
    me.y = 40 * ROW; me.vy = 0; me.grounded = false;
    s.blocks.push({ id: 9, owner: 1, element: 'ice', x: me.x - MAGE.hitW / 2 - 4, y: me.y - 40, w: 4, h: 50, hp: 90, maxHp: 90, life: 5, explode: false, drift: false, contactCd: [0, 0] });
    run(s, 1, (st) => { const i = idle(st); i[0] = { ...i[0], mx: -1 }; return i; });
    expect(me.wallDir).toBe(-1);
    run(s, 1, (st) => { const i = idle(st); i[0] = { ...i[0], jump: true, mx: -1 }; return i; });
    expect(me.vx).toBeGreaterThan(0);
    expect(me.vy).toBeLessThan(0);
  });
});
