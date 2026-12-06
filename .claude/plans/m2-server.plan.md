# Plan: m2-server — WebSocket-сервер комнат

**Source PRD**: `.claude/prds/m2-server.prd.md`
**Selected Milestone**: m2-server (вся веха)
**Complexity**: Medium

## Summary

Лобби из `src/server/room.ts` встаёт за WebSocket на пакете `ws`. Новый `src/server/server.ts` держит соединения,
разбирает сообщения `src/server/protocol.ts`, следит за пределами `src/server/limits.ts` и двигает все комнаты своим
тактом (таймер или `step()` в ручном режиме). `src/server/main.ts` запускает его для `npm run server`. Работа идёт
четырьмя срезами: первый `deps` (пакеты), потом три `build`, каждый укладывается в `diffLines` (300) и делает
зелёной часть из 19 сценариев `tests/acceptance/m2-server.test.ts`. `room.ts` не меняется: все три пункта issue 22
(повторное закрытие, пределы, прыжок `seq`) решает сервер, у которого есть соединения.

## Patterns to Mirror

| Category | Source | Pattern |
|---|---|---|
| Naming | `src/server/room.ts:139` (`createLobby`) | фабрика `createX(options)` возвращает объект с методами, без классов; интерфейс с комментариями над полями |
| Errors | `src/server/room.ts:56-63` | отказ игроку это значение (`{ ok: false, error, message }`, текст по-русски), не `throw`; `throw` только на ошибку программы |
| Untrusted data | `src/rules/clean.ts:10-40`, `room.ts:105-110` | чужие данные приходят как `unknown`, чистятся поле за полем (`cleanSeq`, `cleanInput`, `cleanBuild`), мусор отбрасывается молча |
| Determinism | `room.ts:63` (`newCode`) | случайность только в коде комнаты по умолчанию; тесты дают `makeCode`; в ручном режиме у сервера нет своего времени |
| Copies | `room.ts:121` | снимок комнаты уже `structuredClone`, сервер его только сериализует |
| Logging | нет | в `src/` логов нет; сервер печатает одну строку запуска в `main.ts` (PRD), логи и метрики вне вехи |
| Tests | `tests/room.test.ts:1-20` | Vitest, `describe`/`it`, `PRESETS`, `createLobby` с детерминированным `makeCode` |

## Files to Change

| File | Action | Why |
|---|---|---|
| `package.json`, `package-lock.json` | UPDATE (срез `deps`) | `ws` (^8.23) в `dependencies`, `@types/ws` (^8.18) в `devDependencies` |
| `src/server/protocol.ts` | CREATE | `PROTOCOL = 1`, `ClientMessage`, `Refusal`, `ServerMessage` дословно по PRD |
| `src/server/limits.ts` | CREATE | `LIMITS`, `Limits` дословно по PRD |
| `src/server/server.ts` | CREATE | `startServer`, `ServerOptions`, `RoomServer` |
| `src/server/main.ts` | CREATE | запуск для `npm run server` (скрипт уже в `package.json`) |
| `tests/server.test.ts` | CREATE | юнит-тесты краёв, которых нет в приёмке (ниже) |

Не меняются: PRD и `tests/acceptance/` (защищённые пути), `src/server/room.ts`, клиент (`src/client/`), `package.json`
в `build`-срезах.

## Устройство сервера (общее для задач)

- `new WebSocketServer({ port, maxPayload: limits.maxMessageBytes })` из `ws`; `startServer` ждёт `listening` (или
  `error`, тогда промис отклоняется) и отдаёт `port` из `wss.address()`. По умолчанию `port` 8787, `limits` =
  `{ ...LIMITS, ...options.limits }`, лобби = `createLobby(options.makeCode)` (без `makeCode` работает `newCode` комнаты).
- Тип сокета импортировать как `import { WebSocketServer, type WebSocket as Socket } from 'ws'`: имя `WebSocket` уже
  занято глобальным типом DOM из `tsconfig.json`.
- Соединение: `Conn = { ws, code: string | null, seat: Seat | null, lastSeq: number }`.
- Комната сервера: `Map<code, { room: Room, conns: [Conn | null, Conn | null], waited: number }>`; `rooms()` = размер
  этой карты. Запись удаляется, когда `lobby.room(code)` вернул `null` после `leave` или истечения.
- **Обработчик `error` на каждом сокете ставится сразу в `connection`, до всего остального.** При сообщении больше
  `maxPayload` `ws` шлёт `error` на сокет сервера и закрывает его кодом 1009; без обработчика `EventEmitter` кидает
  исключение и роняет весь процесс (и прогон тестов). Обработчик `error` и обработчик `close` оба зовут один
  `detach(conn)`, который должен быть идемпотентным (ниже).
- Сообщение: `received++` первой строкой обработчика `message`, затем `try { JSON.parse(String(data)) }`; не объект
  или `null` → отбросить; `msg.v !== PROTOCOL` → `refused` `bad-version`, затем `ws.close()`; дальше `switch (msg.t)`,
  неизвестный `t` → отбросить. Никакая ветка не кидает исключений наружу: обработчик не должен ронять сервер.
- Тексты новых отказов (в `server.ts`, рядом с `MESSAGES` комнаты по смыслу): `busy` «Сервер переполнен, попробуйте
  позже», `expired` «Никто не пришёл, комната закрыта», `bad-version` «Версия игры устарела, обновите страницу».
- `send(conn, msg)` шлёт только при `ws.readyState === OPEN`.

## Tasks

### Task 1: `deps` — пакеты `ws` и `@types/ws`

- **Action**: срез `deps`: `npm install ws@^8.23.1` и `npm install -D @types/ws@^8.18.2`. Меняются только
  `package.json` (поля зависимостей) и `package-lock.json`, `scripts` не трогать.
- **Why first**: `build`-срезы не могут менять `package.json`. Приёмочный тест грузит `server.ts` через `load()`:
  файл, который есть, но не грузится (нет `ws`), роняет весь прогон ошибкой, а не красным сценарием.
- **Green**: ни одного; все сценарии остаются как на базе (так судья и судит `deps`).
- **Validate**: `npm ci && npm run build && npm test && npm run lint && npm run acceptance`.

### Task 2: `build` — протокол, вход в комнату, ввод и снимки

- **Action**:
  - `protocol.ts` и `limits.ts` дословно по PRD.
  - `server.ts`: устройство выше; `close()` закрывает все сокеты (`ws.terminate()`), затем `wss.close()`, ждёт его
    колбэк. В этом срезе только ручной режим: `step(n = 1)` и есть такт сервера.
  - `create`: у соединения уже есть место → отбросить; иначе `lobby.create(msg.build, msg.arena)`; отказ →
    `refused` с `error` и `message` комнаты; успех → записать комнату с `conns = [conn, null]`, `conn.code/seat`,
    ответить `seat`.
  - `join`: место уже есть → отбросить; `lobby.join(msg.code, msg.build)`; успех → `conns[1] = conn`, `seat`.
  - `in`: без места → отбросить; `seq = cleanSeq(msg.seq)`; `seq >= conn.lastSeq + limits.seqJump` → отбросить;
    иначе `conn.lastSeq = Math.max(conn.lastSeq, seq)` и `room.input(conn.seat, { seq: msg.seq, input: msg.input })`
    (комната сама чистит ввод и отбрасывает старый `seq`).
  - Такт сервера: для каждой комнаты `snap = room.tick()`; если не `null`, каждому `conns[i]` уходит
    `{ t: 'snap', v: PROTOCOL, state, events, ack: snap.ack[i] }`.
- **Mirror**: разбор как `cleanX` (`clean.ts`), отказ как `Entry` (`room.ts:21-24`).
- **Green**: `create gives code and seat`, `join starts the fight`, `refusal keeps connection`,
  `third player is refused`, `snapshot every second tick`, `ack is per player`,
  `server steps the rules like local run`, `wrong version is refused`, `garbage does not break server`,
  `oversized message closes connection`, `big seq jump is dropped`, `server is deterministic` (12).
- **Unit tests** (`tests/server.test.ts`): `startServer` на занятом порту отклоняет промис, а не роняет процесс;
  `in` с `seq`, равным прошлому + `seqJump`, отбрасывается, а с прошлым + `seqJump - 1` проходит (граница);
  сообщение без `v` получает `bad-version`.
- **Size**: ~130 строк кода.
- **Validate**: `npm run build && npm test && npm run lint && npm run acceptance` (12 сценариев зелёные, остальные
  красные на assertion).

### Task 3: `build` — выход, предел комнат, срок ожидания

- **Action**:
  - `detach(conn)`: если `conn.code === null` → ничего (так второй вызов из `error` + `close` того же соединения ничего
    не делает: issue 22, пункт 1). Иначе запомнить `code`, `seat`, обнулить `conn.code/seat`, `conns[seat] = null`,
    `room.leave(seat)`. Если `lobby.room(code)` теперь `null` → удалить запись и выйти. Если `room.status()` =
    `waiting` и место ушедшего было 0, а `conns[1]` есть → переселить: `conns = [conns[1], null]`,
    `conns[0].seat = 0`, `conns[0].lastSeq = 0` (комната сбросила свой `lastQueued`), `waited = 0`. Оставшемуся уходит
    `{ t: 'left', seat: <его текущее место>, status: room.status() }`.
  - Закрытие соединения = `detach`; закрытие из-за `bad-version` тоже проходит через `close` → `detach` (место у
    такого соединения обычно пусто, вызов безопасен).
  - `create` при `rooms() >= limits.maxRooms` → `refused` `busy` до вызова лобби.
  - Такт сервера: у комнаты в `waiting` `++waited > limits.waitTicks` → `room.leave(0)` (лобби удаляет комнату),
    запись удалить, создателю `refused` `expired`, `conn.code/seat = null`, `ws.close()`. Комната, вернувшаяся в
    `waiting` после выхода в интро, считает ожидание заново (`waited = 0`).
- **Green**: `leave in intro reopens room`, `creator leaves in intro, other takes seat 0`,
  `leave mid-match gives win to other`, `room limit refuses create`, `waiting room expires` (17 из 19).
- **Unit tests**: игрок места 1 в интро шлёт сообщение больше `maxMessageBytes` (сокет получает и `error`, и `close`):
  игрок места 0 получает ровно один `left` `{ seat: 0, status: 'waiting' }`, остаётся в комнате, `rooms()` = 1 и новый
  `join` проходит (issue 22, пункт 1); после выхода обоих из законченного матча `rooms()` = 0; комната, вернувшаяся в
  `waiting`, не истекает раньше `waitTicks` от момента выхода.
- **Size**: ~60 строк кода.
- **Validate**: как в Task 2.

### Task 4: `build` — таймер и `npm run server`

- **Action**:
  - `server.ts`: без `manual` шаг по часам без накопления дрейфа:
    `let due = performance.now(); setInterval(() => { const now = performance.now(); while (due <= now) { tickAll(); due += 1000 / TICK_RATE; } }, 1000 / TICK_RATE / 2)`;
    `close()` снимает интервал. `step()` в автоматическом режиме не нужен тестам: пусть тоже работает (тот же
    `tickAll`), отдельной ветки не заводить.
  - `main.ts`: `const port = Number(process.env.PORT ?? 8787)`; `startServer({ port })`, затем
    `console.log(\`glyph server: listening on ${server.port}\`)`. Плохой `PORT` (не число) → ошибка запуска с
    понятным текстом и код выхода 1, не молчаливый порт по умолчанию.
  - Запуск идёт через `node --experimental-strip-types`: импорты только с `.ts` и `import type` для типов (как уже в
    `room.ts`), без `enum` и параметров-свойств.
- **Green**: `npm run server listens on PORT`, `server does not import client` (все 19).
- **Unit tests**: сервер без `manual` за ~200 мс сам шлёт снимки с растущим `state.tick` и после `close()` больше не
  шлёт.
- **Size**: ~25 строк кода.
- **Validate**: `npm run build && npm test && npm run lint && npm run acceptance` — все 19 сценариев зелёные.

## Validation

```bash
npm ci
npm run build
npm test
npm run lint
npm run acceptance   # reports/acceptance.xml
node scripts/ci/pr-process-check.mjs --list --base <base> --head HEAD   # ревьюеры среза
```

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Слишком большое сообщение роняет процесс: `ws` шлёт `error` на сокет без обработчика | High без меры | обработчик `error` на каждом сокете первой строкой `connection`; юнит-тест Task 3 и сценарий `oversized message closes connection` |
| Двойной `detach` (`error`, потом `close`) выгоняет оставшегося игрока после переселения на место 0 | Medium | `detach` идемпотентен по `conn.code === null`; юнит-тест Task 3 |
| Гонки в тестах: снимок уходит до того, как ввод разобран | Low | `received()` растёт до разбора; тесты ждут его перед `step` |
| `seq` из прошлой жизни соединения после переселения отбрасывается прыжком | Low | при переселении `conn.lastSeq = 0`, как сбрасывает комнату `reopen` |
| `--experimental-strip-types` не понимает синтаксис TS | Low | только стираемый синтаксис (`erasableSyntaxOnly` в `tsconfig.json` уже ловит это в `npm run lint`) |
| Срез `deps` не проходит: судья требует те же зелёные сценарии | Low | `deps` не трогает код, на базе зелёных сценариев m2 нет |

## Acceptance

- [ ] Все задачи сделаны, все 19 сценариев m2-server зелёные, сценарии m1-room зелёные как были
- [ ] Validation проходит
- [ ] `room.ts` и клиент не изменены; `src/server/` не импортирует `src/client/`
- [ ] PR вехи закрывает issue 22 (`Closes #22`): все три пункта решены сервером, у каждого есть тест
