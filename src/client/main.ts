// Entry point: the menu, the build screen and the battle loop (fixed 60 Hz rules step, render every frame).
import '@fontsource/philosopher/cyrillic-400.css';
import '@fontsource/philosopher/cyrillic-700.css';
import '@fontsource/philosopher/latin-400.css';
import '@fontsource/philosopher/latin-700.css';
import { createBot, type Bot } from '../bot/bot.ts';
import { DT } from '../rules/data.ts';
import { NO_INPUT, createGame, step, type GameEvent, type Input, type Mage, type State } from '../rules/sim.ts';
import { PRESETS, decodeBuild, type Build } from '../rules/spell.ts';
import { Sound, hitStopFor } from './audio.ts';
import { addEvents, matchReport, newStats, statRows, type MatchStats } from './stats.ts';
import { allBuilds, esc, openBuilder } from './builder.ts';
import { Fx } from './fx.ts';
import { blend, positions } from './interp.ts';
import { Hud, bannerOf } from './hud.ts';
import { Keys } from './input.ts';
import { ARENAS } from '../rules/arena.ts';
import { PROTOCOL, hostRoom, isSnapshot, joinRoom, newRoomCode, type Link } from './net.ts';
import { cleanBuild, cleanInput, cleanSeq, takeInput, type Queued } from '../rules/clean.ts';
import { fade, localInput, newPrediction, ownMage, snapshot, type Prediction } from './prediction.ts';
import { follow, newCamera, type Camera, type View } from './camera.ts';
import { Stage } from './render/stage.ts';

type Mode = 'bot' | 'hotseat' | 'demo' | 'online';

interface Net {
  role: 'host' | 'guest';
  link: Link;
  /** Host: guest inputs waiting for a step, the last one stepped, when one last arrived, and its number (`ack`). */
  queue: Queued[];
  remote: Input;
  remoteAt: number;
  ack: number;
  pending: GameEvent[];
  /** Guest: the prediction of the own mage. */
  pred: Prediction;
}

/** A fresh online state; also what a rematch resets to (the link and role stay). */
const newNet = (role: Net['role'], link: Link): Net => ({ role, link, queue: [], remote: idle(), remoteAt: 0, ack: 0, pending: [], pred: newPrediction() });

/** After this long without the guest's input the host treats the guest as idle (no stuck running or casting). */
const REMOTE_STALE_MS = 200;

const idle = (): Input => ({ ...NO_INPUT, cast: [false, false, false, false] });

const canvas = document.getElementById('screen') as HTMLCanvasElement;
const overlay = document.getElementById('overlay') as HTMLElement;
const tips = document.getElementById('tips') as HTMLElement;
const hud = new Hud(document.getElementById('hud') as HTMLElement);
/** Null when the 3D picture did not start; `stageError` tells the player why. */
let stage: Stage | null = null;
let stageError = '';
try {
  stage = new Stage(canvas, () => flashNote('Видеокарта не смогла нарисовать часть картинки. Обнови драйвер или попробуй другой браузер.', 10));
} catch (e) {
  console.error('Glyph: the 3D picture did not start', e);
  stageError = document.createElement('canvas').getContext('webgl2') ? `Картинка не запустилась: ${String(e)}. Обнови страницу.`
    : 'Игре нужен WebGL 2. Включи аппаратное ускорение в настройках браузера или открой игру в свежем Chrome, Firefox, Edge или Safari.';
}
const keys = new Keys(canvas);
const sound = new Sound();
/** The view of the last drawn frame, for the mouse aim. */
let view: View = { x: 0, y: 0, w: 1, h: 1, scale: 8 };

const DIFFICULTY = [
  { name: 'Ученик', skill: 0.3 },
  { name: 'Маг', skill: 0.6 },
  { name: 'Архимаг', skill: 0.95 },
];

interface Battle {
  /** Seconds the local world still holds still after a heavy hit. */
  hitStop: number;
  mode: Mode;
  state: State;
  builds: [Build, Build];
  bots: (Bot | null)[];
  labels: [string, string];
  fx: Fx;
  /** Which mages are played on this computer. */
  mine: readonly boolean[];
  camera: Camera;
  paused: boolean;
  net: Net | null;
  /** The state one rules step (guest: one snapshot) before `state`, for smooth drawing. */
  prev: State | null;
  snapAt: number;
  /** What the last frame drew. */
  shown: State | null;
  /** Casts and damage for the after-match screen. */
  stats: MatchStats;
}

let battle: Battle | null = null;
let seedCounter = Date.now() % 100000;
/** Menu choices, by build name so saving or deleting a build does not shift them. */
const prefs = { p1: PRESETS[0].name, p2: PRESETS[1].name, difficulty: 1, arena: -1, muted: false };
try {
  const raw = JSON.parse(localStorage.getItem('glyph.prefs') ?? '{}') as Record<string, unknown>;
  if (typeof raw.p1 === 'string') prefs.p1 = raw.p1;
  if (typeof raw.p2 === 'string') prefs.p2 = raw.p2;
  if (raw.muted === true) { prefs.muted = true; sound.toggleMute(); }
  if (Number.isInteger(raw.arena) && (raw.arena as number) >= -1 && (raw.arena as number) < ARENAS.length) prefs.arena = raw.arena as number;
  if (Number.isInteger(raw.difficulty) && (raw.difficulty as number) >= 0 && (raw.difficulty as number) < DIFFICULTY.length) prefs.difficulty = raw.difficulty as number;
} catch (e) {
  console.warn('Glyph: menu settings ignored', e);
}
const savePrefs = (): void => {
  try {
    localStorage.setItem('glyph.prefs', JSON.stringify(prefs));
  } catch (e) {
    console.warn('Glyph: cannot save menu settings', e);
  }
};

/** The arena from the menu choice; -1 there means a random one for every match. */
const chooseArena = (): number => (prefs.arena >= 0 && prefs.arena < ARENAS.length ? prefs.arena : Math.floor(Math.random() * ARENAS.length));

function startBattle(mode: Mode, builds: [Build, Build], net: Net | null = null, arena = chooseArena()): void {
  if (battle?.net && battle.net !== net) battle.net.link.close();
  // Keep the guest's input numbers growing across a rematch: the host drops numbers it has already seen.
  if (net) Object.assign(net, { ...newNet(net.role, net.link), pred: { ...newPrediction(), seq: net.pred.seq } });
  const mine = mode === 'hotseat' ? [true, true] : mode === 'demo' ? [false, false] : [net?.role !== 'guest', net?.role === 'guest'];
  const fx = new Fx(mine);
  const skill = DIFFICULTY[prefs.difficulty]?.skill ?? 0.6;
  battle = {
    mode,
    state: createGame(builds, arena),
    builds,
    bots: mode === 'demo' ? [createBot(0, { skill: 0.7, seed: seedCounter++ }), createBot(1, { skill: 0.7, seed: seedCounter++ })]
      : mode === 'bot' ? [null, createBot(1, { skill, seed: seedCounter++ })] : [null, null],
    labels: mode === 'bot' ? ['Ты', `Бот (${DIFFICULTY[prefs.difficulty].name})`] : mode === 'hotseat' ? ['Игрок 1', 'Игрок 2']
      : mode === 'online' ? (net?.role === 'host' ? ['Ты', 'Гость'] : ['Хозяин', 'Ты']) : ['Бот', 'Бот'],
    fx,
    mine,
    camera: newCamera(),
    paused: false,
    net,
    prev: null,
    snapAt: 0,
    shown: null,
    hitStop: 0,
    stats: newStats(),
  };
  hud.show(mode !== 'demo');
  keys.clearPressed();
  if (mode !== 'demo') { overlay.innerHTML = ''; overlay.classList.add('hidden'); canvas.classList.remove('dim'); }
}

function pickBuild(name: string): Build {
  return allBuilds().find((b) => b.name === name) ?? PRESETS[0];
}

/** The first few battles started from the menu or a link (not rematches) show the main keys at the bottom of the screen for a while. */
const TIPS_BATTLES = 3;
const TIPS_SECONDS = 12;
let tipsTimer = 0;
function showTips(mode: Mode): void {
  hideTips();
  if (mode === 'demo') return;
  let seen = 0;
  try {
    seen = Math.max(0, Number(localStorage.getItem('glyph.tips')) || 0);
    if (seen < TIPS_BATTLES) localStorage.setItem('glyph.tips', String(seen + 1));
  }
  catch (e) { console.warn('Glyph: cannot keep the tips counter', e); }
  if (seen >= TIPS_BATTLES) return;
  tips.innerHTML = (mode === 'hotseat' ? 'Игрок 1: ' : '')
    + '<b>A D</b> бег · <b>W</b> прыжок, держать — парение · <b>Shift</b> рывок · <b>мышь</b> прицел · <b>ЛКМ ПКМ Q E</b> заклинания'
    + (mode === 'hotseat' ? '<br>Игрок 2: <b>← →</b> бег · <b>↑</b> прыжок · <b>Enter</b> рывок · <b>, . / \'</b> заклинания' : '')
    + ' · <b>Esc</b> меню';
  tips.classList.remove('hidden');
  tipsTimer = window.setTimeout(() => tips.classList.add('hidden'), TIPS_SECONDS * 1000);
}

/** A short note in the tips strip, e.g. after switching the sound. */
function flashNote(text: string, seconds = 1.5): void {
  hideTips();
  tips.textContent = text;
  tips.classList.remove('hidden');
  tipsTimer = window.setTimeout(() => tips.classList.add('hidden'), seconds * 1000);
}

function hideTips(): void {
  clearTimeout(tipsTimer);
  tips.classList.add('hidden');
}

function showMenu(): void {
  hideTips();
  overlay.classList.remove('hidden');
  canvas.classList.add('dim');
  const builds = allBuilds();
  const opts = (sel: string): string => builds.map((b, i) => `<option value="${i}" ${b.name === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  overlay.innerHTML = `
    <div class="panel menu">
      <h1 class="title">Глиф</h1>
      <div class="subtitle">дуэль магов</div>
      <div class="row"><label>Твой билд: <select id="p1">${opts(prefs.p1)}</select></label>
        <label>Соперник: <select id="p2">${opts(prefs.p2)}</select></label></div>
      <div class="row"><label>Арена: <select id="arena"><option value="-1" ${prefs.arena < 0 ? 'selected' : ''}>Случайная</option>${ARENAS.map((a, i) => `<option value="${i}" ${i === prefs.arena ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <label>Бот: <select id="diff">${DIFFICULTY.map((d, i) => `<option value="${i}" ${i === prefs.difficulty ? 'selected' : ''}>${d.name}</option>`).join('')}</select></label></div>
      <div class="buttons">
        <button id="vsbot" class="big">Бой с ботом</button>
        <button id="hotseat" class="big">Двое за одним компьютером</button>
        <button id="online" class="big">Онлайн по ссылке</button>
        <button id="builder" class="big">Конструктор билдов</button>
        <button id="help">Управление</button>
      </div>
      <p class="hint">Лучше всего играть на большом экране.</p>
    </div>`;
  const sel = (id: string): HTMLSelectElement => overlay.querySelector(`#${id}`) as HTMLSelectElement;
  sel('p1').addEventListener('change', (e) => { prefs.p1 = builds[+(e.target as HTMLSelectElement).value].name; savePrefs(); });
  sel('p2').addEventListener('change', (e) => { prefs.p2 = builds[+(e.target as HTMLSelectElement).value].name; savePrefs(); });
  sel('arena').addEventListener('change', (e) => { prefs.arena = +(e.target as HTMLSelectElement).value; savePrefs(); });
  sel('diff').addEventListener('change', (e) => { prefs.difficulty = +(e.target as HTMLSelectElement).value; savePrefs(); });
  const go = (mode: Mode): void => { sound.unlock(); startBattle(mode, [pickBuild(prefs.p1), pickBuild(prefs.p2)]); showTips(mode); };
  overlay.querySelector('#vsbot')?.addEventListener('click', () => go('bot'));
  overlay.querySelector('#hotseat')?.addEventListener('click', () => go('hotseat'));
  overlay.querySelector('#builder')?.addEventListener('click', () => openBuilder(overlay, showMenu, pickBuild(prefs.p1)));
  overlay.querySelector('#help')?.addEventListener('click', showHelp);
  overlay.querySelector('#online')?.addEventListener('click', () => { sound.unlock(); showOnline(); });
  if (!battle || battle.mode !== 'demo') startDemo();
}

function startDemo(): void {
  const list = PRESETS;
  const a = list[seedCounter % list.length];
  const b = list[(seedCounter + 1) % list.length];
  startBattle('demo', [a, b], null, seedCounter % ARENAS.length);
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
        <tr><td>Звук</td><td colspan="2">M — выключить или включить</td></tr>
      </table>
      <p>Прыжок от стены: прыжок, когда маг касается стены в воздухе (и стены изо льда тоже).
      Парение тратит силы, они восстанавливаются на опоре. Рывок даёт короткую неуязвимость.</p>
      <p>Блок ставится в точку прицела: прицел сбоку — стена, сверху или снизу — платформа. Огонь плавит лёд.
      Луч заряжается 0,4 с, его видно заранее; прячься за блок. Щит отражает снаряды.</p>
      <p>Одновременно читается одно заклинание: пока заряжается луч или зона, остальные не сработают. Почему заклинание не вышло,
      написано над магом. Кольцо зоны цвета мантии хозяина показывает, докуда достанет взрыв; звезда внутри — где зона сработает от врага.</p>
      <p>С 40-й секунды поднимается лава, раунд длится не дольше 60 секунд. Матч до двух побед.</p>
      <button id="back">Назад</button>
    </div>`;
  overlay.querySelector('#back')?.addEventListener('click', showMenu);
}

function inputs(b: Battle): [Input, Input] {
  const s = b.state;
  if (b.net) return [keys.player1(view), remoteInput(b.net)];
  const p1 = b.bots[0] ? b.bots[0].think(s) : keys.player1(view);
  const p2 = b.bots[1] ? b.bots[1].think(s) : keys.player2(s);
  return [p1, p2];
}

function roomUrl(code: string): string {
  return `${location.origin}${location.pathname}?room=${code}`;
}

/** The guest's input for one host step: the next queued input, or the last one held while none waits. */
function remoteInput(net: Net): Input {
  if (!net.queue.length && performance.now() - net.remoteAt > REMOTE_STALE_MS) {
    net.remote = { ...idle(), aimX: net.remote.aimX, aimY: net.remote.aimY };
    return net.remote;
  }
  const { input, seq } = takeInput(net.queue, net.remote);
  net.remote = input;
  if (seq !== null) net.ack = seq;
  return input;
}

/** Wires a link into a battle: the host steps the rules, the guest mirrors snapshots. Peer messages are untrusted. */
function attach(link: Link, role: 'host' | 'guest', myBuild: Build): void {
  const net = newNet(role, link);
  let lastQueued = 0;
  let started = false;
  link.onMessage((raw) => {
    const m = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (role === 'host' && m.t === 'hello' && !started && m.v !== PROTOCOL) {
      showMessage('Версии игры не совпадают', 'Пусть соперник обновит страницу с игрой и откроет ссылку снова.');
    } else if (role === 'host' && m.t === 'hello' && !started) {
      const theirs = cleanBuild(m.build);
      if (!theirs) { showMessage('Билд соперника не подходит', 'Он нарушает правила конструктора.'); return; }
      started = true;
      const builds: [Build, Build] = [myBuild, theirs];
      const arena = chooseArena();
      link.send({ t: 'start', builds, v: PROTOCOL, arena });
      startBattle('online', builds, net, arena);
      showTips('online');
    } else if (role === 'host' && m.t === 'in' && started) {
      const seq = cleanSeq(m.seq);
      // The channel is ordered; a repeated or older number is a misbehaving peer and is dropped.
      if (seq <= lastQueued) return;
      lastQueued = seq;
      net.queue.push({ seq, input: cleanInput(m.input) });
      net.remoteAt = performance.now();
    } else if (role === 'guest' && m.t === 'start' && m.v !== PROTOCOL) {
      showMessage('Версии игры не совпадают', 'Обнови страницу с игрой и открой ссылку снова.');
    } else if (role === 'guest' && m.t === 'start') {
      const builds = Array.isArray(m.builds) && m.builds.length === 2 ? m.builds.map(cleanBuild) : [];
      if (builds.length !== 2 || !builds[0] || !builds[1]) { showMessage('Хозяин прислал неверные билды', 'Обнови страницу и попробуй ещё раз.'); return; }
      const first = !started;
      started = true;
      startBattle('online', [builds[0], builds[1]], net, Number.isInteger(m.arena) ? (m.arena as number) : 0);
      if (first) showTips('online');
    } else if (role === 'guest' && started && battle?.net === net && isSnapshot(m)) {
      // Blend on from what is on screen now, so an early snapshot does not make the mages jump back.
      battle.prev = battle.shown ?? battle.state;
      battle.state = m.state;
      battle.snapAt = performance.now();
      snapshot(net.pred, m.state, cleanSeq(m.ack), battle.shown?.mages[1]);
      battle.fx.consume(m.events, m.state);
      addEvents(battle.stats, m.events);
      sound.play(audible(m.events, battle.mine));
    }
  });
  link.onClose(() => showMessage('Соединение потеряно', started ? 'Соперник отключился или сеть пропала.' : 'Соперник ушёл до начала боя.'));
  if (role === 'guest') link.send({ t: 'hello', build: myBuild, v: PROTOCOL });
}

function showMessage(title: string, text: string): void {
  hideTips();
  if (battle?.net) battle.net.link.close();
  battle = null;
  hud.show(false);
  overlay.classList.remove('hidden');
  canvas.classList.add('dim');
  overlay.innerHTML = `<div class="panel menu"><h2>${esc(title)}</h2><p>${esc(text)}</p><button id="back" class="big">В меню</button></div>`;
  overlay.querySelector('#back')?.addEventListener('click', () => { history.replaceState(null, '', location.pathname); showMenu(); });
}

function showOnline(): void {
  const code = newRoomCode();
  const url = roomUrl(code);
  overlay.innerHTML = `
    <div class="panel menu">
      <h2>Онлайн по ссылке</h2>
      <p>Отправь ссылку другу. Бой начнётся, когда он её откроет. Твой билд: <b>${esc(pickBuild(prefs.p1).name)}</b>.</p>
      <div class="row"><code id="url">${esc(url)}</code></div>
      <div class="row"><button id="copy">Скопировать ссылку</button><span id="status" class="hint">Открываю комнату…</span></div>
      <p class="hint">Связь идёт напрямую между браузерами. В некоторых сетях (корпоративных, мобильных) она может не установиться.</p>
      <button id="back">Назад</button>
    </div>`;
  const status = overlay.querySelector('#status') as HTMLElement;
  overlay.querySelector('#copy')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); status.textContent = 'Ссылка скопирована. Жду соперника…'; }
    catch { status.textContent = 'Скопируй ссылку вручную.'; }
  });
  let cancelled = false;
  const room = hostRoom(code, () => { if (!cancelled) status.textContent = 'Комната открыта. Жду соперника…'; });
  let open: Link | null = null;
  // Back also drops a guest who connected but has not sent its build yet, so a late hello cannot pull us into a fight.
  overlay.querySelector('#back')?.addEventListener('click', () => { cancelled = true; room.cancel(); if (battle?.net?.link !== open) open?.close(); showMenu(); });
  room.link
    .then((link) => { if (cancelled) link.close(); else { open = link; attach(link, 'host', pickBuild(prefs.p1)); } })
    .catch((e: unknown) => { if (!cancelled) showMessage('Комната не открылась', String(e)); });
}

function joinFromUrl(code: string): void {
  overlay.classList.remove('hidden');
  overlay.innerHTML = `<div class="panel menu"><h2>Подключаюсь к комнате ${esc(code)}…</h2>
    <p>Твой билд: <b>${esc(pickBuild(prefs.p1).name)}</b>. Сменить его можно в меню после боя.</p></div>`;
  joinRoom(code)
    .then((link) => attach(link, 'guest', pickBuild(prefs.p1)))
    .catch((e: unknown) => showMessage('Не удалось подключиться', String(e)));
}

function showAfterMatch(b: Battle): void {
  hideTips();
  overlay.classList.remove('hidden');
  const outcome = bannerOf(b.state, b.labels, false);
  overlay.innerHTML = `
    <div class="panel after">
      <h2 class="outcome">${esc(outcome?.title ?? '')}</h2><p class="outcome-keys">${outcome?.sub ?? ''}</p>
      ${statsTable(b)}
      <div class="buttons">
        <button id="again" class="big">Реванш</button>
        <button id="change" class="big">Сменить билд</button>
      </div>
      <button id="report">Скопировать отчёт о матче</button> <span id="reported" class="msg"></span>
    </div>`;
  overlay.querySelector('#again')?.addEventListener('click', () => rematch(b));
  if (b.net?.role === 'guest') overlay.querySelector('#again')?.replaceWith(Object.assign(document.createElement('p'), { textContent: 'Реванш запускает хозяин комнаты.' }));
  overlay.querySelector('#change')?.addEventListener('click', showMenu);
  overlay.querySelector('#report')?.addEventListener('click', async () => {
    const out = overlay.querySelector('#reported');
    let text = '';
    try {
      text = matchReport(b.stats, b.state.wins, b.labels, b.builds, ARENAS[b.state.arena]?.name ?? '?', b.state.matchWinner);
      await navigator.clipboard.writeText(text);
      if (out) out.textContent = 'Скопировано: вставь отчёт в чат';
    } catch (e) {
      console.warn('Glyph: cannot copy the match report', e);
      if (!out) return;
      // Clipboard refused: show the text selected, ready for Ctrl+C.
      const box = Object.assign(document.createElement('textarea'), { readOnly: true, rows: 4, value: text || 'Отчёт не собрался' });
      box.className = 'report';
      out.replaceChildren(box);
      box.select();
    }
  });
}


/** Rounds won, casts and damage taken by source, one column per mage. */
function statsTable(b: Battle): string {
  const cells = (r: (string | number)[], tag: string): string => `<tr>${r.map((x) => `<${tag}>${esc(String(x)).replace(/^ +/, '&nbsp; ')}</${tag}>`).join('')}</tr>`;
  return `<table class="stats">${cells(['', ...b.labels], 'th')}${statRows(b.stats, b.state.wins).map((r) => cells(r, 'td')).join('')}</table>`;
}

function rematch(b: Battle): void {
  if (b.net?.role === 'guest') return;
  const arena = chooseArena();
  if (b.net) b.net.link.send({ t: 'start', builds: b.builds, v: PROTOCOL, arena });
  startBattle(b.mode, b.builds, b.net, arena);
}

let lastError = -Infinity;
function showError(e: unknown): void {
  // Broken again right after going back to the menu: only a fresh page can help.
  const again = performance.now() - lastError < 10_000;
  lastError = performance.now();
  hideTips();
  console.error('Glyph: the game loop stopped', e);
  battle?.net?.link.close();
  battle = null;
  hud.show(false);
  overlay.classList.remove('hidden');
  overlay.innerHTML = `<div class="panel menu"><h2>Что-то сломалось</h2><p>${esc(String(e))}</p>
    <button id="back" class="big">${again ? 'Обновить страницу' : 'В меню'}</button></div>`;
  overlay.querySelector('#back')?.addEventListener('click', () => { if (again) location.reload(); else showMenu(); });
}

/** The dull sound of a refused spell is only for the player who pressed the key. */
const audible = (events: GameEvent[], mine: readonly boolean[]): GameEvent[] => events.filter((e) => e.type !== 'fizzle' || mine[e.mage]);

let last = performance.now();
let acc = 0;
/** How long the picture has been gone, s. */
let darkFor = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  try {
    tick(now);
  } catch (e) {
    showError(e);
  }
}

function tick(now: number): void {
  const frameMs = now - last;
  const dt = Math.max(0, Math.min(0.1, frameMs / 1000));
  last = now;
  const b = battle;
  if (keys.take('KeyM')) {
    prefs.muted = sound.toggleMute();
    savePrefs();
    flashNote(prefs.muted ? 'Звук выключен (M)' : 'Звук включён (M)');
  }
  if (stage?.lost) {
    // The GPU is away (sleep, a driver restart). A local fight waits for it; online the other player cannot, so not for long.
    darkFor += dt;
    if (b && b.mode !== 'demo') {
      flashNote('Картинка пропала: жду видеокарту…');
      if (darkFor > 5) showMessage('Картинка пропала', 'Видеокарта не отвечает. Обнови страницу, чтобы играть дальше.');
    }
    if (!battle?.net) return;
  } else darkFor = 0;
  if (b) {
    if (b.mode !== 'demo') {
      if (keys.take('Escape')) { if (b.net) { b.net.link.close(); battle = null; } history.replaceState(null, '', location.pathname); showMenu(); return; }
      if (keys.take('KeyP') && !b.net) b.paused = !b.paused;
      if (b.state.phase === 'over') {
        if (keys.take('KeyR')) { rematch(b); return; }
        if (keys.take('KeyB')) { showMenu(); return; }
        if (overlay.classList.contains('hidden') && b.state.phaseT > 0.8) showAfterMatch(b);
      }
    } else if (b.state.phase === 'over' && b.state.phaseT > 3) startDemo();
    if (b.net?.role === 'guest') {
      acc += dt;
      while (acc >= DT) {
        acc -= DT;
        const input = keys.player1(view);
        const seq = localInput(b.net.pred, input, idle());
        b.net.link.send({ t: 'in', input, seq });
      }
    } else if (b.hitStop > 0 && !b.paused) {
      b.hitStop -= dt;
    } else if (!b.paused) {
      acc += dt;
      while (acc >= DT && b.hitStop <= 0) {
        acc -= DT;
        b.prev = positions(b.state);
        const ev = step(b.state, inputs(b));
        b.fx.consume(ev, b.state);
        addEvents(b.stats, ev);
        if (b.mode !== 'demo') sound.play(audible(ev, b.mine));
        // Hit-stop: the world holds still for a moment on a heavy hit or a kill. Local games only: online the host
        // must keep its steady pace, and the demo has no one to feel it.
        if (!b.net && b.mode !== 'demo') b.hitStop = hitStopFor(ev);
        if (b.net) {
          b.net.pending.push(...ev);
          // Snapshots at 30 per second (GDD Network).
          if (b.state.tick % 2 === 0) { b.net.link.send({ t: 'snap', state: b.state, events: b.net.pending, ack: b.net.ack }); b.net.pending = []; }
        }
      }
    }
    // Guest: snapshots come every 2 steps; host and local: blend inside the current step.
    const t = b.paused ? 1 : b.net?.role === 'guest' ? (performance.now() - b.snapAt) / (2 * DT * 1000) : acc / DT;
    const blended = blend(b.prev, b.state, t);
    // The guest's own mage comes from its prediction; the host's mage and the spells from the snapshots.
    if (b.net?.role === 'guest') fade(b.net.pred, dt);
    const own = b.net?.role === 'guest' ? ownMage(b.net.pred, blended.mages[1], acc / DT) : undefined;
    const shown = own && blended.mages[1] ? { ...blended, mages: [blended.mages[0], own] } : blended;
    b.shown = shown;
    if (!b.paused) {
      // Trails and sparks follow the drawn mages, not the rules state one step ahead of them.
      b.fx.emit(shown, dt);
      b.fx.update(dt);
    }
    const aim = b.net ? [b.net.role === 'host', b.net.role === 'guest'] : [b.mode !== 'demo', false];
    view = follow(b.camera, shown.mages, { w: window.innerWidth, h: window.innerHeight, top: hud.bottom() }, b.paused ? 0 : dt);
    stage?.draw(shown, b.fx, view, b.paused ? 0 : dt, frameMs);
    if (b.mode !== 'demo') hud.update(shown, b.labels, view, b.fx, aim, b.mode === 'hotseat', b.paused);
  }
}

// The online end-to-end test reads the battle state through this hook; only its build (local broker) has it.
if (import.meta.env.VITE_PEER_HOST) Object.assign(window, { __glyph: () => battle && { mode: battle.mode, state: battle.state, predicted: battle.net?.pred.state ?? null } });

const params = new URLSearchParams(location.search);
const room = params.get('room');
const sharedCode = params.get('build');
if (!stage) {
  showMessage('Браузер не показывает 3D', stageError);
  overlay.querySelector('#back')?.remove();
} else if (room && /^[a-z0-9]{4,12}$/.test(room)) joinFromUrl(room);
else if (sharedCode !== null) {
  // A friend's build link: open it in the builder, where it can be saved; the address goes back to the plain page.
  history.replaceState(null, '', location.pathname);
  showMenu(); // starts the demo fight behind the builder, as when the builder is opened from the menu
  const shared = decodeBuild(sharedCode, `Билд ${sharedCode.trim()}`);
  if (shared) openBuilder(overlay, showMenu, shared, 'Билд друга открыт по ссылке: сохрани его, чтобы играть им');
  else openBuilder(overlay, showMenu, pickBuild(prefs.p1), 'Ссылка на билд не подходит: код испорчен');
} else showMenu();
if (stage) requestAnimationFrame(frame);
