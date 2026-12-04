// Keyboard and mouse to rules Input. Player 1: WASD + mouse. Player 2 (same computer): arrows + , . / ' with aim
// assist, since one mouse can serve only one player.
import { ARENA } from '../rules/data.ts';
import { GRID } from './grid.ts';
import { mageCenter, type Input, type State } from '../rules/sim.ts';

export class Keys {
  readonly down = new Set<string>();
  mouse = { x: 0, y: 0, left: false, right: false };
  /** Clicks shorter than one tick still cast: a press is latched until the next sample. */
  private latch = { left: false, right: false };
  private pressed = new Set<string>();

  constructor(target: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash', 'Quote'].includes(e.code)) e.preventDefault();
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => { this.down.clear(); this.mouse.left = this.mouse.right = false; });
    target.addEventListener('mousemove', (e) => { this.mouse.x = e.offsetX; this.mouse.y = e.offsetY; });
    target.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouse.left = this.latch.left = true;
      if (e.button === 2) this.mouse.right = this.latch.right = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });
    target.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** True once per key press. */
  take(code: string): boolean {
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    return had;
  }

  clearPressed(): void {
    this.pressed.clear();
  }

  has(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  /** Player 1: A/D run, W or Space jump/hover, Shift dash, mouse aims, LMB/RMB/Q/E (or 1-4) cast. */
  player1(cellW: number, cellH: number): Input {
    const aimX = this.mouse.x / cellW;
    const aimY = (this.mouse.y / cellH / GRID.rows) * ARENA.h;
    const left = this.mouse.left || this.latch.left;
    const right = this.mouse.right || this.latch.right;
    this.latch.left = this.latch.right = false;
    return {
      mx: (this.has('KeyD') ? 1 : 0) - (this.has('KeyA') ? 1 : 0),
      jump: this.has('KeyW', 'Space'),
      dash: this.has('ShiftLeft', 'ShiftRight'),
      aimX,
      aimY,
      cast: [left || this.has('Digit1'), right || this.has('Digit2'), this.has('KeyQ', 'Digit3'), this.has('KeyE', 'Digit4')],
    };
  }

  /** Player 2: arrows run and jump, Enter or Right Ctrl dash, , . / ' cast; aim follows player 1. */
  player2(s: State): Input {
    const me = s.mages[1];
    const foe = s.mages[0];
    const f = mageCenter(foe);
    const c = mageCenter(me);
    const cast: Input['cast'] = [this.has('Comma', 'Numpad1'), this.has('Period', 'Numpad2'), this.has('Slash', 'Numpad3'), this.has('Quote', 'Numpad4')];
    const slot = cast.findIndex(Boolean);
    let aimX = f.x + foe.vx * 0.25;
    let aimY = f.y + foe.vy * 0.1;
    const form = slot >= 0 ? me.build.spells[slot].form : null;
    if (form === 'block') {
      const up = this.has('ArrowDown');
      aimX = up ? c.x : c.x + Math.sign(f.x - c.x) * 9;
      aimY = up ? me.y + 4 : c.y;
    }
    const dashDir = this.has('ArrowUp') ? -1 : this.has('ArrowDown') ? 1 : 0;
    const dashing = this.has('Enter', 'ControlRight', 'Numpad0');
    if (dashing) {
      const mx = (this.has('ArrowRight') ? 1 : 0) - (this.has('ArrowLeft') ? 1 : 0);
      aimX = c.x + (mx || (dashDir ? 0 : me.facing)) * 20;
      aimY = c.y + dashDir * 20;
    }
    return {
      mx: (this.has('ArrowRight') ? 1 : 0) - (this.has('ArrowLeft') ? 1 : 0),
      jump: this.has('ArrowUp'),
      dash: dashing,
      aimX,
      aimY,
      cast,
    };
  }
}
