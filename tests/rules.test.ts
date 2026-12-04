import { describe, expect, it } from 'vitest';
import { MAGE, ROUND, DT, ROW } from '../src/rules/data.ts';
import { simulateMatch } from '../src/bot/match.ts';
import { NO_INPUT, createGame, step, type Input, type State } from '../src/rules/sim.ts';
import { PRESETS, buildPoints, decodeBuild, encodeBuild, spellCost, validateBuild } from '../src/rules/spell.ts';

const idle = (s: State): [Input, Input] => [
  { ...NO_INPUT, aimX: s.mages[1].x, aimY: s.mages[1].y - MAGE.hitH / 2 },
  { ...NO_INPUT, aimX: s.mages[0].x, aimY: s.mages[0].y - MAGE.hitH / 2 },
];
function run(s: State, ticks: number, f: (s: State) => [Input, Input] = idle): void {
  for (let i = 0; i < ticks; i++) step(s, f(s));
}
function fight(): State {
  const s = createGame([PRESETS[0], PRESETS[2]]);
  run(s, Math.ceil(ROUND.introTime / DT) + 1);
  return s;
}

describe('spell costs and builds', () => {
  it('presets fit the 12-point budget', () => {
    for (const b of PRESETS) {
      expect(validateBuild(b)).toEqual([]);
      expect(buildPoints(b)).toBeLessThanOrEqual(12);
    }
  });
  it('each modifier point raises mana cost and cooldown', () => {
    const plain = spellCost({ form: 'projectile', element: 'fire', mods: [] });
    const modded = spellCost({ form: 'projectile', element: 'fire', mods: ['homing'] });
    expect(modded.mana).toBeGreaterThan(plain.mana);
    expect(modded.cooldown).toBeGreaterThan(plain.cooldown);
  });
  it('rejects a build over budget and duplicate modifiers', () => {
    const over = { name: 'x', movement: 'hover' as const, spells: Array(4).fill({ form: 'projectile', element: 'fire', mods: ['homing', 'split'] }) };
    expect(validateBuild(over).length).toBeGreaterThan(0);
    const dup = { ...PRESETS[0], spells: [{ form: 'beam' as const, element: 'ice' as const, mods: ['fast' as const, 'fast' as const] }, ...PRESETS[0].spells.slice(1)] };
    expect(validateBuild(dup).length).toBeGreaterThan(0);
  });
  it('build codes round-trip', () => {
    for (const b of PRESETS) {
      const code = encodeBuild(b);
      expect(code).toHaveLength(9);
      const back = decodeBuild(code, b.name);
      expect(back).toEqual(b);
    }
    expect(decodeBuild('garbage')).toBeNull();
  });
});

describe('movement', () => {
  it('a mage stands on its spawn platform', () => {
    const s = fight();
    run(s, 60);
    expect(s.mages[0].grounded).toBe(true);
    expect(s.mages[0].y).toBeCloseTo(54 * ROW, 0);
  });
  it('hovering rises well above a plain jump, and hover drains stamina', () => {
    const s = fight();
    // An open column with nothing overhead.
    s.mages[0].x = 92;
    const startY = s.mages[0].y;
    let minY = startY;
    run(s, 150, (st) => {
      const inp = idle(st);
      inp[0] = { ...inp[0], jump: true };
      minY = Math.min(minY, st.mages[0].y);
      return inp;
    });
    const plainJumpHeight = (MAGE.jumpSpeed ** 2) / (2 * MAGE.gravity);
    expect(startY - minY).toBeGreaterThan(plainJumpHeight + 15 * ROW);
    expect(s.mages[0].stamina).toBeLessThan(MAGE.stamina);
  });
  it('dash moves the mage about 16 wu towards the aim and spends a charge', () => {
    const s = fight();
    const m = s.mages[0];
    const x0 = m.x;
    const charges = m.dashCharges;
    step(s, [{ ...NO_INPUT, dash: true, aimX: m.x + 100, aimY: m.y - MAGE.hitH / 2 }, idle(s)[1]]);
    expect(m.x - x0).toBeGreaterThan(12);
    expect(m.dashCharges).toBe(charges - 1);
  });
  it('the dash3 movement gives a third charge', () => {
    const s = fight();
    expect(s.mages[1].build.movement).toBe('dash3');
    expect(s.mages[1].dashCharges).toBe(3);
  });
});

describe('spells', () => {
  it('a projectile flies to the enemy and hurts it', () => {
    const s = fight();
    const p0 = { ...PRESETS[2], spells: [{ form: 'projectile' as const, element: 'fire' as const, mods: [] }, ...PRESETS[2].spells.slice(1)] };
    s.mages[0].build = p0;
    // Put both mages on the same height with a clear line.
    s.mages[0].x = 110; s.mages[0].y = 50 * ROW;
    s.mages[1].x = 130; s.mages[1].y = 50 * ROW;
    const hp = s.mages[1].hp;
    run(s, 1, (st) => { const i = idle(st); i[0] = { ...i[0], cast: [true, false, false, false] }; return i; });
    run(s, 30);
    expect(s.mages[1].hp).toBeLessThan(hp);
    expect(s.mages[1].burnT).toBeGreaterThan(0);
  });
  it('a beam waits for its 0.4 s charge before it hits', () => {
    const s = fight();
    s.mages[0].build = { ...PRESETS[0], spells: [{ form: 'beam', element: 'fire', mods: [] }, ...PRESETS[0].spells.slice(1)] };
    s.mages[0].x = 110; s.mages[0].y = 50 * ROW;
    s.mages[1].x = 135; s.mages[1].y = 50 * ROW;
    const hp = s.mages[1].hp;
    run(s, 1, (st) => { const i = idle(st); i[0] = { ...i[0], cast: [true, false, false, false] }; return i; });
    run(s, 20);
    expect(s.mages[1].hp).toBe(hp);
    run(s, 10);
    expect(s.mages[1].hp).toBeLessThan(hp);
  });
  it('an ice block stops a beam ("Блок бьёт луч")', () => {
    const s = fight();
    s.mages[0].build = { ...PRESETS[0], spells: [{ form: 'beam', element: 'fire', mods: [] }, ...PRESETS[0].spells.slice(1)] };
    s.mages[0].x = 104; s.mages[0].y = 50 * ROW;
    s.mages[1].x = 136; s.mages[1].y = 50 * ROW;
    s.blocks.push({ id: 99, owner: 1, element: 'ice', x: 118, y: 30 * ROW, w: 4, h: 20 * ROW, hp: 500, maxHp: 500, life: 8, explode: false, drift: false, contactCd: [0, 0] });
    const hp = s.mages[1].hp;
    run(s, 1, (st) => { const i = idle(st); i[0] = { ...i[0], cast: [true, false, false, false] }; return i; });
    run(s, 40);
    expect(s.mages[1].hp).toBe(hp);
  });
  it('a shield reflects a projectile back to its caster', () => {
    const s = fight();
    s.mages[0].build = { ...PRESETS[0], spells: [{ form: 'projectile', element: 'ice', mods: [] }, ...PRESETS[0].spells.slice(1)] };
    s.mages[0].x = 104; s.mages[0].y = 50 * ROW;
    s.mages[1].x = 136; s.mages[1].y = 50 * ROW;
    s.mages[1].shieldT = 1;
    s.mages[1].shieldSpell = PRESETS[2].spells[2];
    const hp1 = s.mages[1].hp;
    run(s, 1, (st) => { const i = idle(st); i[0] = { ...i[0], cast: [true, false, false, false] }; return i; });
    run(s, 40);
    expect(s.mages[1].hp).toBe(hp1);
    expect(s.mages[0].hp).toBeLessThan(MAGE.hp);
  });
});

describe('rounds', () => {
  it('lava rises after 40 s and ends the round by 60 s', () => {
    const s = fight();
    run(s, Math.round(39 / DT));
    expect(s.lavaY).toBe(ROUND.lavaFrom);
    run(s, Math.round(5 / DT));
    expect(s.lavaY).toBeLessThan(ROUND.lavaFrom);
    run(s, Math.round(17 / DT));
    expect(s.phase === 'outro' || s.round === 2).toBe(true);
  });
  it('bots finish a match with a winner and the same seed gives the same result', () => {
    const a = simulateMatch([PRESETS[0], PRESETS[1]], 7);
    const b = simulateMatch([PRESETS[0], PRESETS[1]], 7);
    expect(a).toEqual(b);
    expect(a.rounds).toBeGreaterThanOrEqual(2);
  });
});
