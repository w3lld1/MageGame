# Plan: m4-look — движок ASCII, крупная картинка и камера

**Source PRD**: `.claude/prds/m4-look.prd.md`
**Selected Milestone**: m4-look (вся веха)
**Complexity**: Large

## Summary

Веха идёт десятью срезами `build`, по одному на задачу PRD («Задачи»), в том же порядке, кроме двух последних:
`hit-fx` идёт раньше `light` (почему, в «Рисках»). Сначала кадр становится данными (`Cells`, `Frame`), потом
появляется камера, сцена рисует через неё, HUD уходит в свой слой. Потом маг, фон, облик арен, попадания и свет.
Каждый срез укладывается в `diffLines` (300 строк кода, тесты не в счёт; судья считает `--no-renames`, поэтому
перенос кода из файла в файл стоит вдвое: добавлено + удалено) и делает зелёным хотя бы один из 18 сценариев
`tests/acceptance/m4-look.test.ts`, красный на базе среза. `src/rules/`, `src/server/` и `package.json` не
меняются.

## Задачи по порядку

| # | id | Задача PRD | Зелёные сценарии (все с префиксом `m4-look: `) | Код, строк (добавлено + удалено) |
|---|---|---|---|---|
| 1 | `m4-look-cells` | 1 cells-frame | `frame builds in node`, `frame is deterministic`, `frame builds fast enough` | ~260 |
| 2 | `m4-look-camera` | 2 camera | `cell is at least 14 px on full hd`, `camera shows part of arena when mages are close`, `camera follows smoothly`, `both mages stay in frame during a match`, `mouse maps through camera` | ~130 |
| 3 | `m4-look-scene` | 3 scene-through-camera | `frame is drawn through the camera` | ~230 |
| 4 | `m4-look-hud` | 4 hud-layer | `hud does not zoom`, `world is strict ascii` | ~150 |
| 5 | `m4-look-sprite` | 5 sprite-scale | `mage sprite fits the camera box` | ~220 |
| 6 | `m4-look-frames` | 6 sprite-frames | `mage has more animation frames` | ~200 |
| 7 | `m4-look-backdrop` | 7 backdrop-layers | `backdrop has parallax layers` | ~170 |
| 8 | `m4-look-arenas` | 8 arena-looks | `each arena has its own look`, `ground and walls have texture` | ~150 |
| 9 | `m4-look-hits` | 10 hit-fx | `hit effects are bigger` | ~60 |
| 10 | `m4-look-light` | 9 light | `spells and lava cast light` | ~90 |

## Patterns to Mirror

| Category | Source | Pattern |
|---|---|---|
| Naming | `src/client/grid.ts:11` (`Grid`), `src/client/fx.ts` (`Fx`) | класс на буфер или состояние, остальное — функции модуля; константы в `UPPER_CASE` с JSDoc-строкой |
| Determinism | `src/client/fx.ts:58-63` (`seed`, `rand()`) | своё зерно и LCG в объекте; `Math.random` в `scene.ts`, `fx.ts`, `cells.ts`, `camera.ts`, `backdrop.ts`, `sprites.ts` нет |
| Procedural art | `src/client/scene.ts:82-91` (руины), `src/client/sprites.ts:24-80` (части мага) | узор из формулы от координат (`(x * 7 + y) % 5`), спрайт из частей, а не кадр целиком |
| Light | `src/client/grid.ts:95-101` (`addLight`), `grid.ts:137-146` (рампа в `present`) | свет копится в `Float32Array`, знак плотности из `' .:-=+*#%@'` только при выводе (теперь в `Cells.resolve`) |
| Errors / logging | `src/client/audio.ts:51` | в норме логов нет; только `console.warn('Glyph: …')` там, где отказывает браузер |
| Tests | `tests/sprites.test.ts`, `tests/interp.test.ts` | Vitest, `describe`/`it`, чистые функции без DOM |

## Files to Change

| File | Action | Задача |
|---|---|---|
| `src/client/cells.ts` | CREATE | 1: буфер `Cells` (из `Grid`) + `resolve`; 10: свет вокруг источника |
| `src/client/grid.ts` | UPDATE | 1: только canvas, рисует `Frame`; 3: размер из `view`; 4: HUD поверх мира |
| `src/client/scene.ts` | UPDATE | 1: `Scene(fx)`, `draw(…, screen, …): Frame`; 3: камера и `toCell`; 4: HUD в `frame.hud`; 6: форма каста; 7: слои фона; 8: фактура; 10: свет |
| `src/client/camera.ts` | CREATE | 2 |
| `src/client/fx.ts` | UPDATE | 3: без `row()` и `GRID`; 9: крупнее попадания |
| `src/client/input.ts` | UPDATE | 3: прицел через `toWorld` |
| `src/client/main.ts` | UPDATE | 1: `new Scene(fx)`, размер окна в `draw`, `grid.present(frame)`; 3: вид в `input` |
| `src/client/sprites.ts` | UPDATE | 5: маг 10 × 11; 6: кадры, `form` |
| `src/client/backdrop.ts` | CREATE | 7: слои и `arenaLook`-заглушка; 8: облик каждой арены |
| `design/gdd/game-concept.md` | UPDATE | 3: раздел «Screen and Graphics» (не код, в лимит не входит) |
| `tests/cells.test.ts`, `tests/camera.test.ts`, `tests/backdrop.test.ts` | CREATE | юнит-тесты задач 1, 2, 7 |
| `tests/sprites.test.ts` | UPDATE | 5, 6: новые размеры и кадры |

Не меняются: PRD, `tests/acceptance/`, `src/rules/`, `src/server/`, `package.json`, `CLAUDE.md`, `.github/`.

## Tasks

### Task 1: `m4-look-cells` — кадр как данные

- **Action**:
  - `src/client/cells.ts`: класс `Cells` по интерфейсу PRD. Поля `ch`, `fg`, `bg`, `light`, `lightColor` и методы
    `clear`, `put`, `text`, `textSolid`, `setBg`, `addLight` переезжают из `Grid` как есть. `resolve()` делает то, что
    сейчас делает цикл `present` (`grid.ts:137-146`): пустая клетка со светом > 0,06 или клетка со светом > 1,4
    получает знак рампы и цвет света. Повторный `resolve` без нового света ничего не меняет.
  - `src/client/scene.ts`: `export const HUD_COLS = 120`, `export interface Frame`. `constructor(fx)`, сцена держит
    `world: Cells` (пока `GRID.cols × GRID.rows`) и `hud: Cells` (`HUD_COLS × floor(screen.h / (hudCellW * 1.72))`,
    пересоздаётся при смене размера, пока пустой). `draw(s, dt, screen, labels, palettes, showAim, paused)` рисует как
    сейчас в `world`, зовёт `world.resolve()` и возвращает `{ view, world, hud, hudCellW: screen.w / HUD_COLS, shake }`.
    `view` = вся арена в старом масштабе: `x: 0, y: 0, cols: 240, rows: 70, cellW = min(screen.w / 240, screen.h /
    (70 * 1.72))`, `cellH = cellW * 1.72`.
  - `Math.random` уходит из сцены (`scene.ts:124` тряска, `:208` искры блоков, `:316` мигание): зерно сцены и LCG,
    как `Fx.rand`. `shake = { x: (r() - 0.5) * sh, y: (r() - 0.5) * sh * 0.5 }`.
  - `src/client/grid.ts`: без буфера; `present(frame, background)` рисует `frame.world` с тряской `frame.shake`,
    `fit` берёт `cols`/`rows` из кадра (canvas меняет размер, когда они меняются). `GRID`, `CELL_ASPECT` пока остаются.
  - `src/client/main.ts`: `new Scene(fx)`; в цикле `const frame = scene.draw(shown, dt, { w: innerWidth, h:
    innerHeight }, …)`, затем `grid.present(frame, BG)`; `BG` экспортировать из `scene.ts` или держать в `main.ts`.
- **Unit tests** (`tests/cells.test.ts`): `put` за краем ничего не пишет; `text` пропускает пробелы; `resolve` даёт
  знак рампы в пустой освещённой клетке и не трогает знак при слабом свете.
- **Green**: `frame builds in node`, `frame is deterministic`, `frame builds fast enough`.
- **Size**: перенос буфера ~90 строк стоит ~180 (добавлено в `cells.ts` + удалено в `grid.ts`), сцена ~50, `main.ts`
  ~15. Если выходит за 300: `textSolid` и `setBg` переносить без правок, `present` не переписывать сверх замены
  источника буфера.
- **Validate**: `npm run build && npm test && npm run lint && npm run acceptance`.

### Task 2: `m4-look-camera` — камера

- **Action** в `src/client/camera.ts` строго по интерфейсу и правилам PRD («Камера», «Края», «Плавность», «Оба в
  кадре всегда»):
  - `CELL_WU = { x: 1.8, y: 1.8 * 12 / 7 }`, `CELL_ASPECT = 1.72`, `CELL_PX_MAX = 24`, `MAGE_BOX = { w: 18, h: 36 }`.
  - `target(mages, screen)`: рамка = объединение `MAGE_BOX` магов, обрезанных ареной `0..ARENA.w × 0..ARENA.h`, плюс
    24 wu по x и 16 wu по y, снова обрезанная ареной. `cellW = min(CELL_PX_MAX, screen.w / (boxW / CELL_WU.x),
    screen.h / (boxH / CELL_WU.y) / CELL_ASPECT)`, но не меньше знака всей арены (`screen.w / (ARENA.w / CELL_WU.x)`,
    если вся арена по высоте тоже влезает). Центр = центр рамки.
  - `place(center, cellW, screen)`: ширина вида в wu `screen.w / cellW * CELL_WU.x`; `x` зажат в `0 .. ARENA.w - ширина`;
    если вид шире арены, арена по центру (`x = (ARENA.w - ширина) / 2`). По y низ вида не ниже `ARENA.h`; если вид
    выше арены, лишнее сверху (`y = ARENA.h - высота`). `cols = ceil(screen.w / cellW)`, `rows = ceil(screen.h /
    cellH)`.
  - `follow`: первый вызов (`cam.view === null`) — сразу цель. Иначе центр и `cellW` идут к цели с `k = 1 - exp(-dt /
    0.15)`, при разнице < 0,05 wu и 0,05 px встают в цель. Потом проверка «оба в кадре»: если рамка мага вне вида,
    сдвиг, а если не влезает и сдвигом — `cellW` уменьшается до вмещающего (не ниже знака всей арены). Хранить в
    `Camera` центр и `cellW` можно приватно (`view` — только результат), интерфейс `{ view: View | null }` не ломать.
  - `toCell(v, x, y) = { col: (x - v.x) / CELL_WU.x, row: (y - v.y) / CELL_WU.y }`; `toWorld(v, px, py) = { x: v.x +
    px / v.cellW * CELL_WU.x, y: v.y + py / v.cellH * CELL_WU.y }`.
  - Сцена камеру пока не зовёт.
- **Unit tests** (`tests/camera.test.ts`): вид очень широкого экрана (4000 × 600) — арена по центру; маги за краем
  арены (`x = -5`) — рамка обрезана, `view.x >= 0`; рывок мага на 100 wu за кадр — оба в кадре в том же кадре.
- **Green**: `cell is at least 14 px on full hd`, `camera shows part of arena when mages are close`, `camera follows
  smoothly`, `both mages stay in frame during a match`, `mouse maps through camera`.
- **Validate**: как в Task 1.

### Task 3: `m4-look-scene` — сцена через камеру

- **Action**:
  - `scene.ts`: сцена держит `newCamera()`; в `draw` `view = follow(cam, s.mages, screen, dt)`, `world` = `Cells(view.cols,
    view.rows)` (пересоздаётся при смене размера). Два помощника `cx(x) = toCell(view, x, 0).col`, `cy(y) =
    toCell(view, 0, y).row` заменяют `row(y)` и голые `x` во всех местах (`grep -n "row(\|GRID" src/client/scene.ts`):
    платформы, лава, блоки, зоны, следы, лучи, снаряды, щиты, маги (`left = cx(x) - SPRITE_W / 2`, `top = cy(y) -
    SPRITE_H`), прицел, частицы, тексты. Ширины в wu переводить делением на `CELL_WU.x`.
  - Звёзды и руины пока рисуются в клетках вида без параллакса (их заменит Task 7). HUD пока в `world` по столбцам
    `view.cols` вместо `GRID.cols`.
  - `fx.ts`: удалить `row()` и `import { GRID }`.
  - `grid.ts`: удалить `GRID`; размер canvas = `frame.view.cols × cellW`, `rows × cellH` (CSS px), атлас по `cellW` из
    кадра. `CELL_ASPECT` берётся из `camera.ts`.
  - `input.ts`: `player1(view: View)` → `toWorld(view, mouse.x, mouse.y)`; `main.ts` передаёт последний `frame.view`.
  - `design/gdd/game-concept.md`, «Screen and Graphics»: знак 1,8 wu, камера, HUD 120 столбцов, маг ~10 × 11.
- **Unit tests**: если в `tests/` что-то зовёт `row()` или `GRID`, перевести на `camera.ts`.
- **Green**: `frame is drawn through the camera`.
- **Size**: ~120 строк `scene.ts`, ~40 `grid.ts`, ~20 `input.ts` + `main.ts`, ~10 `fx.ts`. Если выходит за 300:
  перенести правку `input.ts` (и последнее использование `GRID` в нём) в Task 4; сценарий зеленеет без неё.
- **Validate**: как в Task 1; `npm run dev` глазом, если есть браузер.

### Task 4: `m4-look-hud` — HUD отдельным слоем

- **Action**:
  - `scene.ts`: `hud()`, `banner()`, `box()` (пауза) пишут в `this.hud` (`HUD_COLS` столбцов) вместо `world`;
    `GRID.cols` → `HUD_COLS`. Одна сторона не шире 58 столбцов: полоса жизни ≤ 45, слоты заклинаний переложить так,
    чтобы `4 × шаг` ≤ 58 (сейчас шаг 18 = 72 столбца; например шаг 14 или слоты в две строки). Тексты урона
    (`fx.texts`, ASCII) остаются в `world`; русские тексты fx (`ОТРАЖЕНО` и др.) идут в `hud` через перевод
    `toCell` → столбец HUD (`col * view.cellW / hudCellW`) или заменяются на ASCII.
  - `grid.ts`: после мира рисует `frame.hud` поверх, свой атлас размера `hudCellW`, без тряски.
- **Green**: `hud does not zoom`, `world is strict ascii`.
- **Validate**: как в Task 1; `grep -nP "[^\x00-\x7F]" src/client/scene.ts src/client/fx.ts` — русский только в
  строках, которые идут в `hud`.

### Task 5: `m4-look-sprite` — маг под рамку

- **Action**: `sprites.ts`: `SPRITE_W = 10`, `SPRITE_H = 11` (`10 × 1,8 = 18 ≤ 18`, `11 × 3,086 = 33,9 ≤ 36`).
  Перерисовать части (`HAT_*`, `HEADS`, `TORSOS`, `SKIRTS`, `LEGS`, `CLOAKS`, `collapse`) под 10 × 11, те же позы и
  роли. `mageFrame` принимает `form?` и пока игнорирует его. Каждый кадр 0..47 каждой позы — ровно `SPRITE_H` строк
  по `SPRITE_W` клеток (дополнять `null`), знаки 0x21–0x7E. `staffChars` и точка руки в `scene.ts` — под новый
  размер.
- **Unit tests**: `tests/sprites.test.ts` под новые размеры.
- **Green**: `mage sprite fits the camera box`.
- **Size**: замена таблиц частей стоит удалено + добавлено (~100 + ~100). Если выходит за 300: оставить `CLOAKS`
  и `HEADS` с подрезкой строк функцией, а не перерисовкой.
- **Validate**: как в Task 1.

### Task 6: `m4-look-frames` — кадры анимации

- **Action**: по правилу PRD «Маг», из частей, не кадрами целиком: стойка 4 кадра (дыхание, кончик шляпы), бег 8
  (`LEGS.run` уже 8), прыжок + падение 4 (по 2), удар 3 (`hurt` × 3 варианта торса/головы), смерть 8 (кадр
  `min(frame, 8)` → номера 0–7 разные, с 8 один и тот же), каст 4 на форму: у каждой формы своя накладка рук и
  свечения (`projectile` — толчок вперёд, `beam` — обе руки вперёд, `zone` — руки вниз, `block` — ладонь стеной,
  `shield` — руки крестом), фаза = `frame % 4`. `scene.ts` передаёт `form` текущего или последнего каста мага (из
  состояния мага; если формы нет — `undefined`, базовый каст).
- **Unit tests**: `tests/sprites.test.ts`: смерть 8 разных и потом стоп; каст двух форм различается.
- **Green**: `mage has more animation frames`.
- **Validate**: как в Task 1.

### Task 7: `m4-look-backdrop` — слои фона с параллаксом

- **Action**:
  - `src/client/backdrop.ts`: `ArenaLook`, `BackdropLayer`. `arenaLook(arena)` пока одна и та же для всех арен
    (нынешние цвета: небо `BG`, звёзды, руины, `#4a5163`/`#b8c0d0`), индекс вне арен → первая. Облик по аренам —
    Task 8; так сценарий `each arena has its own look` остаётся красным до неё.
  - `backdropLayers(arena)`: 3 слоя, глубины 0,15 / 0,35 / 0,6. Слой рисует клетку `(col, row)` по мировой точке
    `xw = view.x * depth + col * CELL_WU.x`, `yw = view.y * depth + row * CELL_WU.y`: узор — формула от `xw, yw`
    (звёзды по хешу клетки мира, горы/башни по `sin(xw)`, руины), как сейчас руины. Каждый слой занимает ≥ 3% клеток
    вида всей арены; вместе ≥ 30% (нужно для Task 8: фоны арен должны различаться в ≥ 25% клеток). Мерцание от `t`
    меняет только цвет или знак пары `.`/`+`, не место.
  - `scene.ts`: небо = `bg` клеток вида не трогаем (фон canvas), слои рисуются вместо `stars`/`ruins`; поля и цикл
    в конструкторе удаляются.
- **Unit tests** (`tests/backdrop.test.ts`): слой при `t = 0` детерминирован; неизвестный индекс арены не бросает.
- **Green**: `backdrop has parallax layers`.
- **Validate**: как в Task 1.

### Task 8: `m4-look-arenas` — облик арен и фактура

- **Action**:
  - `backdrop.ts`: `arenaLook` по арене (`ARENAS.length` = 3): своё `sky`, `far`, `ground` (≥ 2 оттенка, `ground[0]`
    у всех разный), `edge`, `wall`. Детали дальних слоёв от арены (другая формула или зерно силуэтов: башни, скалы,
    кристаллы) и цвета `far`, так что фоны двух любых арен в виде всей арены различаются ≥ 25% клеток по знаку или
    цвету. `main.ts`/`grid.ts`: фон canvas = `arenaLook(state.arena).sky` (через `frame`, например `frame.sky`, или
    `bg` клеток — без изменения интерфейса `Frame` достаточно `bg` пустых клеток).
  - `scene.ts`, платформы: верхняя строка — знаки края (`=`, `[`, `]`, `_`) цветом `edge`; тело ≥ 4 разных знака
    (`#`, `%`, `:`, `.`, `o` по формуле от мировой клетки) и ≥ 2 цвета `ground` по глубине; самый частый знак тела не
    встречается в верхней строке. Колонны (`p.w < 8`): края `|` и фактура `=`/`#` цветами `wall`.
- **Green**: `each arena has its own look`, `ground and walls have texture`.
- **Validate**: как в Task 1.

### Task 9: `m4-look-hits` — крупнее попадания

- **Action**: `fx.ts`, `case 'hit'`: к искрам (`spark`, скорость выше: ~110 wu/с, `n` до 60) добавить вспышку — кольцо
  частиц со знаком (`*`, `+`, `'`) радиусом, который за 0,15 с вырастает до ~12 wu, и пару частиц тепла в центре. Через
  9 кадров удар 20 урона меняет ≥ 60 клеток вида всей арены в прямоугольнике ≥ 12 столбцов × 6 строк (12 × 1,8 =
  21,6 wu, 6 × 3,086 = 18,5 wu). Тряска как есть. Все числа из `Fx.rand`.
- **Unit tests**: в `tests/` (новый `tests/fx.test.ts`, если нет): удар 20 урона даёт больше частиц, чем удар 2.
- **Green**: `hit effects are bigger`.
- **Validate**: как в Task 1.

### Task 10: `m4-look-light` — свет заклинаний и лавы

- **Action**:
  - `cells.ts`: `addGlow(x, y, radius, amount, color)` (или цикл в сцене) — свет по кругу с затуханием, в клетках
    (по x радиус умножать на `CELL_ASPECT`, чтобы круг был круглым).
  - `scene.ts`: снаряды светят радиусом ~3 клетки (огонь ≥ 10 клеток из квадрата 7 × 7 меняются знаком или цветом),
    лучи вдоль линии, взрывы, зоны (`fuse` и активная), лава — свет на 3–4 строки над поверхностью почти по всей
    ширине (≥ 30% клеток трёх строк над лавой меняются; сейчас ~25% одной строки). `resolve` смешивает цвет клетки со
    знаком к цвету света (новое правило «клетка со знаком меняет цвет»), пустые получают знак рампы.
- **Unit tests** (`tests/cells.test.ts`): `addGlow` ослабевает с расстоянием; цвет занятой клетки смешивается.
- **Green**: `spells and lava cast light`.
- **Validate**: как в Task 1; `frame builds fast enough` должен остаться зелёным (свет по кругу — только для
  источников, не для каждой частицы).

## Validation

```bash
npm ci
npm run build
npm test
npm run lint
npm run acceptance   # reports/acceptance.xml: m1-room, m2-server, m4-look (m3-client once it is on main)
```

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Свет (Task 10) делает `hit effects are bigger` зелёным раньше Task «hits» (частицы тепла попадания светят шире), и срез hits не зеленит ничего — discard | Medium | порядок PRD 9 → 10 поменян: `m4-look-hits` идёт до `m4-look-light`; свет зеленит свой сценарий независимо |
| Task 7 делает `each arena has its own look` зелёным, и Task 8 зеленит только фактуру | Low | `arenaLook` в Task 7 — одна заглушка на все арены; если сценарий всё же позеленел, у Task 8 остаётся `ground and walls have texture` (сейчас тело платформы: 3 знака, 1 цвет) |
| Перенос кода стоит вдвое (`--no-renames`), Tasks 1, 3, 5 близки к 300 | Medium | в каждой задаче названо, что перенести дальше; если всё же больше — `blocked: too large, split as …` |
| Сборка кадра медленнее 8 мс после света и слоёв | Low | клеток вида ≤ 134 × 44; свет по кругу только для источников; слои — формула на клетку без аллокаций |
| HUD шире 58 столбцов на сторону (слоты сейчас 72) | Medium | Task 4 перекладывает слоты; сценарий `hud does not zoom` проверяет совпадение HUD, сторона — правило PRD, ревьюер смотрит |
| Рисование на canvas сломано, а судья видит только `Frame` | Medium | PRD «Вне приёмки»: e2e в CI на PR вехи и глаз Никиты; срезы 1, 3, 4 смотрят `npm run dev`, где есть браузер |
| `tests/sprites.test.ts` и другие юнит-тесты держат старые 16 × 20 и `GRID` | High | правятся в тех же срезах (тесты не в лимите) |

## Acceptance

- [ ] Задачи 1–10 закончены по порядку
- [ ] Все 18 сценариев `tests/acceptance/m4-look.test.ts` зелёные, сценарии m1, m2, m3 не покраснели
- [ ] В `scene.ts`, `fx.ts`, `cells.ts`, `camera.ts`, `backdrop.ts`, `sprites.ts` нет `Math.random` и DOM
- [ ] Раздел GDD «Screen and Graphics» описывает новую сетку, камеру и мага
