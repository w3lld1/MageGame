import { describe, expect, it } from 'vitest';
import { rng } from '../src/bot/bot.ts';
import { simulateMatch } from '../src/bot/match.ts';
import { BLOCK, DT, MAGE, ROUND, ROW, ZONE } from '../src/rules/data.ts';
import { randomBuild } from '../src/rules/random-build.ts';
import { NO_INPUT, chargeOf, createGame, step, zoneSpots, type GameEvent, type Input, type State } from '../src/rules/sim.ts';
import { PRESETS, decodeBuild, spellCost, validateBuild, type Build, type Spell } from '../src/rules/spell.ts';

const center = (s: State, i: number): { aimX: number; aimY: number } => ({ aimX: s.mages[i].x, aimY: s.mages[i].y - MAGE.hitH / 2 });
const idle = (s: State): [Input, Input] => [{ ...NO_INPUT, ...center(s, 1) }, { ...NO_INPUT, ...center(s, 0) }];
const run = (s: State, ticks: number, f: (s: State) => [Input, Input] = idle): void => { for (let i = 0; i < ticks; i++) step(s, f(s)); };
const withSpell = (b: Build, spell: Spell): Build => ({ ...b, spells: [spell, ...b.spells.slice(1)] });
const cast0 = (s: State, aim?: { aimX: number; aimY: number }): void =>
  run(s, 1, (st) => { const i = idle(st); i[0] = { ...i[0], ...(aim ?? {}), cast: [true, false, false, false] }; return i; });

function fight(b0: Build = PRESETS[0], b1: Build = PRESETS[2]): State {
  const s = createGame([b0, b1]);
  run(s, Math.ceil(ROUND.introTime / DT) + 1);
  return s;
}
/** Both mages on the centre platform, facing each other. */
function face(s: State, gap = 26): void {
  s.mages[0].x = 120 - gap / 2; s.mages[0].y = 50 * ROW;
  s.mages[1].x = 120 + gap / 2; s.mages[1].y = 50 * ROW;
}

describe('round and match scoring', () => {
  it('a kill gives the round to the survivor and a new round restores both mages', () => {
    const s = fight();
    s.mages[1].hp = 0;
    run(s, 1);
    expect(s.roundWinner).toBe(0);
    expect(s.wins).toEqual([1, 0]);
    run(s, Math.ceil(ROUND.outroTime / DT) + 1);
    expect(s.round).toBe(2);
    expect(s.mages[1].hp).toBe(MAGE.hp);
    expect(s.projectiles.length + s.blocks.length + s.zones.length).toBe(0);
  });
  it('a double knock-out is a draw and changes no score', () => {
    const s = fight();
    s.mages[0].hp = 0;
    s.mages[1].hp = 0;
    run(s, 1);
    expect(s.roundWinner).toBeNull();
    expect(s.wins).toEqual([0, 0]);
  });
  it('two round wins end the match', () => {
    const s = fight();
    for (let r = 0; r < 2; r++) {
      s.mages[1].hp = 0;
      run(s, Math.ceil((ROUND.outroTime + ROUND.introTime) / DT) + 2);
    }
    expect(s.matchWinner).toBe(0);
    expect(s.phase).toBe('over');
  });
  it('drawn rounds cannot go on forever', () => {
    const s = fight();
    for (let r = 0; r < ROUND.maxRounds; r++) {
      s.mages[0].hp = 0;
      s.mages[1].hp = 0;
      run(s, Math.ceil((ROUND.outroTime + ROUND.introTime) / DT) + 2);
    }
    expect(s.phase).toBe('over');
    expect(s.matchWinner).toBeNull();
  });
  it('bot matches always end with a decided result before the tick cap', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const r = simulateMatch([PRESETS[seed % 3], PRESETS[(seed + 1) % 3]], seed);
      expect(r.ticks).toBeLessThan(60 * 60 * 5);
    }
  });
});

describe('mana and cooldowns', () => {
  it('a cast spends mana and starts the cooldown; a second press during it fizzles', () => {
    const s = fight(withSpell(PRESETS[0], { form: 'projectile', element: 'fire', mods: [] }));
    face(s);
    const mana = s.mages[0].mana;
    cast0(s);
    expect(s.mages[0].mana).toBeLessThan(mana - spellCost(s.mages[0].build.spells[0]).mana + 1);
    expect(s.mages[0].cooldowns[0]).toBeGreaterThan(0);
    run(s, 1);
    const count = s.projectiles.length;
    let fizzled = false;
    const ev = step(s, (() => { const i = idle(s); i[0] = { ...i[0], cast: [true, false, false, false] }; return i; })());
    fizzled = ev.some((e) => e.type === 'fizzle');
    expect(fizzled).toBe(true);
    expect(s.projectiles.length).toBeLessThanOrEqual(count);
  });
  it('holding the button does not fire again', () => {
    const s = fight(withSpell(PRESETS[0], { form: 'projectile', element: 'fire', mods: [] }));
    face(s, 200);
    let fired = 0;
    for (let k = 0; k < 120; k++) {
      const i = idle(s);
      i[0] = { ...i[0], cast: [true, false, false, false] };
      fired += step(s, i).filter((e) => e.type === 'cast').length;
    }
    expect(fired).toBe(1);
  });
  it('without enough mana a spell fizzles', () => {
    const s = fight(withSpell(PRESETS[0], { form: 'beam', element: 'fire', mods: [] }));
    s.mages[0].mana = 1;
    const i = idle(s);
    i[0] = { ...i[0], cast: [true, false, false, false] };
    expect(step(s, i).some((e) => e.type === 'fizzle')).toBe(true);
  });
});

describe('zones and lingering', () => {
  it('a zone arms, explodes next to the enemy and leaves a burning area that does not drain stamina each tick', () => {
    const s = fight(withSpell(PRESETS[0], { form: 'zone', element: 'lightning', mods: [] }));
    face(s, 40);
    const e = s.mages[1];
    cast0(s, { aimX: e.x, aimY: e.y - 4 });
    expect(s.zones.length).toBe(1);
    run(s, Math.ceil(ZONE.arm / DT) + 3);
    expect(e.hp).toBeLessThan(MAGE.hp);
    expect(s.lingering.length).toBe(1);
    e.stamina = MAGE.stamina;
    e.grounded = false;
    run(s, 6);
    expect(e.stamina).toBeGreaterThan(MAGE.stamina - 40);
  });
  it('a zone never hurts its owner', () => {
    const s = fight(withSpell(PRESETS[0], { form: 'zone', element: 'fire', mods: [] }));
    face(s, 200);
    const me = s.mages[0];
    cast0(s, { aimX: me.x, aimY: me.y - 4 });
    run(s, Math.ceil(ZONE.fuse / DT) + 5);
    expect(me.hp).toBe(MAGE.hp);
  });
});

describe('blocks', () => {
  it('each mage keeps at most 3 blocks, the oldest goes first', () => {
    const s = fight(withSpell(PRESETS[0], { form: 'block', element: 'ice', mods: [] }));
    face(s, 200);
    const me = s.mages[0];
    for (let k = 0; k < 4; k++) {
      me.cooldowns[0] = 0;
      me.mana = MAGE.mana;
      cast0(s, { aimX: me.x + 20 + k * 6, aimY: me.y - 40 });
      run(s, 1);
    }
    expect(s.blocks.filter((b) => b.owner === 0).length).toBe(MAGE.maxBlocks);
  });
  it('a fire block does not burn its owner but burns the enemy', () => {
    const s = fight();
    face(s, 60);
    const [a, b] = s.mages;
    s.blocks.push({ id: 1, owner: 0, element: 'fire', x: a.x - 6, y: a.y, w: 12, h: 4, hp: 50, maxHp: 50, life: 5, explode: false, drift: false, contactCd: [0, 0] });
    s.blocks.push({ id: 2, owner: 0, element: 'fire', x: b.x - 6, y: b.y, w: 12, h: 4, hp: 50, maxHp: 50, life: 5, explode: false, drift: false, contactCd: [0, 0] });
    let contactHits = 0;
    const tickCount = (n: number): void => {
      for (let k = 0; k < n; k++) {
        contactHits += step(s, idle(s)).filter((e) => e.type === 'hit' && e.mage === 1 && e.damage === BLOCK.contactDamage).length;
      }
    };
    tickCount(3);
    expect(a.burnT).toBe(0);
    expect(a.hp).toBe(MAGE.hp);
    expect(b.burnT).toBeGreaterThan(0);
    expect(contactHits).toBe(1);
    tickCount(Math.floor(BLOCK.contactCooldown / DT) - 5);
    expect(contactHits).toBe(1);
    tickCount(10);
    expect(contactHits).toBe(2);
  });
  it('an ice block does no contact damage', () => {
    const s = fight();
    face(s, 60);
    const b = s.mages[1];
    s.blocks.push({ id: 3, owner: 0, element: 'ice', x: b.x - 6, y: b.y, w: 12, h: 4, hp: 50, maxHp: 50, life: 5, explode: false, drift: false, contactCd: [0, 0] });
    run(s, 30);
    expect(b.hp).toBe(MAGE.hp);
  });
  it('a block that would trap a mage is not placed and costs nothing', () => {
    const s = fight(withSpell(PRESETS[0], { form: 'block', element: 'ice', mods: [] }));
    face(s, 30);
    const [me, foe] = s.mages;
    const mana = me.mana;
    const press = (aimX: number, aimY: number) => {
      const i = idle(s);
      i[0] = { ...i[0], aimX, aimY, cast: [true, false, false, false] };
      return step(s, i);
    };
    const ev = press(foe.x, foe.y - MAGE.hitH / 2);
    expect(ev.some((e) => e.type === 'fizzle')).toBe(true);
    expect(ev.some((e) => e.type === 'cast')).toBe(false);
    expect(s.blocks.length).toBe(0);
    expect(me.cooldowns[0]).toBe(0);
    expect(me.mana).toBeGreaterThanOrEqual(mana);
    // Control: the same cast into empty air places a block and costs mana.
    run(s, 1);
    const ok = press(me.x, me.y - 50);
    expect(ok.some((e) => e.type === 'cast')).toBe(true);
    expect(s.blocks.length).toBe(1);
    expect(me.mana).toBeLessThan(mana);
  });
});

describe('dash and lava', () => {
  it('a dash gives a short invulnerability, lava still hurts', () => {
    const s = fight();
    const m = s.mages[0];
    m.invulnT = 1;
    s.lavaY = m.y - 1;
    run(s, 2);
    expect(m.hp).toBeLessThan(MAGE.hp);
    expect(m.vy).toBeLessThan(0);
    expect(m.burnT).toBeGreaterThan(0);
  });
  it('no damage before the fight starts', () => {
    const s = createGame([PRESETS[0], PRESETS[1]]);
    s.lavaY = 0;
    run(s, 10);
    expect(s.mages[0].hp).toBe(MAGE.hp);
  });
});

describe('build data', () => {
  it('random builds are always valid', () => {
    const r = rng(42);
    for (let k = 0; k < 500; k++) expect(validateBuild(randomBuild(r))).toEqual([]);
  });
  it('rejects bad build codes', () => {
    for (const code of ['0000000!0', '300000000', 'f00000000', '00N000000', '008000000']) expect(decodeBuild(code)).toBeNull();
  });
  it('rejects malformed saved builds instead of throwing', () => {
    expect(validateBuild(null).length).toBeGreaterThan(0);
    expect(validateBuild({ name: 'x' }).length).toBeGreaterThan(0);
    expect(validateBuild({ ...PRESETS[0], spells: [{ form: 'foo', element: 'fire', mods: [] }, ...PRESETS[0].spells.slice(1)] }).length).toBeGreaterThan(0);
    expect(validateBuild({ ...PRESETS[0], spells: [{ form: 'beam', element: 'fire', mods: ['nope'] }, ...PRESETS[0].spells.slice(1)] }).length).toBeGreaterThan(0);
  });
});

describe('online input from the peer', () => {
  it('clamps and rebuilds an untrusted input', async () => {
    const { cleanInput, cleanBuild } = await import('../src/rules/clean.ts');
    const i = cleanInput({ mx: 99, jump: 'yes', aimX: NaN, aimY: 1e9, cast: [true, 1, null] });
    expect(i).toEqual({ mx: 1, jump: false, dash: false, aimX: 0, aimY: 240, cast: [true, false, false, false] });
    expect(cleanInput(null).cast).toEqual([false, false, false, false]);
    expect(cleanBuild({ name: 'x', movement: 'hover', spells: [] })).toBeNull();
    expect(cleanBuild(PRESETS[0])).toEqual(PRESETS[0]);
  });

  it('accepts a real snapshot and drops malformed ones', async () => {
    const { isSnapshot } = await import('../src/client/net.ts');
    const state = createGame([PRESETS[0], PRESETS[1]]);
    expect(isSnapshot({ t: 'snap', state, events: [] })).toBe(true);
    expect(isSnapshot(JSON.parse(JSON.stringify({ t: 'snap', state, events: [] })))).toBe(true);
    expect(isSnapshot({ t: 'snap', state: { ...state, mages: [state.mages[0]] }, events: [] })).toBe(false);
    expect(isSnapshot({ t: 'snap', state: { ...state, blocks: null }, events: [] })).toBe(false);
    expect(isSnapshot({ t: 'snap', state, events: 'x' })).toBe(false);
    // The HUD shows the round: a hostile host must not get markup into the guest's page.
    expect(isSnapshot({ t: 'snap', state: { ...state, round: '<img src=x onerror=alert(1)>' }, events: [] })).toBe(false);
    expect(isSnapshot({ t: 'in', state, events: [] })).toBe(false);
    expect(isSnapshot(null)).toBe(false);
  });
});

describe('why a spell did not fire', () => {
  const press = (s: State, slots: number[]): GameEvent[] => {
    const i = idle(s);
    i[0] = { ...i[0], cast: [0, 1, 2, 3].map((k) => slots.includes(k)) as Input['cast'] };
    return step(s, i);
  };
  const refused = (ev: GameEvent[]): GameEvent[] => ev.filter((e) => e.type === 'fizzle' && e.mage === 0);

  it('a shield pressed while the beam charges is refused as busy, once, and costs nothing', () => {
    const s = fight(); // sniper: beam on slot 0, shield on slot 3
    face(s);
    press(s, [0]);
    const mana = s.mages[0].mana;
    expect(refused(press(s, [0, 3]))).toEqual([{ type: 'fizzle', mage: 0, slot: 3, why: 'busy' }]);
    expect(refused(press(s, [0, 3]))).toEqual([]);
    expect(s.mages[0].cooldowns[3]).toBe(0);
    expect(s.mages[0].shieldT).toBe(0);
    expect(s.mages[0].mana).toBeGreaterThan(mana);
  });
  it('of two spells pressed in one tick the first fires and the second is refused as busy', () => {
    const s = fight();
    face(s);
    const ev = press(s, [2, 3]);
    expect(ev.filter((e) => e.type === 'cast')).toHaveLength(1);
    expect(refused(ev)).toEqual([{ type: 'fizzle', mage: 0, slot: 3, why: 'busy' }]);
  });
  it('tells a cooldown from missing mana', () => {
    const s = fight();
    face(s);
    s.mages[0].cooldowns[2] = 1;
    expect(refused(press(s, [2]))).toEqual([{ type: 'fizzle', mage: 0, slot: 2, why: 'cooldown' }]);
    s.mages[0].mana = 0;
    expect(refused(press(s, [3]))).toEqual([{ type: 'fizzle', mage: 0, slot: 3, why: 'mana' }]);
  });
  it('a block on top of the enemy is refused because of the place', () => {
    const s = fight();
    face(s);
    expect(refused(press(s, [1]))).toEqual([{ type: 'fizzle', mage: 0, slot: 1, why: 'place' }]);
  });
});

describe('what a shot ended on', () => {
  type Shot = Extract<GameEvent, { type: 'beam' | 'projectileEnd' }>;
  /** Fires slot 0 at `aim` and gives the ends of the shots of mage 0. */
  const shoot = (spell: Spell, prepare: (s: State) => void, aim?: { aimX: number; aimY: number }): string[] => {
    const s = fight(withSpell(PRESETS[0], spell));
    face(s);
    prepare(s);
    const ends: string[] = [];
    for (let t = 0; t < 200; t++) {
      const i = idle(s);
      i[0] = { ...i[0], ...(aim ?? {}), cast: [t === 0, false, false, false] };
      ends.push(...step(s, i).filter((e): e is Shot => (e.type === 'beam' || e.type === 'projectileEnd') && e.owner === 0).map((e) => e.on));
    }
    return ends;
  };
  const wall = (s: State): void => { s.blocks.push({ id: 99, owner: 1, element: 'ice', x: 118, y: 30 * ROW, w: 4, h: 20 * ROW, hp: 500, maxHp: 500, life: 8, explode: false, drift: false, contactCd: [0, 0] }); };
  const down = { aimX: 107, aimY: 119 };
  const outside = { aimX: -500, aimY: 50 * ROW - MAGE.hitH / 2 };

  for (const form of ['beam', 'projectile'] as const) {
    const spell: Spell = { form, element: 'fire', mods: [] };
    it(`${form}: the enemy, a dash, a block, stone, the edge of the arena`, () => {
      expect(shoot(spell, () => {})).toEqual(['mage']);
      expect(shoot(spell, (s) => { s.mages[1].invulnT = 5; })).toEqual(['dodge']);
      expect(shoot(spell, wall)).toEqual(['block']);
      expect(shoot(spell, () => {}, down)).toEqual(['wall']);
      expect(shoot(spell, () => {}, outside)).toEqual(['air']);
    });
  }
  it('a beam that bounces off stone says so, and only its last part ends on something', () => {
    expect(shoot({ form: 'beam', element: 'fire', mods: ['bounce'] }, () => {}, down)).toEqual(['bounce', 'wall']);
  });
});

describe('zone preview', () => {
  it('a charged zone lands exactly where and as large as zoneSpots says', () => {
    const spell: Spell = { form: 'zone', element: 'fire', mods: ['charge', 'split'] };
    const s = fight(withSpell(PRESETS[0], spell));
    face(s);
    let shown: ReturnType<typeof zoneSpots> = [];
    for (let t = 0; t < 40 && !s.zones.length; t++) {
      const i = idle(s);
      i[0] = { ...i[0], aimX: 125, aimY: 20, cast: [t < 30, false, false, false] };
      step(s, i);
      const c = s.mages[0].casting;
      if (c) shown = zoneSpots(s.mages[0], spell, c.aimX, c.aimY, chargeOf(c, spell));
    }
    expect(s.zones).toHaveLength(2);
    s.zones.forEach((z, k) => {
      expect(z.x).toBeCloseTo(shown[k].x, 6);
      expect(z.y).toBeCloseTo(shown[k].y, 6);
      expect(Math.abs(z.radius - shown[k].radius)).toBeLessThan(0.1);
      expect(z.radius).toBeGreaterThan(ZONE.radius);
    });
  });
});
