# Plan: m1-room — комната сервера без сети

**Source PRD**: `.claude/prds/m1-room.prd.md`
**Selected Milestone**: m1-room (вся веха)
**Complexity**: Medium

## Summary

Проверки чужих данных переезжают из `src/client/net.ts` в чистый модуль `src/rules/clean.ts`, клиент меняет только
импорт. Рядом появляется `src/server/room.ts`: лобби с кодами комнат и комната, которая сама шагает правила
(`createGame` + `step`), берёт ввод из очереди через `takeInput` и отдаёт снимок каждый второй такт. Работа идёт тремя
срезами `build`; каждый делает зелёными часть сценариев из `tests/acceptance/m1-room.test.ts` и укладывается в
`diffLines` (300).

## Patterns to Mirror

| Category | Source | Pattern |
|---|---|---|
| Naming | `src/client/net.ts:26-50` | `cleanX(raw: unknown)`: чужие данные приходят как `unknown`, функция чистит поле за полем, без исключений |
| Errors | `src/client/net.ts:45` | плохие данные дают `null` или безопасное значение, не `throw`; у комнаты отказ это `Entry` с `ok: false` |
| Queue | `src/client/main.ts:253-263, 283-289` | хозяин: `seq <= lastQueued` отбрасывается, `takeInput(queue, last)`, `seq !== null` двигает `ack` |
| Determinism | `src/rules/sim.ts:2` | нет DOM и `Math.random`; случайный код комнаты только по умолчанию, через `crypto.getRandomValues`, вне `src/rules/` |
| Copies | `src/client/net.ts:158` (`predict`) | наружу отдаётся `structuredClone`, своё состояние не отдаётся |
| Tests | `tests/predict.test.ts:1-30` | Vitest, `describe`/`it`, `PRESETS`, `createGame` + `step` как эталон |

## Files to Change

| File | Action | Why |
|---|---|---|
| `src/rules/clean.ts` | CREATE | `cleanInput`, `cleanSeq`, `cleanBuild`, `takeInput`, `trimQueue` (обрезка очереди при вставке), `roomCode` (общий для клиента и комнаты код комнаты, добавлен на ревью PR вехи), `MAX_QUEUE`, `Queued` (и приватные `num`, `orPresses`) без изменений поведения |
| `src/client/net.ts` | UPDATE | убрать перенесённое; реэкспорта нет, лишние импорты (`ARENA`, `validateBuild`) убрать |
| `src/client/main.ts` | UPDATE | `cleanBuild`, `cleanInput`, `cleanSeq`, `takeInput`, `Queued` из `../rules/clean.ts` |
| `src/client/prediction.ts` | UPDATE | `Queued` из `../rules/clean.ts` |
| `tests/predict.test.ts`, `tests/rules-more.test.ts` | UPDATE | импорт перенесённых функций из `src/rules/clean.ts` |
| `src/server/room.ts` | CREATE | `createLobby`, `Room`, `Lobby`, `Snapshot`, `Entry`, `RoomError`, `Seat` по интерфейсу PRD |
| `tests/room.test.ts` | CREATE | юнит-тесты краёв, которых нет в приёмке (ниже) |

Приёмочные тесты (`tests/acceptance/`) и PRD не меняются: это защищённые пути.

## Tasks

### Task 1: общий модуль проверок и лобби

- **Action**:
  - Перенести в `src/rules/clean.ts` код из `net.ts:22-50` и `net.ts:125-149` дословно, с комментариями. Импорты:
    `ARENA` из `./data.ts`, `validateBuild`/`Build` из `./spell.ts`, `Input` из `./sim.ts`.
  - Поправить импорты в `main.ts`, `prediction.ts`, `net.ts` (`predict`/`unconfirmed` берут `Queued` из `clean.ts`) и в
    двух юнит-тестах.
  - `src/server/room.ts`: типы из PRD; `createLobby(makeCode = newCode)`, где `newCode` это 6 символов из алфавита
    `newRoomCode` через `crypto.getRandomValues` (копия намеренная: комната не импортирует клиент, правила не берут
    случайность). Код, который уже занят, берётся заново, не больше 100 попыток, потом `throw` (ошибка программы, не
    игрока).
  - `create(build, arena)`: `cleanBuild` → `bad-build`; `Number.isInteger(arena) && 0 <= arena < ARENAS.length` →
    иначе `bad-arena`; новая комната `waiting`, место 0.
  - `join(code, build)`: нет комнаты → `not-found`; проверка билда раньше проверки мест (`bad-build` не меняет
    комнату); два игрока → `full`; иначе место 1, `state = createGame([b0, b1], arena)`, статус `fight`.
  - Комната внутри: `builds: (Build | null)[2]`, `state: State | null`, очереди `Queued[][2]`, `last: Input[2]`,
    `lastQueued: number[2]`, `ack: [number, number]`, накопленные `events`. `status()`: нет второго → `waiting`;
    `state.phase === 'over'` → `over`; иначе `fight`. `state()` отдаёт `structuredClone` или `null`. В этом срезе
    `tick()` в `waiting` отдаёт `null`; `input`, `leave` пока пустые.
  - Сообщения отказов по-русски: «Комната не найдена», «В комнате уже двое», «Билд нарушает правила конструктора»,
    «Такой арены нет».
- **Mirror**: `cleanBuild` (`net.ts:45`), `newRoomCode` (`net.ts:111`).
- **Green**: `create waits for second player`, `bad build is refused`, `unknown code is refused`,
  `room does not import client`.
- **Unit tests** (`tests/room.test.ts`): занятый код берётся заново; лобби с генератором, который всегда даёт
  занятый код, кидает ошибку, а не виснет.
- **Size**: около 60 строк переезда (в диффе ~120 с удалением) + ~90 строк `room.ts`.
- **Validate**: `npm test && npm run lint && npm run acceptance` (4 сценария зелёные, остальные красные на assertion).

### Task 2: такт, ввод и снимки

- **Action**:
  - `input(seat, raw)`: `raw` не объект → как `{}`; `seq = cleanSeq(raw.seq)`; `seq <= lastQueued[seat]` → отбросить
    (как у хозяина, `main.ts:284-287`), иначе `lastQueued = seq` и `queue[seat].push({ seq, input: cleanInput(raw.input) })`.
    Без боя (`state === null`) ввод отбрасывается.
  - `tick()`: без боя `null`. Для каждого места `takeInput(queue[i], last[i])`, `last[i] = input`, `seq !== null` →
    `ack[i] = seq`. `events.push(...step(state, inputs))`. Если `state.tick % 2 === 0`, отдать
    `{ state: structuredClone(state), events: events.splice(0), ack: [...ack] }`, иначе `null`.
  - `last` в начале боя: `{ ...NO_INPUT, cast: [false, false, false, false] }` (свежий массив, не замороженный `NO_INPUT`).
- **Mirror**: `remoteInput` (`main.ts:253-263`), но без `REMOTE_STALE_MS`: у комнаты нет реального времени.
- **Green**: `join starts the fight`, `third player is refused`, `snapshot every second tick`,
  `room steps the rules itself`, `ack reports last applied input`, `queued presses are not lost`,
  `bad input is cleaned`, `room is deterministic`.
- **Unit tests**: повтор или старый `seq` не встаёт в очередь и не двигает `ack`; ввод в комнату `waiting` ничего не
  меняет; события двух тактов приходят в одном снимке.
- **Size**: ~50 строк кода.
- **Validate**: как в Task 1, зелёных 12 сценариев.

### Task 3: выход игрока

- **Action**: `leave(seat)`:
  - нет игрока на этом месте → ничего;
  - комната `waiting` (игрок один) → удалить её из лобби (`room(code)` даёт `null`);
  - матч уже решён (`state.matchWinner !== null || state.matchOver`, в том числе `outro` последнего раунда и `over`)
    → итог не меняется, состояние не трогается;
  - первый раунд в фазе `intro` (`state.round === 1 && state.phase === 'intro'`) → бой отменяется: оставшийся билд
    становится местом 0, место 1 пусто, `state = null`, очереди, `last`, `lastQueued`, `ack` и `events` сброшены,
    код и арена те же; следующий `join` начинает бой с такта 0;
  - иначе (посреди матча) → `matchWinner = 1 - seat`, `matchOver = true`, `phase = 'over'`, `phaseT = 0`; события
    не добавляются (PRD их не требует). Ближайший чётный такт отдаёт снимок с фазой `over`: `step` в `over` только
    растит `tick`.
- **Green**: `leave before fight reopens room`, `leave mid-match gives win to other`, `leave after match keeps result`
  (все 15 сценариев).
- **Unit tests**: выход в `intro` второго раунда кончает матч победой другого; повторный `leave` того же места
  ничего не делает; после выхода в `intro` лобби отдаёт ту же комнату.
- **Size**: ~35 строк кода.
- **Validate**: `npm run build && npm test && npm run lint && npm run acceptance` — все сценарии зелёные.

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
| Перенос меняет поведение клиента (онлайн-дуэль) | Low | код переезжает дословно; юнит-тесты `predict`/`rules-more` идут через новый модуль; e2e в CI срабатывает на изменения онлайн-кода |
| `structuredClone` каждые два такта замедляет тест на 3000 тактов | Low | это 1500 копий небольшого состояния, доли секунды; `commandTimeoutMinutes` 20 |
| Task 1 зеленит сценарии, но судья считает перенос как diff больше лимита | Low | ~210 строк диффа при лимите 300; если не влезет, вынести перенос и лобби в разные срезы нельзя (перенос один ничего не зеленит), тогда `blocked: too large` |
| Сценарий «leave after match» зависит от того, что бот выигрывает у стоящего мага | Low | бот и правила детерминированы; тест уже в приёмке, срез его не трогает |
| Ввод с `seq` 0 (мусор) отбрасывается, а PRD говорит «встаёт в очередь» | Medium | так делает хозяин сейчас (`main.ts:284`); сценарий `bad input is cleaned` проходит в обоих вариантах; правило записано здесь, владелец может поправить |

## Acceptance

- [ ] All tasks complete
- [ ] Validation passes
- [ ] Patterns mirrored, not reinvented
- [ ] Все 15 сценариев `m1-room:` зелёные, `src/server/room.ts` не тянет `src/client/`
