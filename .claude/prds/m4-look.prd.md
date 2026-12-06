# m4-look: движок ASCII, крупная картинка и камера

Источник: `product.md` этой базы вехи ещё не содержит; текст владельца пришёл в задании среза (Никита, 2026-12-06):
«Карта слишком мелкая и графика плохая, следующая веха это развитие движка на ascii, чтобы графика была
симпатичнее». Цель из того же задания: на окне 1920 × 1080 знак не меньше 14 px в ширину; камера показывает часть
арены и плавно следует за обоими магами, оба всегда в кадре; фон в несколько слоёв с параллаксом, своя палитра и
детали у каждой арены, фактура земли и стен, свет от заклинаний и лавы, больше кадров анимации магов (бег, прыжок,
каст, удар, смерть), крупнее эффекты попаданий. Строго ASCII. Правила, размер арены в wu, баланс и сетевой протокол не
меняются; 60 кадров в секунду на обычном ноутбуке. Сборка кадра проверяется в Node без браузера. Без новых пакетов,
без WebGL, без звука. Этот файл раскладывает веху на интерфейс, правила отрисовки, задачи и приёмочные сценарии.
Статус вехи ведёт цикл (`auto-state/m4`), не этот файл.

## Зачем

Сейчас арена 240 × 120 wu рисуется сеткой 240 × 70 знаков (`src/client/grid.ts`): столбец = 1 wu, строка = 12/7 wu.
На экране 1920 × 1080 знак около 8 px, детали мелкие. Сцена (`src/client/scene.ts`) пишет прямо в `Grid`, которому
нужен canvas, поэтому кадр нельзя проверить в Node.

Веха делает три вещи:

1. **Крупнее знак.** Один знак покрывает больше мира: столбец 1,8 wu, строка 1,8 × 12/7 ≈ 3,086 wu (пропорция знака
   1,72 та же, круги остаются круглыми). Вся арена = 133,3 × 38,9 знака, на 1920 × 1080 это знак 14,4 px. Маг
   перерисован под этот масштаб: его размер в wu почти тот же, что сейчас, знаков меньше, каждый крупнее.
2. **Камера.** Когда маги близко, камера приближает: знак растёт до 24 px, и в кадре видна часть арены. Когда маги
   далеко, камера отдаляет, но не дальше всей арены: знак на 1920 × 1080 никогда не меньше 14 px, и оба мага всегда в
   кадре.
3. **Кадр как данные.** Сцена строит кадр в чистом буфере знаков (знак, цвет, фон в каждой клетке) без DOM и без
   `Math.random`. Canvas только переносит буфер на экран. Приёмочные тесты видят камеру, слои, свет и анимации в Node.

## Что входит

1. `src/client/cells.ts`: чистый буфер знаков `Cells` (вынесен из `Grid`) со светом.
2. `src/client/camera.ts`: масштаб `CELL_WU`, камера `follow`, перевод координат `toCell` и `toWorld`.
3. `src/client/scene.ts`: `Scene.draw` возвращает `Frame` (мир через камеру и HUD отдельным слоем), не трогает DOM.
4. `src/client/grid.ts`: только рисует `Frame` на canvas (мир, поверх него HUD, тряска из `frame.shake`).
5. `src/client/input.ts`, `src/client/main.ts`: прицел мышью через `toWorld(view, …)`; размер окна идёт в `draw`.
6. `src/client/sprites.ts`: маг под новый масштаб, больше кадров анимации, свой каст на каждую форму.
7. `src/client/backdrop.ts`: облик арены (`arenaLook`) и слои фона с параллаксом (`backdropLayers`).
8. `src/client/fx.ts`: крупнее эффекты попаданий; `row()` уходит, координаты идут через камеру.
9. `design/gdd/game-concept.md`, раздел «Screen and Graphics»: новая сетка, камера и размер мага.

Правила (`src/rules/`), сервер (`src/server/`), протокол, баланс и размер арены в wu не меняются. Сценарии m1, m2 и
m3 остаются зелёными.

## Интерфейс

Приёмочные тесты зовут модули только через эти имена. Все модули ниже грузятся в Node 22 без DOM.

```ts
// src/client/cells.ts
/** A character buffer: one ASCII char, a colour and an optional background per cell. No DOM. */
export class Cells {
  readonly cols: number;
  readonly rows: number;
  readonly ch: string[];            // length cols * rows, index y * cols + x
  readonly fg: string[];            // CSS colour '#rrggbb'
  readonly bg: (string | null)[];
  constructor(cols: number, rows: number);
  clear(): void;
  put(x: number, y: number, ch: string, color: string): void;      // floors x, y; ignores cells outside
  text(x: number, y: number, s: string, color: string): void;      // skips spaces
  textSolid(x: number, y: number, s: string, color: string, bg?: string | null): void;
  setBg(x: number, y: number, color: string | null): void;
  addLight(x: number, y: number, amount: number, color: string): void;
  /** Applies the light: an empty lit cell gets a density char of ' .:-=+*#%@' in the light colour, a lit char
   * gets its colour mixed towards the light colour. After it, ch / fg / bg are what the screen shows. */
  resolve(): void;
}
```

```ts
// src/client/camera.ts
/** World units per character cell: a column is 1.8 wu wide, a row 1.8 * 12 / 7 wu tall. */
export const CELL_WU: { readonly x: number; readonly y: number };
/** Height / width of a character cell on screen (the font's aspect), as CELL_ASPECT now. */
export const CELL_ASPECT: number;                       // 1.72
/** The largest cell the camera zooms in to, CSS px of cell width. */
export const CELL_PX_MAX: number;                       // 24
/** The box around a mage's feet (x, y) that the camera keeps in frame, wu: x ± w / 2, from y - h to y. */
export const MAGE_BOX: { readonly w: number; readonly h: number };   // 18 x 36
export interface Screen { w: number; h: number }       // CSS px of the drawing area
export interface View {
  x: number; y: number;          // world point at the top-left corner of the view, wu
  cols: number; rows: number;    // integer cells of the view: ceil(screen / cell)
  cellW: number; cellH: number;  // CSS px of one cell, cellH = cellW * CELL_ASPECT
}
export interface Camera { view: View | null }
export function newCamera(): Camera;
/** One frame of the camera: moves towards framing both mages and returns the view. The first call snaps. */
export function follow(cam: Camera, mages: readonly { x: number; y: number }[], screen: Screen, dt: number): View;
/** World point to cell coordinates (floats; the scene floors them). */
export function toCell(v: View, x: number, y: number): { col: number; row: number };
/** CSS px from the top-left of the drawing area to a world point (mouse aim). */
export function toWorld(v: View, px: number, py: number): { x: number; y: number };
```

```ts
// src/client/scene.ts (правка)
import type { Cells } from './cells.ts';
import type { Screen, View } from './camera.ts';

/** Columns of the HUD layer; its cell is screen.w / HUD_COLS px wide, whatever the zoom. */
export const HUD_COLS = 120;

export interface Frame {
  view: View;                         // the camera view; world.cols = view.cols, world.rows = view.rows
  world: Cells;                       // resolved; strict ASCII
  hud: Cells;                         // HUD_COLS columns, rows = floor(screen.h / (hudCellW * CELL_ASPECT)); Russian allowed
  hudCellW: number;                   // CSS px
  shake: { x: number; y: number };    // screen shake in cells; deterministic
}

export class Scene {
  constructor(fx: Fx);                // no Grid, no canvas
  p2Keyboard: boolean;
  /** Builds one frame. Pure apart from the scene's own animation state: no DOM, no Math.random. */
  draw(s: State, dt: number, screen: Screen, labels: [string, string], palettes: [Palette, Palette],
    showAim?: boolean[], paused?: boolean): Frame;
}
```

```ts
// src/client/sprites.ts (правка)
export const SPRITE_W: number;        // cells; SPRITE_W * CELL_WU.x <= MAGE_BOX.w
export const SPRITE_H: number;        // cells; SPRITE_H * CELL_WU.y <= MAGE_BOX.h
export interface PoseParams {
  pose: Pose; frame: number; blink: boolean;
  /** The form being cast, for 'cast' and 'castUp'; each form has its own cast animation. */
  form?: Form;
}
export function mageFrame(p: PoseParams): Frame;    // as now
```

```ts
// src/client/backdrop.ts
export interface ArenaLook {
  sky: string;          // background colour of the view
  far: string[];        // colours of the far layers
  ground: string[];     // colours of platform bodies, light to dark
  edge: string;         // colour of platform top edges
  wall: string[];       // colours of pillars and walls
}
/** The look of an arena; an index that is not an arena reads as the first one. */
export function arenaLook(arena: number): ArenaLook;
export interface BackdropLayer {
  /** 0 < depth < 1: the layer is drawn as if the view's top-left were at (view.x * depth, view.y * depth). */
  depth: number;
  draw(cells: Cells, view: View, t: number): void;
}
/** Background layers of an arena, far to near; platforms are not a layer (depth 1, drawn by the scene). */
export function backdropLayers(arena: number): BackdropLayer[];
```

## Правила отрисовки

- **Масштаб.** Столбец = `CELL_WU.x` = 1,8 wu, строка = `CELL_WU.y` = 1,8 × 12/7 wu. Пропорция знака `CELL_ASPECT`
  = 1,72 (как `CELL_ASPECT` в `grid.ts` сейчас). `GRID` 240 × 70 и `row()` из `fx.ts` уходят: всё, что рисуется в
  мире, переводит координаты через `toCell(view, …)`.
- **Камера.** Цель камеры: рамка вокруг `MAGE_BOX` обоих магов с запасом 24 wu по x и 16 wu по y, обрезанная
  ареной. Размер знака: наибольший, при котором рамка влезает в экран, но не больше `CELL_PX_MAX`. Рамка лежит внутри
  арены, поэтому знак не мельче, чем при всей арене на экране: на 1920 × 1080 это 14,4 px. `cols` и `rows` = вверх
  округлённое `screen / cell`.
- **Края.** Камера не показывает мир левее 0, правее 240 wu (кроме доли последнего столбца) и ниже дна арены. Если
  вид выше арены, лишнее место сверху (небо, там же HUD). Если вид шире арены (очень широкое окно), арена по центру.
- **Плавность.** Центр и размер знака идут к цели с постоянной времени 0,15 с (`1 - exp(-dt / 0.15)` за кадр). Когда
  до цели меньше 0,05 wu и 0,05 px, камера встаёт точно в цель: в неподвижной сцене вид от кадра к кадру одинаковый.
  Первый вызов `follow` новой камеры сразу встаёт в цель.
- **Оба в кадре всегда.** После шага сглаживания камера проверяет `MAGE_BOX` обоих магов (обрезанные ареной). Если
  рамка мага выходит за вид, камера в этом же кадре сдвигается или отдаляется ровно настолько, чтобы её вместить.
  Прицел мышью работает только внутри экрана, поэтому соперник вне кадра ломал бы игру.
- **HUD отдельно.** Полосы, слоты, счёт, таймер, баннеры раунда и пауза рисуются в `frame.hud`: 120 столбцов, знак
  `screen.w / 120` px при любом приближении. HUD одной стороны не шире 58 столбцов. Мир под HUD рисуется как обычно.
- **Слои.** Небо (`arenaLook().sky`), не меньше трёх слоёв фона с разной глубиной (`backdropLayers`), платформы и
  лава, блоки и зоны, маги, заклинания, частицы, свет, потом HUD. Слой глубины `d` при сдвиге вида на `Δ` wu
  сдвигается на `Δ × d` wu.
- **Арены.** У каждой арены свой `ArenaLook` (небо, дальние слои, земля, края, стены) и свои детали дальних слоёв.
- **Фактура.** Тело платформы из нескольких знаков и не меньше двух оттенков `ground`; верхний край отличается от тела
  знаком и цветом `edge`; колонна (платформа уже 8 wu) имеет края и свою фактуру цветами `wall`.
- **Свет.** Снаряды, лучи, взрывы, зоны и лава светят на клетки вокруг: пустая клетка получает знак плотности, клетка
  со знаком меняет цвет к цвету света (`Cells.resolve`). Лава подсвечивает несколько строк над собой.
- **Маг.** Спрайт влезает в `MAGE_BOX` (около 9–10 × 11 знаков). Кадры: стойка 4, бег 8, прыжок и падение вместе 4,
  каст 4 на каждую форму (формы отличаются), получение удара 3, смерть 8 (номера 0–7), с номера 8 кадр смерти не меняется.
- **Попадания.** Удар на 20 урона даёт вспышку и искры, которые через 0,15 с занимают заметно больше клеток, чем
  сейчас (числа в сценарии ниже); тряска остаётся.
- **Строго ASCII.** В `frame.world` только знаки с кодами 0x20–0x7E. Русский текст живёт только в `frame.hud`.
- **Детерминизм.** `Scene`, `Fx`, `Cells`, `camera.ts`, `backdrop.ts`, `sprites.ts` не зовут `Math.random` и не трогают
  DOM. Мигание глаз, искры блоков и тряска берут числа из своего зерна. Две сцены с одинаковыми вызовами дают
  одинаковые кадры.
- **Скорость.** Сборка кадра в Node не дольше 8 мс в среднем на 1920 × 1080; рисование на canvas идёт по клеткам
  буфера, как сейчас `present`, и клеток меньше, чем в сетке 240 × 70.
- **Без нового.** Без новых пакетов, без WebGL (только Canvas 2D), без звука. `src/rules/` и `src/server/` не
  меняются.

## Задачи (по одному `build`-срезу, до 300 строк кода без тестов)

Порядок важен: каждая задача делает зелёным хотя бы один сценарий, красный до неё. Если задача не влезает в 300 строк,
срез отвечает `blocked: too large, split as <a>, <b>`.

1. **cells-frame.** `src/client/cells.ts` из буфера `Grid`; `Grid` рисует `Cells`; `Scene(fx)` без `Grid`,
   `draw(…, screen, …)` возвращает `Frame`. Вид пока вся арена в старом масштабе, HUD пока в `world`, `hud` пустой.
   `Math.random` уходит из сцены. Зелёные: `frame builds in node`, `frame is deterministic`, `frame builds fast enough`.
2. **camera.** `src/client/camera.ts` по интерфейсу, с unit-тестами. Сцена его ещё не зовёт. Зелёные:
   `cell is at least 14 px on full hd`, `camera shows part of arena when mages are close`,
   `camera follows smoothly`, `both mages stay in frame during a match`, `mouse maps through camera`.
3. **scene-through-camera.** Масштаб `CELL_WU`, сцена и `fx.ts` рисуют через `toCell`, `Scene` держит камеру,
   `Grid` берёт размер из `view`, `input.ts` целится через `toWorld`, `main.ts` передаёт размер окна. Раздел GDD
   «Screen and Graphics» обновлён. Зелёный: `frame is drawn through the camera`.
4. **hud-layer.** HUD, баннеры и пауза в `frame.hud` (120 столбцов, сторона до 58), `Grid` рисует HUD поверх мира.
   Зелёные: `hud does not zoom`, `world is strict ascii`.
5. **sprite-scale.** Маг перерисован под `MAGE_BOX`, все позы как сейчас. Зелёный: `mage sprite fits the camera box`.
6. **sprite-frames.** Кадры по правилу «Маг», `form` в `PoseParams`, сцена передаёт форму каста. Зелёный:
   `mage has more animation frames`.
7. **backdrop-layers.** `src/client/backdrop.ts`: `backdropLayers` (не меньше трёх слоёв, параллакс), сцена рисует
   их вместо звёзд и руин. Зелёный: `backdrop has parallax layers`.
8. **arena-looks.** `arenaLook` на каждую арену, свои детали слоёв, фактура платформ и колонн. Зелёные:
   `each arena has its own look`, `ground and walls have texture`.
9. **light.** Свет снарядов, лучей, взрывов, зон и лавы по правилу «Свет». Зелёный: `spells and lava cast light`.
10. **hit-fx.** Крупнее искры и вспышка попадания в `fx.ts`. Зелёный: `hit effects are bigger`.

## Приёмочные сценарии

Имена ниже постоянные: тесты и судья находят сценарий по имени. Каждый тест носит имя своего сценария целиком
(`m4-look: <имя>`). Модули клиента грузятся через переменную: пока имени нет, тест красный на `expect`, а не на
импорте. «Матч ботов» ниже: `createGame([PRESETS[0], PRESETS[1]], arena)`, боты `createBot(0|1, { skill: 0.7,
seed })` из `src/bot/bot.ts`, `step` каждые 1/60 с, события каждого шага идут в `fx.consume`, перед каждым `draw`
зовётся `fx.update(1/60)`. «Full HD» = `screen = { w: 1920, h: 1080 }`. «Рамка мага» = `MAGE_BOX` вокруг его ног,
обрезанная прямоугольником арены 0..240 × 0..120. «Вид» = прямоугольник `view.x .. view.x + view.cols * CELL_WU.x`,
`view.y .. view.y + view.rows * CELL_WU.y`.

| Имя | Сценарий |
|---|---|
| `m4-look: frame builds in node` | В Node: `new Scene(new Fx())`, `draw(createGame(…, 0), 1/60, full HD, ['Ты', 'Бот'], PALETTES, [true, false])` возвращает `Frame`: `world` — `Cells` с `cols = view.cols`, `rows = view.rows`, длины `ch`, `fg`, `bg` = `cols * rows`; `hud.cols` = `HUD_COLS`; в `world` больше 500 непустых клеток. |
| `m4-look: frame is deterministic` | Две сцены с двумя `Fx` получают одинаковые 300 кадров матча ботов (арена 1, seed 3): на каждом кадре `world.ch`, `world.fg`, `world.bg`, `hud.ch`, `hud.fg`, `shake` и `view` совпадают. |
| `m4-look: frame builds fast enough` | Матч ботов на full HD: после 60 кадров разогрева 300 вызовов `draw` занимают в среднем не больше 8 мс. |
| `m4-look: cell is at least 14 px on full hd` | Новая камера, full HD, пары ног `(4, 120)` и `(236, 36)`, `(4, 36)` и `(236, 120)`, и точки `spawns` каждой арены: `follow` даёт `cellW >= 14`, и рамки обоих магов лежат в виде (допуск 0,01 wu). |
| `m4-look: camera shows part of arena when mages are close` | Арена 0, ноги магов `(110, 50 * ROW)` и `(130, 50 * ROW)`, full HD, первый `follow`: `cellW >= 20`, ширина вида `view.cols * CELL_WU.x <= 160`, обе рамки в виде. |
| `m4-look: camera follows smoothly` | Маги как в прошлом сценарии; камера стоит 120 кадров (`dt = 1/60`), вид в двух последних кадрах одинаковый. Второй маг сдвигается на +10 wu: после одного кадра центр вида сдвинулся вправо больше 0 и меньше 2,5 wu; через 60 кадров `view.x`, `view.y` в пределах 0,25 wu и `cellW` в пределах 0,1 px от первого `follow` новой камеры при новых ногах. |
| `m4-look: both mages stay in frame during a match` | Матч ботов 60 с на каждой арене (seed 1), `follow` каждый кадр на full HD: на каждом кадре обе рамки в виде, `cellW >= 14`, `view.x >= -0.01`, `view.x + (view.cols - 1) * CELL_WU.x <= 240.01`, `view.y + (view.rows - 1) * CELL_WU.y <= 120.01`. |
| `m4-look: mouse maps through camera` | Для вида из сценария «close» и вида всей арены: `toWorld(v, col * v.cellW, row * v.cellH)` и `toCell` дают обратные друг другу точки (допуск 1e-9) на 20 точках; `toWorld` центра экрана = центр вида. |
| `m4-look: frame is drawn through the camera` | Сцена, арена 0, маги как в «close», фаза `fight`, full HD: `frame.view.cellW >= 20`; в рамке каждого мага, переведённой `toCell(frame.view, …)`, не меньше 20 клеток `world` с цветом из `palettes[i].roles`. |
| `m4-look: hud does not zoom` | Две сцены, один и тот же `State`, кроме ног магов: в одном «close», в другом `spawns`. После 10 одинаковых кадров `view.cellW` отличается больше чем на 3 px, а `hud.ch` и `hud.fg` совпадают; строки `hud` содержат «ЖИЗНЬ» дважды и подписи обоих игроков; `hudCellW` = 16. |
| `m4-look: world is strict ascii` | Матч ботов по 20 с на каждой арене, включая интро и конец раунда: каждый 10-й кадр каждая клетка `world.ch` — один знак с кодом 0x20–0x7E. |
| `m4-look: mage sprite fits the camera box` | `SPRITE_W * CELL_WU.x <= MAGE_BOX.w`, `SPRITE_H * CELL_WU.y <= MAGE_BOX.h`, `SPRITE_W >= 8`, `SPRITE_H >= 10`; каждый кадр `mageFrame` для каждой позы и номеров 0..47 имеет `SPRITE_H` строк по `SPRITE_W` клеток, знаки непустых клеток — коды 0x21–0x7E. |
| `m4-look: mage has more animation frames` | Разных кадров (по знакам) среди номеров 0..47, `blink: false`: `idle` >= 4, `run` >= 8, `jump` и `fall` вместе >= 4, `hurt` >= 3, `dead` >= 8, а кадры 8, 9 и 47 одинаковые; `cast` с каждой формой >= 4; наборы кадров `cast` хотя бы трёх форм попарно разные. |
| `m4-look: backdrop has parallax layers` | Для каждой арены `backdropLayers` даёт не меньше трёх слоёв, глубины разные и в (0, 1). Каждый слой рисуется в пустой `Cells` вида всей арены при `t = 0` и в вид, сдвинутый на 20 столбцов (`x + 20 * CELL_WU.x`): слой занимает не меньше 3% клеток, и при сдвиге второй рисунок совпадает с первым, сдвинутым на `s` столбцов, на 90% непустых клеток, где `|s - 20 * depth| <= 1`. |
| `m4-look: each arena has its own look` | `arenaLook(i).sky` попарно разные для всех арен, как и `ground[0]`; все слои фона, нарисованные в один вид всей арены, у двух любых арен отличаются хотя бы в 25% клеток. |
| `m4-look: ground and walls have texture` | Кадр сцены на каждой арене (маги на `spawns`, фаза `fight`): клетки тел платформ шириной от 8 wu (без верхней строки, вне рамок магов) содержат не меньше 4 разных знаков и 2 разных цветов; знаки верхней строки не совпадают с самым частым знаком тела; на арене с колонной клетки колонны содержат не меньше 2 разных знаков. |
| `m4-look: spells and lava cast light` | Две сцены, одинаковое состояние арены 0 в фазе `fight`, маги на `spawns`; во второй в воздухе в точке (120, 40) огненный снаряд в `s.projectiles`: в квадрате 7 × 7 клеток вокруг клетки снаряда, кроме неё самой, не меньше 10 клеток отличаются знаком или цветом. Лава: состояние с `lavaY = 100` против `lavaY = 200`: в трёх строках над строкой поверхности лавы не меньше 30% клеток отличаются. |
| `m4-look: hit effects are bigger` | Две сцены, маги на `spawns` арены 0 (вид всей арены); первая `Fx` получает `{ type: 'hit', mage: 1, damage: 20, element: 'fire', x: 120, y: 60 }`. Через 9 кадров по 1/60 с не меньше 60 клеток `world` отличаются от второй сцены, их охватывающий прямоугольник не уже 12 столбцов и не ниже 6 строк. |

## Чего нет в вехе

Изменения правил, баланса, размера арены в wu, сервера и протокола; новые пакеты; WebGL и шейдеры; звук; новые арены;
меню и конструктор (они остаются DOM-страницами, как сейчас); разделённый экран; камера, которая теряет соперника.

## Вне приёмки (принятый риск)

- **Рисование на canvas.** Судья видит только буфер `Frame`. Перенос на canvas (размер шрифта, атлас знаков, тряска,
  HUD поверх мира) проверяет e2e в CI на PR вехи (`main.ts` меняется, `ci.yml` его запускает) и глаз Никиты.
  Риск: срез может сломать сам вывод на экран, и судья этого не увидит.
- **60 кадров в браузере.** Сценарий меряет сборку кадра в Node, не рисование. Клеток в кадре не больше 134 × 44
  (сейчас 240 × 70), поэтому `drawImage` за кадр меньше, чем сейчас. Риск: медленный ноутбук; проверка глазом на PR.
- **Красота.** Насколько картинка «симпатичнее», решает Никита на PR вехи. Сценарии проверяют только измеримое.

## Вопросы Никите (цикл тем временем делает остальное)

1. Маг станет около 9–10 × 11 знаков вместо 16 × 20 (GDD «Маг»): размер на экране почти тот же, знаки крупнее.
   Иначе «знак не меньше 14 px» и «оба мага всегда в кадре» не сходятся: маги стоят на старте в 184 wu друг от друга,
   а 16 знаков на мага при знаке 14 px дают кадр шире экрана. Если нужен маг крупнее, скажи, чем жертвуем.
2. «Удар» в списке анимаций понят как получение удара (GDD: «получение урона 3»). Если нужен отдельный кадр нанесения
   удара, это новый каст, скажи.

## Decisions of the loop

`product.md` не называет их прямо; `decisions: loop`, поэтому срез выбрал простейшее, и всё обратимо. Никита может
поправить записью в `product.md`.

- Масштаб 1,8 wu на столбец: вся арена тогда влезает в 1920 px при знаке 14,4 px. Так «знак не меньше 14 px» и «оба
  всегда в кадре» выполняются одновременно на любом расстоянии магов; приближение камеры меняет размер знака в px,
  а не wu на знак, поэтому маг и платформы не меняют пропорции.
- Максимальное приближение 24 px на знак: вид тогда 80 столбцов (144 wu), больше половины арены, и бой виден.
- Запас рамки 24 wu по x и 16 wu по y: видно, куда маг летит и где стоит соперник.
- Сглаживание с постоянной 0,15 с и мгновенный сдвиг, если маг выходит из кадра: рывок и смена раунда не теряют мага.
- Лишнее место по вертикали уходит наверх, под HUD: лава внизу всегда у края экрана.
- HUD отдельным слоем в 120 столбцов: текст не прыгает при приближении, русский текст не попадает в мир.
- Кадр строится в `Cells` без DOM: только так приёмка в Node видит камеру, слои, свет и анимацию.
- Тряска возвращается в `frame.shake` и считается от зерна сцены: кадры детерминированы.
- «Удар» = анимация получения удара (3 кадра), как в GDD.
- Арены остаются три, облик каждой задаёт `arenaLook`; новых арен веха не добавляет.
- Скорость меряется сборкой кадра в Node (8 мс): браузера у судьи нет.
