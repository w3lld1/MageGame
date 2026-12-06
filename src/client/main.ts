// Entry point: the menu, the build screen and the battle loop (fixed 60 Hz rules step, render every frame).
import { createBot, type Bot } from '../bot/bot.ts';
import { DT } from '../rules/data.ts';
import { NO_INPUT, createGame, step, type Input, type State } from '../rules/sim.ts';
import { PRESETS, decodeBuild, type Build } from '../rules/spell.ts';
import { Sound, hitStopFor } from './audio.ts';
import { addEvents, matchReport, newStats, statRows, type MatchStats } from './stats.ts';
import { allBuilds, esc, openBuilder } from './builder.ts';
import { Fx } from './fx.ts';
import { blend, positions } from './interp.ts';
import { Grid } from './grid.ts';
import { Keys } from './input.ts';
import { ARENAS } from '../rules/arena.ts';
import { LOST, RoomRefused, createRoom, joinRoom, serverUrl, type Session, type Snapshot } from './net.ts';
import { cleanBuild } from '../rules/clean.ts';
import { fade, localInput, newPrediction, ownMage, snapshot, type Prediction } from './prediction.ts';
import { PALETTES, Scene } from './scene.ts';
import type { View } from './camera.ts';
import { arenaLook } from './backdrop.ts';
import { TITLE } from './sprites.ts';

type Mode = 'bot' | 'hotseat' | 'demo' | 'online';

/** Online: the room server runs the rules; this player sends inputs and predicts the own mage (`pred.seat`). */
interface Net {
  session: Session;
  pred: Prediction;
}

/** The room server: VITE_ROOM_SERVER, or the page host on the default port. */
const SERVER = serverUrl(import.meta.env.VITE_ROOM_SERVER as string | undefined, location);

/** Set while the room waits for a new opponent: Esc or «В меню» leaves it. */
let leaveRoom: (() => void) | null = null;

const idle = (): Input => ({ ...NO_INPUT, cast: [false, false, false, false] });

const canvas = document.getElementById('screen') as HTMLCanvasElement;
const overlay = document.getElementById('overlay') as HTMLElement;
const tips = document.getElementById('tips') as HTMLElement;
const grid = new Grid(canvas);
const keys = new Keys(canvas);
const sound = new Sound();
/** The view of the last drawn frame, for the mouse aim. */
let view: View = { x: 0, y: 0, cols: 1, rows: 1, cellW: 8, cellH: 14 };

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
  scene: Scene;
  paused: boolean;
  net: Net | null;
  /** The state one rules step (online: one snapshot) before `state`, for smooth drawing. */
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
  if (battle?.net && battle.net !== net) battle.net.session.close();
  // Keep the input numbers growing across fights of one session: the server drops numbers it has already seen.
  if (net) net.pred = { ...newPrediction(net.session.seat), seq: net.pred.seq };
  leaveRoom = null;
  const fx = new Fx();
  const skill = DIFFICULTY[prefs.difficulty]?.skill ?? 0.6;
  battle = {
    mode,
    state: createGame(builds, arena),
    builds,
    bots: mode === 'demo' ? [createBot(0, { skill: 0.7, seed: seedCounter++ }), createBot(1, { skill: 0.7, seed: seedCounter++ })]
      : mode === 'bot' ? [null, createBot(1, { skill, seed: seedCounter++ })] : [null, null],
    labels: mode === 'bot' ? ['Ты', `Бот (${DIFFICULTY[prefs.difficulty].name})`] : mode === 'hotseat' ? ['Игрок 1', 'Игрок 2']
      : mode === 'online' ? (net?.session.seat === 0 ? ['Ты', 'Соперник'] : ['Соперник', 'Ты']) : ['Бот', 'Бот'],
    fx,
    scene: new Scene(fx),
    paused: false,
    net,
    prev: null,
    snapAt: 0,
    shown: null,
    hitStop: 0,
    stats: newStats(),
  };
  battle.scene.p2Keyboard = mode === 'hotseat';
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
function flashNote(text: string): void {
  hideTips();
  tips.textContent = text;
  tips.classList.remove('hidden');
  tipsTimer = window.setTimeout(() => tips.classList.add('hidden'), 1500);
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
      <pre class="title">${TITLE.map(esc).join('\n')}</pre>
      <div class="subtitle">Глиф: дуэль магов</div>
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
      <p>С 40-й секунды поднимается лава, раунд длится не дольше 60 секунд. Матч до двух побед.</p>
      <button id="back">Назад</button>
    </div>`;
  overlay.querySelector('#back')?.addEventListener('click', showMenu);
}

function inputs(b: Battle): [Input, Input] {
  const s = b.state;
  const p1 = b.bots[0] ? b.bots[0].think(s) : keys.player1(view);
  const p2 = b.bots[1] ? b.bots[1].think(s) : keys.player2(s);
  return [p1, p2];
}

function roomUrl(code: string): string {
  return `${location.origin}${location.pathname}?room=${code}`;
}

/** Draws a room session: the first snapshot of a fight starts it, later ones replace the state. Server data is untrusted. */
function follow(session: Session): void {
  const net: Net = { session, pred: newPrediction(session.seat) };
  let lastTick = -1;
  session.onSnap((snap) => {
    // A socket listener is outside tick(): a snapshot the scene cannot take must still stop the game visibly.
    try { onSnap(snap); } catch (e) { session.close(); showError(e); }
  });
  const onSnap = ({ state, events, ack }: Snapshot): void => {
    // A snapshot with an earlier tick is a new fight in the same room.
    if (battle?.net !== net || state.tick < lastTick) {
      const first = battle?.net !== net;
      const [a, b] = state.mages.map((m) => cleanBuild(m?.build));
      if (!a || !b) {
        // The server accepted these builds, so the client's rules differ from the server's.
        console.warn('Glyph: server builds fail client validation', state.mages.map((m) => m?.build));
        session.close();
        showMessage('Версии игры не совпадают', 'Обнови страницу с игрой и открой ссылку снова.');
        return;
      }
      startBattle('online', [a, b], net, state.arena);
      if (first) showTips('online');
    }
    lastTick = state.tick;
    const b = battle;
    if (!b) return;
    // Blend on from what is on screen now, so an early snapshot does not make the mages jump back.
    b.prev = b.shown ?? b.state;
    b.state = state;
    b.snapAt = performance.now();
    snapshot(net.pred, state, ack, b.shown?.mages[net.pred.seat]);
    b.fx.consume(events, state);
    addEvents(b.stats, events);
    sound.play(events);
  };
  session.onLeft(({ status }) => { if (status === 'waiting') showOpponentLeft(session); });
  session.onClose((reason) => showMessage('Связь с сервером потеряна', reason === LOST ? 'Сервер закрыл комнату или сеть пропала.' : reason));
}

/** The opponent left in the intro: the room waits under the same link, and its next snapshot starts a new fight. */
function showOpponentLeft(session: Session): void {
  hideTips();
  battle = null; // stops sending input; the session stays open
  keys.clearPressed();
  overlay.classList.remove('hidden');
  canvas.classList.add('dim');
  overlay.innerHTML = `<div class="panel menu"><h2>Онлайн по ссылке</h2><p>Соперник вышел. Жду нового соперника…</p>
    <div class="row"><code>${esc(roomUrl(session.code))}</code></div><button id="back" class="big">В меню</button></div>`;
  leaveRoom = () => { leaveRoom = null; session.close(); history.replaceState(null, '', location.pathname); showMenu(); };
  overlay.querySelector('#back')?.addEventListener('click', leaveRoom);
}

/** A failed create or join: the server did not answer, it refused, or (logged) a bug on the way. */
function showRefusal(e: unknown, refused: string): void {
  if (!(e instanceof RoomRefused)) console.error('Glyph: room setup failed', e);
  showMessage(e instanceof RoomRefused && e.error === 'unreachable' ? 'Сервер комнат недоступен' : refused, e instanceof Error ? e.message : String(e));
}

function showMessage(title: string, text: string): void {
  hideTips();
  leaveRoom = null;
  if (battle?.net) battle.net.session.close();
  battle = null;
  overlay.classList.remove('hidden');
  canvas.classList.add('dim');
  overlay.innerHTML = `<div class="panel menu"><h2>${esc(title)}</h2><p>${esc(text)}</p><button id="back" class="big">В меню</button></div>`;
  overlay.querySelector('#back')?.addEventListener('click', () => { history.replaceState(null, '', location.pathname); showMenu(); });
}

function showOnline(): void {
  overlay.innerHTML = `
    <div class="panel menu">
      <h2>Онлайн по ссылке</h2>
      <p>Отправь ссылку другу. Бой начнётся, когда он её откроет. Твой билд: <b>${esc(pickBuild(prefs.p1).name)}</b>.</p>
      <div class="row"><code id="url"></code></div>
      <div class="row"><button id="copy" disabled>Скопировать ссылку</button><span id="status" class="hint">Открываю комнату…</span></div>
      <button id="back">Назад</button>
    </div>`;
  const status = overlay.querySelector('#status') as HTMLElement;
  let cancelled = false;
  let session: Session | null = null;
  overlay.querySelector('#copy')?.addEventListener('click', async () => {
    if (!session) return;
    try { await navigator.clipboard.writeText(roomUrl(session.code)); status.textContent = 'Ссылка скопирована. Жду соперника…'; }
    catch { status.textContent = 'Скопируй ссылку вручную.'; }
  });
  leaveRoom = () => { leaveRoom = null; cancelled = true; session?.close(); showMenu(); }; // Esc as on the waiting screen
  overlay.querySelector('#back')?.addEventListener('click', leaveRoom);
  createRoom(SERVER, pickBuild(prefs.p1), chooseArena())
    .then((s) => {
      session = s;
      if (cancelled) { s.close(); return; }
      const url = overlay.querySelector('#url');
      if (url) url.textContent = roomUrl(s.code);
      overlay.querySelector('#copy')?.removeAttribute('disabled');
      status.textContent = 'Комната открыта. Жду соперника…';
      follow(s);
    })
    .catch((e: unknown) => { session?.close(); if (!cancelled) showRefusal(e, 'Комната не открылась'); });
}

function joinFromUrl(code: string): void {
  overlay.classList.remove('hidden');
  overlay.innerHTML = `<div class="panel menu"><h2>Подключаюсь к комнате ${esc(code)}…</h2>
    <p>Твой билд: <b>${esc(pickBuild(prefs.p1).name)}</b>. Сменить его можно в меню после боя.</p></div>`;
  joinRoom(SERVER, code, pickBuild(prefs.p1))
    .then(follow)
    .catch((e: unknown) => showRefusal(e, 'Не удалось войти в комнату'));
}

function showAfterMatch(b: Battle): void {
  hideTips();
  overlay.classList.remove('hidden');
  overlay.innerHTML = `
    <div class="panel after">
      ${statsTable(b)}
      <div class="buttons">
        <button id="again" class="big">Реванш</button>
        <button id="change" class="big">Сменить билд</button>
      </div>
      <button id="report">Скопировать отчёт о матче</button> <span id="reported" class="msg"></span>
    </div>`;
  overlay.querySelector('#again')?.addEventListener('click', () => rematch(b));
  if (b.net) overlay.querySelector('#again')?.replaceWith(Object.assign(document.createElement('p'), { textContent: 'Для нового боя создай новую комнату.' }));
  overlay.querySelector('#change')?.addEventListener('click', () => {
    if (b.net) b.net.session.close(); // a later drop of the finished room must not replace the menu
    showMenu();
  });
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
  if (b.net) return; // the server room plays one match
  startBattle(b.mode, b.builds);
}

function showError(e: unknown): void {
  hideTips();
  console.error('Glyph: the game loop stopped', e);
  leaveRoom = null;
  battle?.net?.session.close();
  battle = null;
  overlay.classList.remove('hidden');
  overlay.innerHTML = `<div class="panel menu"><h2>Что-то сломалось</h2><p>${esc(String(e))}</p>
    <button id="back" class="big">В меню</button></div>`;
  overlay.querySelector('#back')?.addEventListener('click', showMenu);
}

let last = performance.now();
let acc = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  try {
    tick(now);
  } catch (e) {
    showError(e);
  }
}

function tick(now: number): void {
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;
  const b = battle;
  if (keys.take('KeyM')) {
    prefs.muted = sound.toggleMute();
    savePrefs();
    flashNote(prefs.muted ? 'Звук выключен (M)' : 'Звук включён (M)');
  }
  if (!b && leaveRoom && keys.take('Escape')) leaveRoom();
  if (b) {
    if (b.mode !== 'demo') {
      if (keys.take('Escape')) { if (b.net) { b.net.session.close(); battle = null; } history.replaceState(null, '', location.pathname); showMenu(); return; }
      if (keys.take('KeyP') && !b.net) b.paused = !b.paused;
      if (b.state.phase === 'over') {
        if (keys.take('KeyR')) { rematch(b); return; }
        if (keys.take('KeyB')) { showMenu(); return; }
        if (overlay.classList.contains('hidden') && b.state.phaseT > 0.8) showAfterMatch(b);
      }
    } else if (b.state.phase === 'over' && b.state.phaseT > 3) startDemo();
    if (b.net) {
      acc += dt;
      while (acc >= DT) {
        acc -= DT;
        const input = keys.player1(view);
        b.net.session.send(localInput(b.net.pred, input, idle()), input);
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
        if (b.mode !== 'demo') sound.play(ev);
        // Hit-stop: the world holds still for a moment on a heavy hit or a kill. Local games only (online the server
        // keeps its steady pace), and the demo has no one to feel it.
        if (b.mode !== 'demo') b.hitStop = hitStopFor(ev);
      }
    }
    // Online: snapshots come every 2 steps; local: blend inside the current step.
    const t = b.paused ? 1 : b.net ? (performance.now() - b.snapAt) / (2 * DT * 1000) : acc / DT;
    const blended = blend(b.prev, b.state, t);
    // Online the own mage comes from the prediction; the opponent and the spells from the snapshots.
    const seat = b.net?.pred.seat ?? 1;
    if (b.net) fade(b.net.pred, dt);
    const own = b.net ? ownMage(b.net.pred, blended.mages[seat], acc / DT) : undefined;
    const shown = own && blended.mages[seat] ? { ...blended, mages: blended.mages.map((m, i) => (i === seat ? own : m)) } : blended;
    b.shown = shown;
    if (!b.paused) {
      // Trails and sparks follow the drawn mages, not the rules state one step ahead of them.
      b.fx.emit(shown, dt);
      b.fx.update(dt);
    }
    const pals: [typeof PALETTES[0], typeof PALETTES[1]] = [PALETTES[0], PALETTES[1]];
    const aim = b.net ? [seat === 0, seat === 1] : [b.mode !== 'demo', false];
    const screen = { w: window.innerWidth, h: window.innerHeight };
    const f = b.scene.draw(shown, b.paused ? 0 : dt, screen, b.labels, pals, aim, b.paused);
    grid.present(f, arenaLook(shown.arena).sky);
    view = f.view;
  }
}

// The online end-to-end test reads the battle state through this hook; only its build (VITE_E2E) has it.
if (import.meta.env.VITE_E2E) Object.assign(window, { __glyph: () => battle && { mode: battle.mode, seat: battle.net?.pred.seat ?? null, state: battle.state, predicted: battle.net?.pred.state ?? null } });

const params = new URLSearchParams(location.search);
const room = params.get('room');
const sharedCode = params.get('build');
if (room && /^[a-z0-9]{4,12}$/.test(room)) joinFromUrl(room);
else if (sharedCode !== null) {
  // A friend's build link: open it in the builder, where it can be saved; the address goes back to the plain page.
  history.replaceState(null, '', location.pathname);
  showMenu(); // starts the demo fight behind the builder, as when the builder is opened from the menu
  const shared = decodeBuild(sharedCode, `Билд ${sharedCode.trim()}`);
  if (shared) openBuilder(overlay, showMenu, shared, 'Билд друга открыт по ссылке: сохрани его, чтобы играть им');
  else openBuilder(overlay, showMenu, pickBuild(prefs.p1), 'Ссылка на билд не подходит: код испорчен');
} else showMenu();
requestAnimationFrame(frame);
