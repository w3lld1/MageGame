# Plan: m3-client — клиент играет через сервер комнат

**Source PRD**: `.claude/prds/m3-client.prd.md`
**Selected Milestone**: m3-client (вся веха)
**Complexity**: Medium

## Summary

Клиент уходит с PeerJS на сервер комнат из m2. Работа идёт пятью срезами: четыре `build`, потом один `deps`. Первый
срез учит предсказание любому месту. Второй дописывает в `src/client/net.ts` WebSocket-сессию рядом со старым кодом
PeerJS, так что `main.ts` пока не ломается. Третий переводит `main.ts` и `tests/e2e/online.e2e.cjs` на сессию. Четвёртый
доделывает экраны (выход соперника, итоги без реванша) и удаляет PeerJS из `src/`. Пятый (`deps`) убирает пакеты
`peerjs` и `peer`. Каждый `build` укладывается в `diffLines` (300 строк кода, тесты не в счёт; `tests/e2e/*.cjs`
считается кодом) и делает зелёным хотя бы один из 14 сценариев `tests/acceptance/m3-client.test.ts`. Сервер
(`src/server/`) не меняется.

## Задачи по порядку

| # | id | Вид | Зелёные сценарии | Код, строк (добавлено + удалено) |
|---|---|---|---|---|
| 1 | `predict-seat` | `build` | `prediction follows own seat` | ~50 |
| 2 | `ws-session` | `build` | 11 сценариев сессии и адреса (ниже) | ~150 |
| 3 | `client-online` | `build` | `e2e uses local room server` | ~240 |
| 4 | `peer-removal` | `build` | `client does not use peerjs` | ~170 |
| 5 | `drop-peer-packages` | `deps` | нет (сценарии как на базе) | только `package.json`, `package-lock.json` |

## Patterns to Mirror

| Category | Source | Pattern |
|---|---|---|
| Naming | `src/client/net.ts:121` (`hostRoom`), `src/server/server.ts` (`startServer`) | функция-фабрика возвращает объект с методами и колбэками `onX(cb)`, без классов (кроме `RoomRefused`, его требует PRD) |
| Errors | `src/client/net.ts:44-52` (`wrap`, `drop`) | обрыв связи сообщается один раз через флаг `closed`; свой `close()` колбэк не зовёт |
| Untrusted data | `src/client/net.ts:72` (`isSnapshot`), `src/rules/clean.ts` (`cleanSeq`, `cleanBuild`) | всё от сервера приходит как `unknown`, мусор отбрасывается молча, исключения наружу не летят |
| Test-only switches | `src/client/net.ts:41` (`VITE_NET_DELAY`), `main.ts:499` (`__glyph`) | флаги только из `import.meta.env`, в обычной сборке их нет |
| Logging | `main.ts` (`console.warn('Glyph: …')`) | только предупреждения с префиксом `Glyph:`, логов в норме нет |
| Tests | `tests/prediction.test.ts`, `tests/predict.test.ts` | Vitest, `describe`/`it`, `PRESETS`, состояние в бою через `ROUND.introTime / DT` шагов |

## Files to Change

| File | Action | Задача |
|---|---|---|
| `src/client/prediction.ts` | UPDATE | 1: `predict`, `unconfirmed` переезжают сюда, место `seat` в `Prediction` |
| `tests/predict.test.ts`, `tests/prediction.test.ts` | UPDATE | 1: импорт из `prediction.ts`, место 0 и 1 |
| `src/client/net.ts` | UPDATE | 2: сессия WebSocket; 4: удалить PeerJS |
| `tests/net.test.ts` | CREATE | 2: юнит-тесты краёв сессии |
| `src/client/main.ts` | UPDATE | 2: одна строка (имя старой функции); 3: онлайн через сессию; 4: экраны |
| `tests/e2e/online.e2e.cjs` | UPDATE | 3: сервер комнат вместо брокера PeerJS |
| `tests/room.test.ts` | UPDATE | 4: без `newRoomCode` из `net.ts` |
| `package.json`, `package-lock.json` | UPDATE | 5 (`deps`): убрать `peerjs`, `peer` |

Не меняются: PRD, `tests/acceptance/`, `src/server/`, `CLAUDE.md`, `.github/` (защищённые пути, см. «Риски»).

## Tasks

### Task 1: `predict-seat` (`build`) — предсказание своего места

- **Action**:
  - Перенести `predict` и `unconfirmed` из `net.ts` в `prediction.ts`. `predict(auth, unacked, seat)`: соперник стоит
    (`{ ...NO_INPUT, cast: [false, false, false, false] }`), ввод идёт в `[ввод, стоит]` для места 0 и в
    `[стоит, ввод]` для места 1. `prediction.ts` больше не импортирует `net.ts`: модуль грузится без PeerJS.
  - `Prediction` получает поле `seat: Seat` (`import type { Seat } from '../server/room.ts'`, именно `import type`,
    иначе сценарий `client takes only protocol from server` красный). `newPrediction(seat = 1)`.
  - `localInput`, `snapshot`, `ownMage` берут `p.seat` вместо `mages[1]` и `[hostIdle, input]`.
  - `net.ts` больше не экспортирует `predict`/`unconfirmed`; `main.ts` их и так не зовёт (берёт `localInput` и др. из
    `prediction.ts`), там правок нет: `newPrediction()` по умолчанию место 1, как сейчас у гостя.
- **Unit tests**: `tests/predict.test.ts` импортирует из `prediction.ts` и зовёт `predict(..., 1)`; новый случай: место
  0 двигает `mages[0]`, `mages[1]` стоит. `tests/prediction.test.ts`: `newPrediction(0)` + `ownMage` отдаёт мага места 0.
- **Green**: `m3-client: prediction follows own seat`.
- **Validate**: `npm run build && npm test && npm run lint && npm run acceptance`.

### Task 2: `ws-session` (`build`) — сессия WebSocket в `net.ts`

- **Action** (код по интерфейсу PRD, раздел «Интерфейс»; старый код PeerJS пока остаётся):
  - `import { PROTOCOL as SERVER_PROTOCOL, type Refusal } from '../server/protocol.ts'` и
    `import type { Seat } from '../server/room.ts'`. Старый `PROTOCOL = 3` остаётся до задачи 4 (его зовёт `main.ts`).
  - `DEFAULT_SERVER_PORT = 8787`; `serverUrl(configured, page)`: `configured` с `ws://`/`wss://` — как есть; иначе
    `${page.protocol === 'https:' ? 'wss' : 'ws'}://${page.hostname}:8787`.
  - `class RoomRefused extends Error { constructor(readonly error: Refusal | 'unreachable', message: string) }`.
    Текст `unreachable`: «Сервер комнат недоступен».
  - Общая `open(url, hello, options)`: глобальный `WebSocket` (есть в Node 22 и в браузере, `ws` не нужен);
    таймер `timeoutMs ?? 10_000` на всё до ответа `seat`; `error`/`close` до `seat` или таймер → `reject(new
    RoomRefused('unreachable', …))` и `ws.close()`; `open` → отправить `hello` (`create` или `join` с
    `v: SERVER_PROTOCOL`); `refused` до `seat` → `reject(new RoomRefused(msg.error, msg.message))`; `seat` → resolve
    сессии с `code` и `seat` из сообщения. Разбор сообщения в `try`: не JSON, не объект — отбросить.
  - Сессия: `seat` — геттер переменной; `send(seq, input)` шлёт `{ t: 'in', v, seq, input }` только при
    `readyState === OPEN`, с задержкой `VITE_NET_DELAY`, как сейчас `wrap`. Сообщения после `seat`: `snap`, который
    прошёл `isSnapshot`, → `onSnap({ state, events, ack: cleanSeq(ack) })`; `left` → `seat = msg.seat`, затем
    `onLeft({ seat, status })`; `refused` (`expired`) и событие `close` → `onClose(reason)` один раз (флаг
    `closed`); свой `close()` ставит флаг до `ws.close()`.
  - `createRoom(url, build, arena, options)` и `joinRoom(url, code, build, options)` через `open`. Имя `joinRoom` уже
    занято PeerJS-версией: переименовать её в `joinPeerRoom` и поправить один вызов в `main.ts` (`joinFromUrl`).
  - `isSnapshot` остаётся экспортом (его зовут `tests/arenas.test.ts`, `tests/rules-more.test.ts`).
- **Mirror**: `wrap` (флаг `closed`, `onClose` один раз), `isSnapshot` для проверки формы.
- **Unit tests** (`tests/net.test.ts`): `serverUrl('ws://x:1', https-страница)` = как есть; `send` после `close()` не
  бросает; `close()` дважды не бросает. Остальное покрывает приёмка против настоящего сервера.
- **Green**: `server address from build variable`, `create room on local server`, `join room on local server`,
  `refusal rejects with server text`, `unreachable server rejects`, `inputs reach server and come back as ack`,
  `opponent leave is reported`, `seat moves when creator leaves`, `lost server is reported once`,
  `bad snapshots are dropped`, `client takes only protocol from server` (11, все с префиксом `m3-client: `).
- **Validate**: как в Task 1.

### Task 3: `client-online` (`build`) — `main.ts` и e2e через сервер комнат

- **Action** в `main.ts`:
  - `Net` = `{ session: Session; pred: Prediction }`. Удалить роль хозяина: `REMOTE_STALE_MS`, `remoteInput`, `attach`
    с разбором `hello`/`start`/`in`, отправку `snap` в `tick`, ветку `b.net` в `inputs()`.
  - Адрес: `const SERVER = serverUrl(import.meta.env.VITE_ROOM_SERVER, location)`.
  - `showOnline()`: `createRoom(SERVER, pickBuild(prefs.p1), chooseArena())`; пока ждёт — статус «Открываю
    комнату…»; после `seat` — ссылка `roomUrl(session.code)` в `#url` и статус «Комната открыта. Жду соперника…»
    (e2e ждёт слово «Жду» в `#status`). «Назад» закрывает сессию (или промис, если он ещё не пришёл). Текст про
    связь «напрямую между браузерами» убрать.
  - `joinFromUrl(code)`: `joinRoom(SERVER, code, pickBuild(prefs.p1))`; отказ → `showMessage('Сервер комнат
    недоступен' или 'Не удалось войти в комнату', e.message)` (заголовок по `e.error === 'unreachable'`).
  - `follow(session)`: общий для обоих игроков. `onSnap`: первый снимок (или снимок новой схватки) запускает
    `startBattle('online', builds, net, state.arena)`, где `builds[i] = cleanBuild(state.mages[i].build) ??
    PRESETS[0]`, `net.pred = newPrediction(session.seat)` с `seq` от прошлой предсказки (номера растут в одной сессии:
    сервер отбрасывает старые). Каждый снимок: `prev/state/snapAt`, `snapshot(net.pred, state, ack,
    shown?.mages[seat])`, `fx.consume`, `addEvents`, `sound.play`, как сейчас у гостя. `onClose` → `showMessage('Связь
    с сервером потеряна', reason)`.
  - `tick`: ветка гостя становится веткой онлайна (`b.net`): `localInput(pred, input, idle())` и `session.send(seq,
    input)`; `ownMage` и подмена мага идут по `seat`; `aim = [seat === 0, seat === 1]`; подписи `seat === 0 ?
    ['Ты', 'Соперник'] : ['Соперник', 'Ты']`. Esc и `showMessage`/`showError` зовут `session.close()`.
  - `rematch` в онлайне ничего не делает (`if (b.net) return`); кнопку «Реванш» для онлайна пока прятать, как сейчас
    у гостя (текст меняет задача 4).
  - Крючок: `if (import.meta.env.VITE_E2E)` вместо `VITE_PEER_HOST`; отдаёт `{ mode, seat, state, predicted }`.
  - `src/vite-env.d.ts`: при строгих типах объявить `VITE_ROOM_SERVER` и `VITE_E2E`, если сборка их требует.
- **Action** в `tests/e2e/online.e2e.cjs`:
  - Вместо `require('peer')`: `spawn('npm', ['run', 'server'], { env: { ...process.env, PORT: '8790' }, detached:
    true })`, ждать в stdout строку `glyph server: listening on 8790` (таймаут 10 с), остановить группу процессов на
    каждом выходе, как `stopPreview`.
  - Сборка с `VITE_ROOM_SERVER=ws://127.0.0.1:8790`, `VITE_NET_DELAY=60`, `VITE_E2E=1`.
  - Проверки как сейчас (маг места 1 у обоих, предсказание впереди снимка на `predicted.mages[1]`, ссылки на билд) и
    новая: клавиша `KeyA` у игрока места 0 двигает `mages[0]` у второго игрока.
- **Green**: `m3-client: e2e uses local room server`. В `main.ts` после этого нет `VITE_PEER_HOST`, но
  `net.ts` ещё импортирует `peerjs`: `client does not use peerjs` зеленеет в задаче 4.
- **Size**: ~200 строк `main.ts` + ~40 строк e2e. Если срез выходит за 300: перенести экран `left` целиком в задачу 4
  (он уже там) и не трогать `showHelp`/прочее; e2e не дробить.
- **Validate**: как в Task 1; `npm run e2e` локально, если есть Chromium (`npx playwright install chromium`); у судьи
  браузера нет, настоящий прогон — CI на PR вехи.

### Task 4: `peer-removal` (`build`) — экраны вехи и удаление PeerJS

- **Action**:
  - `main.ts`, `onLeft`: `status === 'waiting'` → экран ожидания с `roomUrl(session.code)` и текстом «Соперник вышел.
    Жду нового соперника», ввод не шлётся; следующий снимок запускает новую схватку (`follow` из задачи 3 уже это
    умеет по `battle === null` или по `state.tick` меньше прошлого) с `newPrediction(session.seat)`: место могло
    смениться на 0. `status === 'over'` → ничего особого: снимок с победой ведёт к экрану итогов, как сейчас.
  - Экран итогов онлайн: вместо «Реванш» текст «Для нового боя создай новую комнату»; «Сменить билд» и отчёт остаются.
  - `net.ts`: удалить `import Peer`, `PROTOCOL = 3`, `NetMessage`, `PREFIX`, `brokerOptions`, `Link`, `wrap`, `Room`,
    `hostRoom`, `joinPeerRoom`, `newRoomCode`; переписать шапку-комментарий модуля. Убрать из `main.ts` импорты
    удалённого и `cleanInput`/`takeInput`, если они больше не нужны.
  - `tests/room.test.ts`: строку с `newRoomCode()` заменить на `roomCode(...)` из `clean.ts` или удалить (код комнаты
    теперь даёт сервер).
- **Green**: `m3-client: client does not use peerjs`.
- **Validate**: как в Task 1; плюс `grep -rn "peerjs\|VITE_PEER_HOST" src/` пуст.

### Task 5: `drop-peer-packages` (`deps`) — убрать `peerjs` и `peer`

- **Action**: `npm uninstall peerjs peer`. Меняются только поля зависимостей `package.json` и `package-lock.json`,
  `scripts` не трогать. Перед срезом: `grep -rn "peerjs\|require('peer')" src tests tools` пуст.
- **Green**: ни одного; все 14 сценариев m3 и сценарии m1/m2 остаются зелёными.
- **Validate**: `npm ci && npm run build && npm test && npm run lint && npm run acceptance`.

## Validation

```bash
npm ci
npm run build
npm test
npm run lint
npm run acceptance   # reports/acceptance.xml: m1-room, m2-server, m3-client
npm run e2e          # задачи 3–5, где есть Chromium; иначе CI на PR вехи
```

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Задача 3 выходит за 300 строк | Medium | экран `left` и итоги уже вынесены в задачу 4; при выходе за лимит срез отвечает `blocked: too large` с предложением переноса в задачу 4 |
| e2e сломан, а судья не видит (нет браузера) | Medium | срез 3 гоняет `npm run e2e` локально, где можно; настоящий прогон — CI на PR вехи (PRD, «Вне приёмки») |
| Глобального `WebSocket` нет в Node судьи | Low | Node 22+ держит его без флага; при отказе — `blocked`, а не `ws` в клиенте (код сервера не должен попасть в сборку) |
| `import { type Seat }` вместо `import type` | Medium | сценарий `client takes only protocol from server` ловит; писать только `import type { Seat } from '../server/room.ts'` |
| После переезда на место 0 сервер сбрасывает `lastSeq`, а клиент продолжает номера | Low | номера за интро малы (< `seqJump` 10 000), сервер их принимает; сценарий `seat moves when creator leaves` это проверяет |
| Прод без адреса сервера | High | PR вехи не вливать до адреса VPS с `wss://` и правки `.github/workflows/pages.yml` (вопросы Никите в PRD); `CLAUDE.md` («Online is peer to peer») правит PR вехи — пути защищены, срезы их не трогают |

## Acceptance

- [ ] Задачи 1–5 закончены по порядку
- [ ] Все 14 сценариев `tests/acceptance/m3-client.test.ts` зелёные, сценарии m1 и m2 не покраснели
- [ ] `npm run e2e` зелёный в CI на PR вехи
- [ ] Ни один модуль `src/` не импортирует `peerjs`; пакетов `peerjs` и `peer` нет в `package.json`
