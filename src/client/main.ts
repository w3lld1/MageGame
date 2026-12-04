// Entry point: the menu, the build screen and the battle loop (fixed 60 Hz rules step, render every frame).
import { createBot, type Bot } from '../bot/bot.ts';
import { DT, GRID } from '../rules/data.ts';
import { createGame, step, type Input, type State } from '../rules/sim.ts';
import { PRESETS, type Build } from '../rules/spell.ts';
import { Sound } from './audio.ts';
import { allBuilds, esc, openBuilder } from './builder.ts';
import { Fx } from './fx.ts';
import { Grid } from './grid.ts';
import { Keys } from './input.ts';
import { PALETTES, Scene } from './scene.ts';
import { TITLE } from './sprites.ts';

type Mode = 'bot' | 'hotseat' | 'demo';

const canvas = document.getElementById('screen') as HTMLCanvasElement;
const overlay = document.getElementById('overlay') as HTMLElement;
const grid = new Grid(canvas, GRID.cols, GRID.rows);
const keys = new Keys(canvas);
const sound = new Sound();
let cell = { cellW: 8, cellH: 14 };
const fit = (): void => { cell = grid.fit(window.innerWidth, window.innerHeight); };
window.addEventListener('resize', fit);
fit();

const DIFFICULTY = [
  { name: 'Ученик', skill: 0.3 },
  { name: 'Маг', skill: 0.6 },
  { name: 'Архимаг', skill: 0.95 },
];

interface Battle {
  mode: Mode;
  state: State;
  builds: [Build, Build];
  bots: (Bot | null)[];
  labels: [string, string];
  fx: Fx;
  scene: Scene;
  paused: boolean;
}

let battle: Battle | null = null;
let seedCounter = Date.now() % 100000;
const prefs = { p1: 0, p2: 1, difficulty: 1 };
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem('glyph.prefs') ?? '{}'));
} catch {
  // keep the defaults
}
const savePrefs = (): void => localStorage.setItem('glyph.prefs', JSON.stringify(prefs));

function startBattle(mode: Mode, builds: [Build, Build]): void {
  const fx = new Fx();
  const skill = DIFFICULTY[prefs.difficulty]?.skill ?? 0.6;
  battle = {
    mode,
    state: createGame(builds),
    builds,
    bots: mode === 'demo' ? [createBot(0, { skill: 0.7, seed: seedCounter++ }), createBot(1, { skill: 0.7, seed: seedCounter++ })]
      : mode === 'bot' ? [null, createBot(1, { skill, seed: seedCounter++ })] : [null, null],
    labels: mode === 'bot' ? ['Ты', `Бот (${DIFFICULTY[prefs.difficulty].name})`] : mode === 'hotseat' ? ['Игрок 1', 'Игрок 2'] : ['Бот', 'Бот'],
    fx,
    scene: new Scene(grid, fx),
    paused: false,
  };
  keys.clearPressed();
  if (mode !== 'demo') { overlay.innerHTML = ''; overlay.classList.add('hidden'); canvas.classList.remove('dim'); }
}

function pickBuild(i: number): Build {
  const list = allBuilds();
  return list[i] ?? PRESETS[0];
}

function showMenu(): void {
  overlay.classList.remove('hidden');
  canvas.classList.add('dim');
  const builds = allBuilds();
  const opts = (sel: number): string => builds.map((b, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  overlay.innerHTML = `
    <div class="panel menu">
      <pre class="title">${TITLE.map(esc).join('\n')}</pre>
      <div class="subtitle">Глиф: дуэль магов</div>
      <div class="row"><label>Твой билд: <select id="p1">${opts(prefs.p1)}</select></label>
        <label>Соперник: <select id="p2">${opts(prefs.p2)}</select></label></div>
      <div class="row"><label>Бот: <select id="diff">${DIFFICULTY.map((d, i) => `<option value="${i}" ${i === prefs.difficulty ? 'selected' : ''}>${d.name}</option>`).join('')}</select></label></div>
      <div class="buttons">
        <button id="vsbot" class="big">Бой с ботом</button>
        <button id="hotseat" class="big">Двое за одним компьютером</button>
        <button id="builder" class="big">Конструктор билдов</button>
        <button id="help">Управление</button>
      </div>
      <p class="hint">Онлайн по ссылке появится в следующей версии. Лучше всего играть на большом экране.</p>
    </div>`;
  const sel = (id: string): HTMLSelectElement => overlay.querySelector(`#${id}`) as HTMLSelectElement;
  sel('p1').addEventListener('change', (e) => { prefs.p1 = +(e.target as HTMLSelectElement).value; savePrefs(); });
  sel('p2').addEventListener('change', (e) => { prefs.p2 = +(e.target as HTMLSelectElement).value; savePrefs(); });
  sel('diff').addEventListener('change', (e) => { prefs.difficulty = +(e.target as HTMLSelectElement).value; savePrefs(); });
  const go = (mode: Mode): void => { sound.unlock(); startBattle(mode, [pickBuild(prefs.p1), pickBuild(prefs.p2)]); };
  overlay.querySelector('#vsbot')?.addEventListener('click', () => go('bot'));
  overlay.querySelector('#hotseat')?.addEventListener('click', () => go('hotseat'));
  overlay.querySelector('#builder')?.addEventListener('click', () => openBuilder(overlay, showMenu, pickBuild(prefs.p1)));
  overlay.querySelector('#help')?.addEventListener('click', showHelp);
  if (!battle || battle.mode !== 'demo') startDemo();
}

function startDemo(): void {
  const list = PRESETS;
  const a = list[seedCounter % list.length];
  const b = list[(seedCounter + 1) % list.length];
  startBattle('demo', [a, b]);
}

function showHelp(): void {
  overlay.innerHTML = `
    <div class="panel help">
      <h2>Управление</h2>
      <table>
        <tr><th></th><th>Игрок 1</th><th>Игрок 2 (тот же компьютер)</th></tr>
        <tr><td>Бег</td><td>A / D</td><td>← / →</td></tr>
        <tr><td>Прыжок, держать — парение</td><td>W или Пробел</td><td>↑</td></tr>
        <tr><td>Рывок (по прицелу)</td><td>Shift</td><td>Enter / правый Ctrl (+ стрелка)</td></tr>
        <tr><td>Прицел</td><td>мышь</td><td>сам наводится на соперника</td></tr>
        <tr><td>Заклинания 1–4</td><td>ЛКМ, ПКМ, Q, E (или 1–4)</td><td>, . / '</td></tr>
        <tr><td>Пауза / меню</td><td colspan="2">P / Esc; после матча R — реванш</td></tr>
      </table>
      <p>Прыжок от стены: прыжок, когда маг касается стены в воздухе (и стены изо льда тоже).
      Парение тратит силы, они восстанавливаются на опоре. Рывок даёт короткую неуязвимость.</p>
      <p>Блок ставится в точку прицела: прицел сбоку — стена, сверху или снизу — платформа. Огонь плавит лёд.
      Луч заряжается 0,4 с, его видно заранее; прячься за блок. Щит отражает снаряды.</p>
      <p>С 40-й секунды поднимается лава, раунд длится не дольше 60 секунд. Матч до двух побед.</p>
      <button id="back">Назад</button>
    </div>`;
  overlay.querySelector('#back')?.addEventListener('click', showMenu);
}

function inputs(b: Battle): [Input, Input] {
  const s = b.state;
  const p1 = b.bots[0] ? b.bots[0].think(s) : keys.player1(cell.cellW, cell.cellH);
  const p2 = b.bots[1] ? b.bots[1].think(s) : keys.player2(s);
  return [p1, p2];
}

let last = performance.now();
let acc = 0;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const b = battle;
  if (b) {
    if (b.mode !== 'demo') {
      if (keys.take('Escape')) { showMenu(); requestAnimationFrame(frame); return; }
      if (keys.take('KeyP')) b.paused = !b.paused;
      if (b.state.phase === 'over' && keys.take('KeyR')) startBattle(b.mode, b.builds);
    } else if (b.state.phase === 'over' && b.state.phaseT > 3) startDemo();
    if (!b.paused) {
      acc += dt;
      while (acc >= DT) {
        acc -= DT;
        const ev = step(b.state, inputs(b));
        b.fx.consume(ev, b.state);
        if (b.mode !== 'demo') sound.play(ev);
      }
      b.fx.emit(b.state, dt);
      b.fx.update(dt);
    }
    const pals: [typeof PALETTES[0], typeof PALETTES[1]] = [PALETTES[0], PALETTES[1]];
    battle?.scene.draw(b.state, b.paused ? 0 : dt, b.labels, pals, [b.mode !== 'demo', false], b.paused);
  }
  requestAnimationFrame(frame);
}

showMenu();
requestAnimationFrame(frame);
