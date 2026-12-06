# m3-client: клиент играет через сервер комнат

Источник: `product.md`, веха m3 (текст владельца): «клиент подключается к серверу комнат вместо PeerJS, e2e через
локальный сервер. Адрес сервера на VPS даёт Никита». Этот файл раскладывает её на интерфейс, правила клиента и
приёмочные сценарии. Статус вехи ведёт цикл (`auto-state/m3`), не этот файл.

## Зачем

Веха m2-server дала сервер комнат `src/server/server.ts`: он сам считает бой и шлёт снимки по WebSocket. Клиент пока
играет онлайн через PeerJS, и правила считает браузер хозяина. Эта веха переводит клиент на сервер комнат: оба игрока
равны, каждый шлёт свой ввод, рисует снимки сервера и предсказывает своего мага. PeerJS уходит из клиента.

## Что входит

1. `src/client/net.ts` переписан: соединение WebSocket с сервером комнат вместо PeerJS. Модуль грузится в Node 22
   (встроенный `WebSocket`, без DOM при загрузке), чтобы приёмочные тесты вызывали его против настоящего сервера.
2. `src/client/prediction.ts`: предсказание своего мага на любом месте (0 или 1), а не только на месте 1.
3. `src/client/main.ts`: меню «Онлайн по ссылке», вход по ссылке `?room=<код>`, бой по снимкам сервера, выход
   соперника, потеря связи.
4. `tests/e2e/online.e2e.cjs` (`npm run e2e`): два браузера играют через локальный `npm run server` вместо брокера
   PeerJS.
5. Срез `deps` в конце вехи: убрать пакеты `peerjs` и `peer`, когда их больше никто не импортирует.

Сервер (`src/server/`) в этой вехе не меняется. Если срезу всё же нужна правка сервера, сценарии m2-server остаются
зелёными, а версия `PROTOCOL` поднимается.

## Интерфейс

Приёмочные тесты зовут модули только через эти имена.

```ts
// src/client/net.ts
import type { Build } from '../rules/spell.ts';
import type { GameEvent, Input, State } from '../rules/sim.ts';
import type { Refusal } from '../server/protocol.ts';
import type { Seat } from '../server/room.ts';

/** Порт сервера комнат по умолчанию, как DEFAULT_PORT сервера. */
export const DEFAULT_SERVER_PORT = 8787;

/** Адрес сервера комнат. `configured` = значение VITE_ROOM_SERVER сборки: берётся как есть, если начинается с
 * `ws://` или `wss://`. Иначе (пусто, нет, другая схема): `ws://<hostname>:8787`, а на странице https: `wss://<hostname>:8787`. */
export function serverUrl(configured: string | undefined, page: { protocol: string; hostname: string }): string;

/** Отказ сервера или отказ связи. `message` — понятный текст на русском для игрока. */
export class RoomRefused extends Error {
  readonly error: Refusal | 'unreachable';
}

export interface Snapshot { state: State; events: GameEvent[]; ack: number }
export interface Left { seat: Seat; status: 'waiting' | 'fight' | 'over' }

export interface Session {
  readonly code: string;
  /** Текущее место. После `left` в первом интро игрок места 1 переезжает на место 0, и `seat` становится 0. */
  readonly seat: Seat;
  /** Отправляет один ввод с номером `seq` (номера ведёт предсказание, они растут). */
  send(seq: number, input: Input): void;
  /** Только снимки, которые прошли проверку формы (как `isSnapshot`); остальное от сервера отбрасывается. */
  onSnap(cb: (snap: Snapshot) => void): void;
  onLeft(cb: (left: Left) => void): void;
  /** Один раз, когда связь пропала (сервер закрыл соединение, сеть, отказ `expired`). `close()` его не зовёт. */
  onClose(cb: (reason: string) => void): void;
  close(): void;
}

export interface ConnectOptions { timeoutMs?: number } // по умолчанию 10 000

/** Создаёт комнату: resolve с местом 0 и кодом, reject с RoomRefused. */
export function createRoom(url: string, build: Build, arena: number, options?: ConnectOptions): Promise<Session>;
/** Входит по коду: resolve с местом 1, reject с RoomRefused. */
export function joinRoom(url: string, code: string, build: Build, options?: ConnectOptions): Promise<Session>;
```

```ts
// src/client/prediction.ts (правка)
import type { Seat } from '../server/room.ts';

/** Снимок плюс вводы, которые сервер ещё не применил, через те же правила. Маг соперника считается стоящим
 * (`{ ...NO_INPUT, cast: [false, false, false, false] }`). Снимок не меняется. */
export function predict(auth: State, unacked: Queued[], seat: Seat): State;

/** Предсказание своего мага на месте `seat` (по умолчанию 1). `localInput`, `snapshot`, `ownMage` работают с этим местом. */
export function newPrediction(seat?: Seat): Prediction;
```

## Правила клиента

- **Адрес сервера.** Сборка берёт адрес из `VITE_ROOM_SERVER` через `serverUrl(import.meta.env.VITE_ROOM_SERVER,
  location)`. Для `npm run dev` переменная не нужна: страница на `localhost:5173` идёт на `ws://localhost:8787`, где
  слушает `npm run server`.
- **Создать комнату.** «Онлайн по ссылке» в меню: клиент шлёт `create` со своим билдом и ареной из меню
  (`chooseArena`), показывает ссылку `?room=<код>` и ждёт соперника. Пока ждёт, «Назад» закрывает соединение.
- **Войти.** Страница с `?room=<код>` шлёт `join` со своим билдом. Отказ сервера показывается его текстом
  (`RoomRefused.message`): «комнаты нет», «комната полна», «билд не подходит», «версия устарела».
- **Бой.** Оба игрока одинаковы: каждый шаг правил клиент шлёт свой ввод (`send`) и двигает предсказание своего
  места; правила сам не считает. Состояние на экране = последний снимок сервера, свой маг = предсказание (как сейчас
  у гостя). Билды и подписи берутся из снимка: `state.mages[i].build` через `cleanBuild`; подписи «Ты» и «Соперник».
- **Выход соперника.** `left` со статусом `waiting`: экран ожидания с той же ссылкой и текстом «Соперник вышел. Жду
  нового соперника»; когда приходит снимок новой схватки, бой начинается заново. `left` со статусом `over`: бой
  кончается, как сейчас по концу матча (экран итогов из снимка с победой).
- **Потеря связи.** `onClose`: сообщение «Связь с сервером потеряна» и кнопка «В меню». Сервер недоступен при
  входе или создании: сообщение «Сервер комнат недоступен», текст отказа ниже.
- **После матча.** Реванша онлайн нет: сервер его не умеет. Экран итогов вместо «Реванш» пишет «Для нового боя
  создай новую комнату» и оставляет «Сменить билд» и отчёт о матче.
- **Без PeerJS.** Ни один модуль `src/` не импортирует `peerjs` и не читает `VITE_PEER_HOST`. Текст меню про связь
  «напрямую между браузерами» уходит.
- **Клиент и сервер.** Клиент берёт из `src/server/` только `protocol.ts` и типы из `room.ts`: в сборку не попадает
  ни `ws`, ни код сервера.
- **Крючок e2e.** `window.__glyph` есть только в сборке e2e (`VITE_E2E=1`), как сейчас только в сборке с
  `VITE_PEER_HOST`. Он отдаёт `{ mode, seat, state, predicted }`.

## e2e (`npm run e2e`)

Скрипт запускает `npm run server` на своём порту (`PORT`), ждёт строку `glyph server: listening on <port>`, собирает
клиент с `VITE_ROOM_SERVER=ws://127.0.0.1:<port>`, `VITE_NET_DELAY=60`, `VITE_E2E=1` и открывает две страницы
Chromium. Проверки: создатель видит ссылку; второй открывает её; оба в бою на одной арене; клавиша игрока места 1
двигает его мага у обоих, а предсказание идёт впереди снимка; клавиша игрока места 0 двигает его мага у второго;
ссылки на билд открываются, как сейчас. На каждом выходе скрипт останавливает сервер и сервер предпросмотра.

CI запускает e2e сам: `.github/workflows/ci.yml` уже включает его для PR, которые трогают `src/client/net.ts`,
`main.ts`, `prediction.ts` или `tests/e2e/`. У судьи цикла нет браузера, поэтому в приёмке e2e отмечен статическим
сценарием (ниже), а настоящий прогон идёт в CI на PR вехи.

## Приёмочные сценарии

Имена ниже постоянные: тесты и судья находят сценарий по имени. Каждый тест носит имя своего сценария целиком.
Тесты, которым нужен сервер, запускают `startServer({ port: 0, manual: true, makeCode })` из `src/server/server.ts` и
передают клиенту `ws://127.0.0.1:<port>`. Клиентский модуль грузится через переменную: пока функции нет, тест
красный на `expect`, а не на импорте.

| Имя | Сценарий |
|---|---|
| `m3-client: server address from build variable` | `serverUrl('wss://rooms.example/glyph', https-страница)` = то же значение; `serverUrl(undefined, { protocol: 'http:', hostname: 'localhost' })` = `ws://localhost:8787`; `serverUrl('', { protocol: 'https:', hostname: 'w3lld1.github.io' })` = `wss://w3lld1.github.io:8787`; `serverUrl('http://bad', http localhost)` = `ws://localhost:8787`. |
| `m3-client: create room on local server` | `createRoom` с пресетом и ареной 1 даёт сессию с кодом из `makeCode` и местом 0; `rooms()` сервера = 1. |
| `m3-client: join room on local server` | `joinRoom` по коду даёт место 1; после `step(2)` обе сессии получают `onSnap` с двумя магами, `state.arena` = 1, `mages[0].build.name` и `mages[1].build.name` = билды создателя и второго. |
| `m3-client: refusal rejects with server text` | `joinRoom` с кодом, которого нет, отклоняется с `RoomRefused`, `error` = `not-found`, `message` = текст сервера (непустой, по-русски); `createRoom` с билдом сверх бюджета отклоняется с `bad-build`. |
| `m3-client: unreachable server rejects` | `createRoom` на свободный порт, где никто не слушает, отклоняется с `RoomRefused` `unreachable` быстрее 5 с; `createRoom` с `timeoutMs: 300` на TCP-сервер, который принимает соединение и молчит, отклоняется с `unreachable` быстрее 2 с. |
| `m3-client: inputs reach server and come back as ack` | Сессия места 1 шлёт `send(1, …)`, `send(2, …)`, `send(3, …)`; когда `received()` сервера вырос на 3, `step(6)`: последний снимок места 1 несёт `ack` = 3, места 0 — `ack` = 0. |
| `m3-client: opponent leave is reported` | Место 1 закрывает сессию в интро: сессия места 0 получает `onLeft` `{ seat: 0, status: 'waiting' }`, её `onClose` не вызван; новый `joinRoom` по тому же коду даёт место 1. |
| `m3-client: seat moves when creator leaves` | Место 0 закрывает сессию в интро: сессия места 1 получает `onLeft` `{ seat: 0, status: 'waiting' }`, её `seat` = 0; после входа нового игрока и `send(4, …)` её снимки несут `ack` = 4. |
| `m3-client: lost server is reported once` | `server.close()`: `onClose` каждой открытой сессии вызван ровно один раз с непустой причиной; сессия, закрытая своим `close()` до этого, `onClose` не получает. |
| `m3-client: bad snapshots are dropped` | Поддельный сервер на `ws` отвечает на `create` местом, потом шлёт не JSON, `snap` без `state`, `snap` с одним магом и один настоящий `snap` (`createGame`): `onSnap` вызван один раз, с настоящим; клиент не бросает исключений. |
| `m3-client: prediction follows own seat` | Из состояния в фазе `fight`: `predict(auth, вводы, 0)` = `auth`, прогнанный `step` с `[ввод, стоит]`; `predict(auth, вводы, 1)` = прогон с `[стоит, ввод]`; `newPrediction(0)` + `snapshot` + `localInput` с вводом «влево» двигает `mages[0]` предсказания влево, а `ownMage` отдаёт мага места 0 с `hp` из снимка. |
| `m3-client: client does not use peerjs` | Ни один файл `src/` не импортирует `peerjs` и не содержит `VITE_PEER_HOST`. |
| `m3-client: client takes only protocol from server` | Модули `src/client/` импортируют из `src/server/` только `protocol.ts` и (как `import type`) `room.ts`. |
| `m3-client: e2e uses local room server` | `tests/e2e/online.e2e.cjs` не загружает пакет `peer`, запускает `npm run server` и передаёт сборке `VITE_ROOM_SERVER`. |

## Чего нет в вехе

Выкладка сервера на VPS, HTTPS и домен, реванш онлайн, переподключение после обрыва, зрители, лобби со списком
комнат, правки сервера (кроме нужных клиенту, см. «Что входит»).

## Вне приёмки (принятый риск)

- **Браузерный e2e не у судьи.** У судьи цикла нет Chromium, поэтому сценарий `m3-client: e2e uses local room
  server` проверяет только скрипт. Настоящий прогон двух браузеров идёт в CI на PR вехи (`ci.yml`, шаг «Online duel
  end to end»). Риск: срез может сломать e2e, и судья этого не увидит до PR вехи.
- **Онлайн на проде до адреса VPS.** Без `VITE_ROOM_SERVER` в сборке GitHub Pages клиент идёт на
  `wss://w3lld1.github.io:8787` и показывает «Сервер комнат недоступен». PR вехи нельзя вливать, пока сервер не
  стоит на VPS с `wss://` и адрес не прописан в `.github/workflows/pages.yml` (путь защищён, его правит Никита или
  PR вехи с его согласия).

## Вопросы Никите (цикл тем временем делает остальное)

1. Адрес сервера на VPS для `VITE_ROOM_SERVER`. Страница GitHub Pages открыта по https, поэтому браузер пустит
   только `wss://`: нужен домен или сертификат на VPS (HTTPS и домен не входили в m2).
2. Кто добавляет `VITE_ROOM_SERVER` в шаг сборки `.github/workflows/pages.yml`: PR вехи или Никита отдельно.
3. `CLAUDE.md` пишет «Online is peer to peer for now» и про PeerJS-брокер: файл защищён, правка нужна в PR вехи.

## Decisions of the loop

`product.md` не называет их прямо; `decisions: loop`, поэтому срез выбрал простейшее, и всё обратимо. Никита может
поправить записью в `product.md`.

- Адрес из `VITE_ROOM_SERVER`; без него хост страницы и порт 8787 (`wss` на https). Так `npm run dev` с `npm run
  server` работает без настроек, а прод ждёт адреса Никиты.
- PeerJS убирается целиком, без запасного пути: в `product.md` написано «вместо PeerJS». Два онлайн-режима удвоили бы
  `main.ts`.
- Новый клиент живёт в том же `src/client/net.ts`: `ci.yml` (защищён) уже запускает e2e по правкам этого файла.
- Оба игрока равны и предсказывают своего мага; клиент онлайн правила сам не считает (GDD, «Network»).
- Билды соперника берутся из снимка (`state.mages[i].build`): сервер их уже шлёт, протокол не меняется.
- Номера вводов ведёт предсказание (`localInput`), сессия только отправляет их; новая сессия начинает с 1, как новое
  соединение на сервере.
- Реванша онлайн нет: сервер его не умеет, а `product.md` его не просит. Новый бой = новая комната.
- Арену выбирает создатель комнаты из меню, как сейчас хозяин.
- Таймаут подключения 10 с: сервер отвечает местом сразу, а PeerJS сейчас ждёт 15 с через брокер.
- Клиент берёт из `src/server/` только `protocol.ts` и типы: в сборку не попадает код сервера.
- Пакеты `peerjs` и `peer` убирает отдельный срез `deps` в конце вехи; сценария у этого шага нет.
- Крючок `window.__glyph` включает `VITE_E2E=1`, а не `VITE_PEER_HOST`, которого больше нет.
