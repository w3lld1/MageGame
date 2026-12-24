import { describe, expect, it } from 'vitest';
import { bannerOf, slotOf, statusesOf } from '../src/client/hud.ts';
import { createGame } from '../src/rules/sim.ts';
import { PRESETS, spellCost } from '../src/rules/spell.ts';

const game = () => createGame([PRESETS[0], PRESETS[1]], 1);
const labels: [string, string] = ['Ты', 'Бот'];

describe('hud', () => {
  it('shows a spell slot as ready, cooling down or too expensive', () => {
    const m = game().mages[0];
    const cost = spellCost(m.build.spells[0]);
    expect(slotOf(m, 0)).toEqual({ ready: true, cooling: 0, text: '' });
    m.cooldowns[0] = cost.cooldown / 2;
    const half = slotOf(m, 0);
    expect(half.ready).toBe(false);
    expect(half.cooling).toBeCloseTo(0.5, 9);
    expect(half.text).toBe((cost.cooldown / 2).toFixed(1));
    m.cooldowns[0] = 0;
    m.mana = cost.mana - 1;
    expect(slotOf(m, 0)).toEqual({ ready: false, cooling: 0, text: '' });
  });

  it('names the effects on a living mage with the seconds left', () => {
    const m = game().mages[0];
    expect(statusesOf(m)).toEqual([]);
    m.burnT = 1.44;
    m.shockT = 0.5;
    expect(statusesOf(m)).toEqual([{ element: 'fire', text: 'Горит 1.4' }, { element: 'lightning', text: 'Без парения 0.5' }]);
    m.hp = 0;
    expect(statusesOf(m)).toEqual([]);
  });

  it('announces the round, the winner of a round and of the match, a draw and a pause', () => {
    const s = game();
    s.phase = 'intro';
    expect(bannerOf(s, labels, false)).toMatchObject({ title: 'Раунд 1', sub: 'Башни' });
    s.phase = 'fight';
    expect(bannerOf(s, labels, false)).toBeNull();
    expect(bannerOf(s, labels, true)?.title).toBe('Пауза');
    s.phase = 'outro';
    s.roundWinner = 1;
    expect(bannerOf(s, labels, false)?.title).toBe('Раунд: Бот');
    s.roundWinner = null;
    expect(bannerOf(s, labels, false)?.title).toBe('Ничья');
    s.phase = 'over';
    s.matchWinner = 0;
    expect(bannerOf(s, labels, false)).toMatchObject({ title: 'Победа: Ты' });
    s.matchWinner = null;
    s.matchOver = true;
    expect(bannerOf(s, labels, false)?.title).toBe('Матч: ничья');
  });
});
