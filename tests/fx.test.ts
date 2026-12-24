import { describe, expect, it } from 'vitest';
import { Fx, mineOf } from '../src/client/fx.ts';
import { PRESETS } from '../src/rules/spell.ts';
import { audible } from '../src/client/audio.ts';
import { createGame, type GameEvent, type ShotEnd } from '../src/rules/sim.ts';

const s = createGame([PRESETS[0], PRESETS[1]], 0);
const hit = (damage: number) => ({ type: 'hit' as const, mage: 1, damage, element: 'fire' as const, x: 120, y: 60 });

describe('Fx hit', () => {
  it('a 20 damage hit makes more particles than a 2 damage hit', () => {
    const big = new Fx();
    const small = new Fx();
    big.consume([hit(20)], s);
    small.consume([hit(2)], s);
    expect(big.particles.length).toBeGreaterThan(small.particles.length);
    expect(big.particles.length).toBeGreaterThanOrEqual(55);
  });

  it('a huge hit stays within the particle budget of one hit', () => {
    const fx = new Fx();
    fx.consume([hit(500)], s);
    expect(fx.particles.length).toBeLessThanOrEqual(60 + 2);
  });

  it('a hit sends out one shock ring that is gone after its time', () => {
    const fx = new Fx();
    fx.consume([hit(20)], s);
    expect(fx.waves).toHaveLength(1);
    expect(fx.waves[0]).toMatchObject({ x: 120, y: 60, element: 'fire', radius: 12 });
    for (let i = 0; i < 60; i++) fx.update(1 / 60);
    expect(fx.waves).toHaveLength(0);
  });

  it('sparks fly in depth too, and a broken block leaves solid shards', () => {
    const fx = new Fx();
    fx.consume([hit(20)], s);
    for (let i = 0; i < 6; i++) fx.update(1 / 60);
    expect(fx.particles.some((p) => p.z > 1)).toBe(true);
    expect(fx.particles.some((p) => p.z < -1)).toBe(true);
    const block = { id: 1, owner: 0, element: 'ice' as const, hp: 0, maxHp: 1, life: 1, explode: false, drift: false, contactCd: [0, 0] as [number, number], x: 10, y: 10, w: 4, h: 24 };
    fx.consume([{ type: 'blockBreak', block }], s);
    expect(fx.particles.filter((p) => p.shard).length).toBeGreaterThan(10);
  });

  it('a hit below 1 damage shows nothing', () => {
    const fx = new Fx();
    fx.consume([hit(0.5)], s);
    expect(fx.particles).toHaveLength(0);
    expect(fx.waves).toHaveLength(0);
  });
});

describe('Fx notes', () => {
  const end = (owner: number, on: ShotEnd): GameEvent => ({ type: 'projectileEnd', x: 50, y: 50, element: 'ice', owner, on });
  const texts = (events: GameEvent[], mine = [true, false]): string[] => {
    const fx = new Fx(mine);
    fx.consume(events, s);
    return fx.texts.map((t) => t.text);
  };

  it('says where the own shot went, and nothing about the shots of the other player', () => {
    expect(texts([end(0, 'block')])).toEqual(['в блок']);
    expect(texts([end(0, 'wall')])).toEqual(['в камень']);
    expect(texts([end(0, 'dodge')])).toEqual(['уворот']);
    expect(texts([end(0, 'air')])).toEqual(['мимо']);
    expect(texts([end(0, 'mage')])).toEqual([]);
    expect(texts([end(1, 'block')])).toEqual([]);
    expect(texts([end(0, 'block')], [false, false])).toEqual([]);
  });

  it('two halves of a split shot give one note; a blast that hurt gives only the damage', () => {
    expect(texts([end(0, 'wall'), end(0, 'wall')])).toEqual(['в камень']);
    expect(texts([end(0, 'wall'), hit(8)])).toEqual(['-8']);
  });

  it('a refused spell names the latest reason, marks its slot for a moment and stays quiet for the other player', () => {
    const fx = new Fx([true, false]);
    fx.consume([{ type: 'fizzle', mage: 0, slot: 3, why: 'busy' }], s);
    fx.consume([{ type: 'fizzle', mage: 0, slot: 3, why: 'mana' }, { type: 'fizzle', mage: 1, slot: 0, why: 'cooldown' }], s);
    expect(fx.texts.map((t) => t.text)).toEqual(['мало маны']);
    expect(fx.denied).toMatchObject([{ mage: 0, slot: 3 }]);
    for (let i = 0; i < 30; i++) fx.update(1 / 60);
    expect(fx.denied).toEqual([]);
  });

  it('a beam that bounced is explained only where it ended', () => {
    const beam = (on: ShotEnd): GameEvent => ({ type: 'beam', x1: 0, y1: 0, x2: 50, y2: 50, element: 'ice', owner: 0, on });
    expect(texts([beam('bounce'), beam('wall')])).toEqual(['в камень']);
  });

  it('two players at one computer do not erase each other\'s notes', () => {
    expect(texts([{ type: 'fizzle', mage: 0, slot: 0, why: 'mana' }, { type: 'fizzle', mage: 1, slot: 0, why: 'busy' }, end(0, 'wall'), end(1, 'wall')], [true, true]))
      .toEqual(['мало маны', 'идёт другое заклинание', 'в камень', 'в камень']);
  });

  it('knows whose spells to explain, and lets only those sound refused', () => {
    expect(mineOf('bot')).toEqual([true, false]);
    expect(mineOf('hotseat')).toEqual([true, true]);
    expect(mineOf('demo')).toEqual([false, false]);
    expect(mineOf('online', 'host')).toEqual([true, false]);
    expect(mineOf('online', 'guest')).toEqual([false, true]);
    const no = (mage: number): GameEvent => ({ type: 'fizzle', mage, slot: 0, why: 'mana' });
    expect(audible([no(0), no(1), hit(5)], [false, true])).toEqual([no(1), hit(5)]);
  });

  it('lava and burning are counted apart, a bad number is skipped and a new round starts from zero', () => {
    const fx = new Fx();
    const tick = (damage: number, element: 'fire' | 'lava'): void => fx.consume([{ ...hit(damage), element }], s);
    tick(Number.NaN, 'fire');
    for (let i = 0; i < 11; i++) { tick(0.92, 'lava'); tick(0.1, 'fire'); }
    expect(fx.texts.map((t) => t.text)).toEqual(['-10']);
    for (let i = 0; i < 18; i++) tick(0.1, 'fire');
    fx.consume([{ type: 'round', winner: 0 }], s);
    for (let i = 0; i < 18; i++) tick(0.1, 'fire');
    expect(fx.texts).toHaveLength(1);
  });

  it('ignores a reason that a broken snapshot made up', () => {
    const odd = [{ type: 'fizzle', mage: 0, slot: 0, why: 'constructor' }, { type: 'fizzle', mage: 7, slot: 0, why: 'mana' }, end(0, 'toString' as ShotEnd)] as unknown as GameEvent[];
    expect(texts(odd)).toEqual([]);
  });

  it('adds burning up to small numbers that together are the health lost', () => {
    const fx = new Fx();
    let shown = 0;
    for (let i = 0; i < 120; i++) {
      const before = fx.texts.length;
      fx.consume([hit(5 / 60)], s);
      if (fx.texts.length > before) { expect(fx.texts.at(-1)?.small).toBe(true); shown -= Number(fx.texts.at(-1)?.text); }
    }
    expect(shown).toBeGreaterThanOrEqual(7);
    expect(shown).toBeLessThanOrEqual(10);
  });
});
