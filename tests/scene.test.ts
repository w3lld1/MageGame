import { describe, expect, it } from 'vitest';
import { PRESETS } from '../src/rules/spell.ts';
import { createGame } from '../src/rules/sim.ts';
import { Fx } from '../src/client/fx.ts';
import { HUD_COLS, PALETTES, Scene } from '../src/client/scene.ts';

const draw = (scene: Scene, w: number, h: number) =>
  scene.draw(createGame([PRESETS[0], PRESETS[1]], 0), 1 / 60, { w, h }, ['A', 'B'], [PALETTES[0], PALETTES[1]]);

describe('Scene.draw', () => {
  it('sizes the hud layer from the screen and rebuilds it on resize', () => {
    const scene = new Scene(new Fx());
    const big = draw(scene, 1920, 1080).hud.rows;
    const small = draw(scene, 1920, 540).hud.rows;
    expect(big).toBe(Math.floor(1080 / ((1920 / HUD_COLS) * 1.72)));
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(big);
  });

  it('draws a zero-size screen without throwing', () => {
    const f = draw(new Scene(new Fx()), 0, 0);
    expect(f.hud.rows).toBe(0);
    expect(f.hud.cols).toBe(HUD_COLS);
  });

  it('puts the Russian HUD in the hud layer and keeps the world layer ASCII', () => {
    const f = draw(new Scene(new Fx()), 1920, 1080);
    expect(f.world.ch.every((ch) => /^[\x20-\x7e]$/.test(ch))).toBe(true);
    expect(f.hud.ch.join('')).toContain('ЖИЗНЬ');
  });

  it('moves a Russian float text of the effects to the hud layer', () => {
    const fx = new Fx();
    const s = createGame([PRESETS[0], PRESETS[1]], 0);
    fx.texts.push({ x: 120, y: 60, text: 'ОТРАЖЕНО', color: '#fff', t: 1 });
    const f = new Scene(fx).draw(s, 1 / 60, { w: 1920, h: 1080 }, ['A', 'B'], [PALETTES[0], PALETTES[1]]);
    expect(f.world.ch.join('')).not.toContain('О');
    expect(f.hud.ch.join('')).toContain('ОТРАЖЕНО');
  });

  it('clears the hud layer between frames', () => {
    const scene = new Scene(new Fx());
    draw(scene, 1920, 1080);
    const f = scene.draw(createGame([PRESETS[0], PRESETS[1]], 0), 1 / 60, { w: 1920, h: 1080 }, ['A', 'B'], [PALETTES[0], PALETTES[1]], [true, true], true);
    expect(f.hud.ch.join('')).toContain('ПАУЗА');
    expect(draw(scene, 1920, 1080).hud.ch.join('')).not.toContain('ПАУЗА');
  });
});
