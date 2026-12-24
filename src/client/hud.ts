// The battle HUD: health, mana, stamina, dashes, spell slots, the clock, banners, damage numbers and the crosshair.
// Plain HTML over the 3D picture; `slotOf` and `bannerOf` hold its logic and need no DOM.
import { arenaOf } from '../rules/arena.ts';
import { ELEMENTS, MAGE, ROUND, type Element, type Form } from '../rules/data.ts';
import type { Mage, State } from '../rules/sim.ts';
import { NAMES, spellCost } from '../rules/spell.ts';
import { esc } from './builder.ts';
import { toScreen, type View } from './camera.ts';
import type { Fx } from './fx.ts';
import { ELEMENT_COLOR, PALETTES } from './look.ts';

/** Icons of the spell forms, 24 x 24. */
const ICON: Record<Form, string> = {
  projectile: '<circle cx="15" cy="9" r="5"/><path d="M11 13 3 21M9.5 9 4 14.5M15 14.5 9.5 20"/>',
  beam: '<path d="M3 21 21 3M3 14 14 3M10 21 21 10"/>',
  zone: '<circle cx="12" cy="12" r="9"/><path d="M12 4 19 16H5Z"/>',
  block: '<path d="M4 4h16v16H4ZM4 12h16M12 4v8M8 12v8M16 12v8"/>',
  shield: '<path d="M12 3 20 6v6c0 5-3.5 8-8 9.5C7.5 20 4 17 4 12V6Z"/>',
};

export interface Slot {
  ready: boolean;
  /** Share of the cooldown still to wait, 0..1. */
  cooling: number;
  text: string;
}

/** What a spell slot of the HUD shows. */
export function slotOf(m: Mage, k: number): Slot {
  const cost = spellCost(m.build.spells[k]);
  const cd = Math.max(0, m.cooldowns[k]);
  return { ready: cd <= 0 && m.mana >= cost.mana, cooling: Math.min(1, cd / cost.cooldown), text: cd > 0 ? cd.toFixed(1) : '' };
}

/** The effects on a mage and the seconds left: why it loses health, runs slowly or cannot hover. */
export function statusesOf(m: Mage): { element: Element; text: string }[] {
  const all: [Element, string, number][] = [['fire', 'Горит', m.burnT], ['ice', 'Замедлен', m.slowT], ['lightning', 'Без парения', m.shockT]];
  return m.hp > 0 ? all.filter(([, , t]) => t > 0).map(([element, name, t]) => ({ element, text: `${name} ${Number(t).toFixed(1)}` })) : [];
}

/** The big words in the middle of the screen, or null during a fight. */
export function bannerOf(s: State, labels: readonly [string, string], paused: boolean): { title: string; sub: string } | null {
  if (paused) return { title: 'Пауза', sub: 'P — продолжить, Esc — меню' };
  if (s.phase === 'intro') return { title: `Раунд ${s.round}`, sub: s.phaseT > ROUND.introTime * 0.6 ? 'Бой!' : arenaOf(s).name };
  if (s.phase === 'fight') return null;
  const sub = s.phase === 'over' ? 'R — реванш, B — сменить билд, Esc — меню' : '';
  if (s.matchWinner !== null) return { title: `Победа: ${labels[s.matchWinner]}`, sub };
  if (s.matchOver) return { title: 'Матч: ничья', sub };
  return { title: s.roundWinner === null ? 'Ничья' : `Раунд: ${labels[s.roundWinner]}`, sub };
}

const KEYS = ['ЛКМ', 'ПКМ', 'Q', 'E'];
const KEYS_P2 = [',', '.', '/', "'"];

const side = (i: number): string => `
  <div class="mage-hud p${i + 1}" style="--ui:${PALETTES[i].ui}">
    <div class="who"><b></b><span></span><div class="statuses">${ELEMENTS.map((e) => `<i class="el-${e}"></i>`).join('')}</div></div>
    <div class="bar hp"><i class="lost"></i><i class="now"></i><em></em></div>
    <div class="bar mana"><i class="now"></i></div>
    <div class="bar stamina"><i class="now"></i></div>
    <div class="slots">${[0, 1, 2, 3].map(() => '<div class="slot-box"><svg viewBox="0 0 24 24"></svg><u></u><em></em><kbd></kbd></div>').join('')}<div class="dashes"></div></div>
  </div>`;

export class Hud {
  private root: HTMLElement;
  /** Last written value per element and property: the DOM is touched only on a change. */
  private memo = new Map<HTMLElement | SVGElement, Map<string, string>>();
  private sides: HTMLElement[];
  private floats: HTMLElement[] = [];

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = `${side(0)}<div class="clock"><div class="score"><span class="w1"></span><b class="round"></b><span class="w2"></span></div><div class="time"></div><div class="warn">Лава поднимается!</div></div>${side(1)}
      <div class="banner"><h1></h1><p></p></div><div class="floats"></div><div class="aim"></div><div class="aim"></div>`;
    this.sides = [...root.querySelectorAll<HTMLElement>('.mage-hud')];
  }

  private set(el: HTMLElement | SVGElement, prop: 'text' | 'html' | 'class' | `--${string}` | 'transform' | 'opacity' | 'color', value: string): void {
    let seen = this.memo.get(el);
    if (!seen) this.memo.set(el, seen = new Map());
    if (seen.get(prop) === value) return;
    seen.set(prop, value);
    if (prop === 'text') el.textContent = value;
    else if (prop === 'html') el.innerHTML = value;
    else if (prop === 'class') el.setAttribute('class', value);
    else (el as HTMLElement).style.setProperty(prop, value);
  }

  private q(el: HTMLElement, sel: string): HTMLElement {
    const found = el.querySelector<HTMLElement>(sel);
    if (!found) throw new Error(`HUD: no ${sel}`);
    return found;
  }

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }

  /** How far down the screen the HUD reaches, CSS px; 0 while it is hidden. */
  bottom(): number {
    return Math.max(...this.sides.map((el) => el.offsetTop + el.offsetHeight));
  }

  /** Shows a state. `showAim` tells whose crosshair to draw; `p2Keyboard` gives player 2 its own key names. */
  update(s: State, labels: [string, string], view: View, fx: Fx, showAim: readonly boolean[], p2Keyboard: boolean, paused: boolean): void {
    s.mages.forEach((m, i) => this.mage(m, this.sides[i], labels[i], i === 1 && p2Keyboard ? KEYS_P2 : KEYS, fx.denied.filter((d) => d.mage === i).map((d) => d.slot)));
    const left = Math.max(0, Math.ceil(ROUND.length - s.time));
    this.set(this.q(this.root, '.time'), 'text', String(left));
    const pips = (n: number): string => Array.from({ length: ROUND.winsToMatch }, (_, k) => `<i class="${k < n ? 'on' : ''}"></i>`).join('');
    this.set(this.q(this.root, '.w1'), 'html', pips(s.wins[0]));
    this.set(this.q(this.root, '.w2'), 'html', pips(s.wins[1]));
    // As text, never as HTML: online the state comes from the other player's browser.
    this.set(this.q(this.root, '.round'), 'text', `Раунд ${s.round}`);
    const soon = s.phase === 'fight' && s.time > ROUND.lavaStart - 3;
    this.set(this.q(this.root, '.clock'), 'class', `clock${soon ? ' hot' : ''}${soon && s.time < ROUND.lavaStart + 2 ? ' warned' : ''}`);

    const b = bannerOf(s, labels, paused);
    const banner = this.q(this.root, '.banner');
    this.set(banner, 'class', `banner${b ? ' on' : ''}`);
    if (b) {
      this.set(this.q(banner, 'h1'), 'text', b.title);
      this.set(this.q(banner, 'p'), 'text', b.sub);
    }

    const box = this.q(this.root, '.floats');
    while (this.floats.length < fx.texts.length) this.floats.push(box.appendChild(document.createElement('span')));
    this.floats.forEach((el, k) => {
      const t = fx.texts[k];
      this.set(el, 'opacity', t ? Math.min(1, t.t * 3).toFixed(2) : '0');
      if (!t) return;
      const p = toScreen(view, t.x, t.y);
      // A shot may end beyond the edge of the picture: its note stays at the edge.
      p.x = Math.max(70, Math.min(view.w * view.scale - 70, p.x));
      p.y = Math.max(20, Math.min(view.h * view.scale - 20, p.y));
      this.set(el, 'class', t.small ? 'small' : '');
      this.set(el, 'text', t.text);
      this.set(el, 'color', t.color);
      this.set(el, 'transform', `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`);
    });

    this.root.querySelectorAll<HTMLElement>('.aim').forEach((el, i) => {
      const m = s.mages[i];
      const on = showAim[i] && m.hp > 0 && s.phase === 'fight';
      this.set(el, 'opacity', on ? '1' : '0');
      if (!on) return;
      const p = toScreen(view, m.aimX, m.aimY);
      this.set(el, 'color', PALETTES[i].ui);
      this.set(el, 'transform', `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`);
    });
  }

  private mage(m: Mage, el: HTMLElement, label: string, keys: string[], denied: number[]): void {
    this.set(this.q(el, '.who b'), 'text', label);
    this.set(this.q(el, '.who span'), 'text', m.build.name);
    const now = statusesOf(m);
    ELEMENTS.forEach((e) => this.set(this.q(el, `.statuses .el-${e}`), 'text', now.find((x) => x.element === e)?.text ?? ''));
    const share = (v: number, max: number): string => Math.max(0, Math.min(1, v / max || 0)).toFixed(3);
    this.set(el, '--hp', share(m.hp, MAGE.hp));
    this.set(el, '--mana', share(m.mana, MAGE.mana));
    this.set(el, '--stamina', share(m.stamina, MAGE.stamina));
    this.set(this.q(el, '.hp em'), 'text', String(Math.max(0, Math.ceil(m.hp))));
    this.set(this.q(el, '.hp'), 'class', `bar hp${m.hp <= 30 ? ' low' : ''}${m.hp > 0 && m.burnT > 0 ? ' burning' : ''}`);
    const max = m.build.movement === 'dash3' ? 3 : MAGE.dashCharges;
    this.set(this.q(el, '.dashes'), 'html', `${Array.from({ length: max }, (_, k) => `<i class="${k < m.dashCharges ? 'on' : ''}"></i>`).join('')}<small>рывок</small>`);
    el.querySelectorAll<HTMLElement>('.slot-box').forEach((box, k) => {
      const sp = m.build.spells[k];
      const slot = slotOf(m, k);
      this.set(box, 'class', `slot-box${slot.ready ? ' ready' : ''}${m.casting?.slot === k ? ' casting' : ''}${denied.includes(k) ? ' denied' : ''}`);
      this.set(box, '--el', ELEMENT_COLOR[sp.element][2]);
      this.set(box, '--cd', slot.cooling.toFixed(3));
      this.set(this.q(box, 'svg'), 'html', ICON[sp.form]);
      this.set(this.q(box, 'em'), 'text', slot.text);
      this.set(this.q(box, 'kbd'), 'html', `${esc(keys[k])}<small>${NAMES.form[sp.form]}</small>`);
    });
  }
}
