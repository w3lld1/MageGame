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
});
