# Активность, обмен и приватность: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Постоянный статус Discord, вкладка активности за неделю, показ активности в профиле по выбору и раздел настроек «Приватность».

**Architecture:** Главный процесс считает время и хранит `activity.json`. Сервер получает только недельный снимок и сам проверяет доступ при каждом чтении. Настройки, которые выполняет сервер, живут на сервере, остальные в `settings.json`.

**Tech Stack:** Electron, React, zustand, Node `http` и `node:sqlite`, `node --test`, Playwright для e2e.

**Spec:** `docs/superpowers/specs/2026-10-31-activity-privacy-design.md`

## Global Constraints

- Новых зависимостей нет. График без библиотек, сервер только на встроенных модулях Node.
- Код из `npm test` и `server/` без enum и без свойств в параметрах конструктора: Node убирает типы сам.
- Работа идёт из корня проекта, команды с абсолютными путями, без смены рабочей папки.
- Папка не git-репозиторий. Коммитов и `git init` нет, вместо шага коммита проверка.
- Тесты не пишут в `%APPDATA%\Nocta`.
- Запущенный пользователем `Nocta.exe` не закрывать.
- Запросы к серверу только из `src/main/online.ts`, токен не попадает в интерфейс.
- Тексты интерфейса на русском, без рода: «Последний заход», а не «заходил».
- В CSS `overflow: clip`, не `hidden`.
- Значения по умолчанию: `privateMode` false, `activityTracking` true, онлайн-статус вкл, последний заход «друзья», активность «никому», экранное время и треки в профиле вкл, поиск вкл, заявки вкл, приглашения «сразу».
- Сроки: журнал 7 дат, снимок на сервере 7 дней, `last_seen_at` 30 дней, снимок раз в 5 минут, таймер 15 секунд, отрезок не больше 30 секунд, простой 300 секунд, запись на диск раз в 60 секунд.

## Review Focus

1. Компьютер уснул при играющей музыке: после пробуждения прибавляется не больше 30 секунд. Тест в задаче 2.
2. Полночь и перевод часов при открытой программе: время идёт в новый день, в сводке ровно 7 разных дат. Тесты в задаче 2.
3. `activity.json` испорчен или старого вида: плеер не падает, плохие дни отброшены. Тест в задаче 2.
4. Файл с компьютера попал в топ треков: путь не уходит на сервер. Тест в задаче 2.
5. Устаревший плеер отправляет снимок после выбора «никому», а друга уже удалили: на сервере ничего не появляется, доступа нет. Тесты в задаче 3.

---

### Задача 1: постоянный статус Discord

**Files:**
- Modify: `src/main/discord.ts`, `src/main/index.ts`, `src/shared/types.ts`, `src/renderer/src/store/player.ts`
- Test: `tests/discord.test.ts`

**Interfaces:**
- Produces: `toActivity(state: PlaybackState, now: number): DiscordActivity`, больше не `null`. `PlaybackState.loading?: boolean`. `Settings.privateMode: boolean`, `Settings.activityTracking: boolean`.

- [ ] **Шаг 1: заменить тест `статус: на паузе и без трека ничего не показывается` и переименовать тест `клиент: пауза убирает статус` в `клиент: выключение убирает статус`**

```ts
test('статус: на паузе трек виден, шкалы нет, в списке участников название приложения', () => {
  const a = toActivity({ ...playing, playing: false }, NOW)
  assert.equal(a.details, 'Украсть тебя')
  assert.equal(a.state, 'На паузе · МАЯК X')
  assert.equal(a.status_display_type, 0)
  assert.equal(a.timestamps, undefined)
  assert.equal(a.assets?.large_image, playing.cover)
  assert.equal(toActivity({ ...playing, playing: false, artist: '' }, NOW).state, 'На паузе')
})

test('статус: загрузка не выглядит как пауза', () => {
  const a = toActivity({ ...playing, playing: false, loading: true }, NOW)
  assert.equal(a.state, 'МАЯК X')
  assert.equal(a.status_display_type, 1)
  assert.equal(a.timestamps, undefined)
})

test('статус: без трека показывается Nocta', () => {
  const a = toActivity({ playing: false }, NOW)
  assert.equal(a.type, 2)
  assert.equal(a.details, 'Nocta')
  assert.equal(a.state, 'Ничего не играет')
  assert.equal(a.assets, undefined)
})
```

- [ ] **Шаг 2: убедиться, что тесты падают**

Run: `node --test tests/discord.test.ts`
Expected: FAIL на трёх новых тестах.

- [ ] **Шаг 3: изменить `toActivity` и типы**

В `src/main/discord.ts` константа `STATUS_SHOWS_NAME = 0`. Значения статуса берутся из таблицы раздела 1 спецификации, игра не меняется. В `src/shared/types.ts` добавить поля и значения по умолчанию.

- [ ] **Шаг 4: передать `loading` из плеера**

`syncOutside` в `store/player.ts` отправляет `loading`. Везде, где `loading` сбрасывается без последующей отправки (`catch` в `startTrack`, `onError`), вызвать `syncOutside()`, иначе статус застрянет на загрузке.

- [ ] **Шаг 5: обновить главный процесс**

`syncPresence` передаёт `null`, если выключен `discordPresence` или включён `privateMode`. `updateSettings` вызывает `syncPresence` и при смене `privateMode`. `startApp` вызывает `syncPresence()` после `initOnline`, иначе без сохранённой очереди статус не появится. `exportBackup` убирает `privateMode` из копии вместе с `youtubeApiKey`.

- [ ] **Шаг 6: проверить**

Run: `node --test tests/discord.test.ts` и `npm run typecheck`
Expected: все тесты проходят, ошибок типов нет.

---

### Задача 2: логика подсчёта

**Files:**
- Create: `src/shared/activity.ts`, `tests/activity.test.ts`
- Modify: `server/protocol.ts`, `src/renderer/src/lib/format.ts`

**Interfaces:**
- Produces в `server/protocol.ts`:

```ts
export const SHARED_TRACKS = 20
export type Audience = 'nobody' | 'friends' | 'everyone'
export type InviteMode = 'allow' | 'ask' | 'deny'
export interface Privacy {
  online: boolean
  lastSeen: Audience
  activity: Audience
  activityScreen: boolean
  activityTracks: boolean
  searchable: boolean
  friendRequests: boolean
  playlistInvites: InviteMode
}
export const DEFAULT_PRIVACY: Privacy
export interface ActivitySnapshot {
  days: { date: string; listenSec: number; screenSec?: number }[]
  trackCount?: number
  tracks?: { track: SharedTrack; sec: number }[]
  updatedAt: number
}
export type SnapshotInput = Omit<ActivitySnapshot, 'updatedAt'>
export function parseSnapshot(raw: unknown): SnapshotInput | null
```

- Produces в `src/shared/activity.ts`:

```ts
export const DAYS_KEPT = 7
export const MAX_SPAN_SEC = 30
export const IDLE_LIMIT_SEC = 300
export interface DayTrack { track: Track; sec: number }
export interface ActivityDay { listenSec: number; screenSec: number; tracks: Record<string, DayTrack> }
export interface ActivityLog { days: Record<string, ActivityDay> }
export interface ActivitySummary {
  days: { date: string; listenSec: number; screenSec: number }[]
  listenSec: number
  screenSec: number
  trackCount: number
  tracks: DayTrack[]
}
export interface MeterState { track: Track | null; active: boolean; enabled: boolean }
export const emptyLog: () => ActivityLog
export function loadLog(raw: unknown): ActivityLog
export function dateKey(at: number): string
export function summarize(log: ActivityLog, at: number): ActivitySummary
export function toSnapshot(summary: ActivitySummary, show: { screen: boolean; tracks: boolean }): SnapshotInput
export class ActivityMeter {
  constructor(log: ActivityLog, at: number)
  log: ActivityLog
  dirty: boolean
  update(state: MeterState, at: number): void
}
```

- Produces в `format.ts`: `formatSpent(sec: number): string`, `lastSeenText(at: number | null, now: number): string`.

`ActivityMeter.update` начисляет отрезок от прошлого вызова по **прошлому** состоянию в день закрытия отрезка и запоминает новое. Отрезок ограничен `MAX_SPAN_SEC`. Конструктор и смена даты удаляют дни старше недели. Даты сводки считаются через `new Date(y, m, d - i)`, а не вычитанием суток в миллисекундах.

- [ ] **Шаг 1: написать `tests/activity.test.ts`**

```ts
const T0 = new Date(2026, 9, 28, 12, 0, 0).getTime()
const on = (track: Track | null, active = false) => ({ track, active, enabled: true })

test('счётчик: играющий трек получает время, пауза нет', () => {
  const m = new ActivityMeter(emptyLog(), T0)
  m.update(on(song), T0)
  m.update(on(null), T0 + 10_000)
  m.update(on(null), T0 + 25_000)
  assert.equal(summarize(m.log, T0 + 25_000).listenSec, 10)
  assert.equal(m.dirty, true)
})

test('счётчик: сон компьютера не засчитывается', () => {
  const m = new ActivityMeter(emptyLog(), T0)
  m.update(on(song), T0)
  m.update(on(song), T0 + 8 * 3_600_000)
  assert.equal(summarize(m.log, T0 + 8 * 3_600_000).listenSec, 30)
})

test('счётчик: экранное время только при active', () => {
  const m = new ActivityMeter(emptyLog(), T0)
  m.update(on(null, true), T0)
  m.update(on(null, false), T0 + 5000)
  m.update(on(null, false), T0 + 15_000)
  assert.equal(summarize(m.log, T0 + 15_000).screenSec, 5)
})

test('счётчик: при enabled = false ничего не пишется', () => {
  const m = new ActivityMeter(emptyLog(), T0)
  m.update({ track: song, active: true, enabled: false }, T0)
  m.update({ track: song, active: true, enabled: false }, T0 + 10_000)
  assert.deepEqual(m.log, emptyLog())
  assert.equal(m.dirty, false)
})

test('счётчик: после полуночи время идёт в новый день, старые дни удаляются', () => {
  const log = emptyLog()
  log.days['2026-10-01'] = { listenSec: 5, screenSec: 0, tracks: {} }
  const night = new Date(2026, 9, 28, 23, 59, 55).getTime()
  const m = new ActivityMeter(log, night)
  m.update(on(song), night)
  m.update(on(song), night + 10_000)
  assert.equal(m.log.days['2026-10-29'].listenSec, 10)
  assert.equal(m.log.days['2026-10-01'], undefined)
})

test('сводка: 7 разных дат при переводе часов, от старых к новым', () => {
  const saved = process.env.TZ
  process.env.TZ = 'Europe/Berlin'
  const dates = summarize(emptyLog(), new Date(2026, 9, 27, 12).getTime()).days.map((d) => d.date)
  if (saved === undefined) delete process.env.TZ
  else process.env.TZ = saved
  assert.equal(new Set(dates).size, 7)
  assert.equal(dates[6], '2026-10-27')
})

test('журнал: испорченный файл не роняет плеер', () => {
  assert.deepEqual(loadLog(null), emptyLog())
  assert.deepEqual(loadLog({ days: 5 }), emptyLog())
  assert.deepEqual(loadLog({ days: { '2026-10-28': { listenSec: 'x' } } }), emptyLog())
})

test('снимок: скрытые поля не уходят', () => {
  const s = toSnapshot(summary, { screen: false, tracks: false })
  assert.equal('tracks' in s, false)
  assert.equal('trackCount' in s, false)
  assert.equal(s.days.some((d) => 'screenSec' in d), false)
})

test('снимок: путь к файлу не уходит', () => {
  const file = { ...song, source: 'local', filePath: 'C:\\Users\\Имя\\Music\\a.mp3' } as Track
  const s = toSnapshot(summaryWith([file]), { screen: true, tracks: true })
  assert.equal(JSON.stringify(s).includes('Users'), false)
  assert.equal(s.tracks?.[0].track.source, 'external')
})
```

Ещё тесты в том же файле, значения в скобках:

- `сводка: один трек за разные дни складывается, сортировка по убыванию` (трек за два дня: 100 и 50 секунд дают 150, он выше трека со 120).
- `снимок: треков не больше 20, секунды целые` (25 треков, дробные секунды).
- `снимок: parseSnapshot принимает результат toSnapshot`.
- `снимок: parseSnapshot отклоняет больше 7 дней, неверную дату и секунды вне 0..86400` (ответ `null`).
- `формат: formatSpent` (0 → `0 мин`, 30 → `меньше минуты`, 600 → `10 мин`, 3900 → `1 ч 5 мин`).
- `формат: lastSeenText` (`null` → `Не в сети`, 30 секунд → `Последний заход: только что`, 2 часа → `Последний заход: 2 часа назад`, 3 дня → `Последний заход: 3 дня назад`).

- [ ] **Шаг 2: убедиться, что тесты падают**

Run: `node --test tests/activity.test.ts`
Expected: FAIL, модуля нет.

- [ ] **Шаг 3: реализовать `protocol.ts`, `activity.ts` и `format.ts` по интерфейсам выше**

`toSnapshot` пропускает треки через `publicTrack` и берёт первые `SHARED_TRACKS`. `summarize` складывает только даты текущей недели.

- [ ] **Шаг 4: проверить**

Run: `npm test` и `npm run typecheck`
Expected: всё проходит.

---

### Задача 3: сервер, приватность и активность

**Files:**
- Modify: `server/app.ts`, `server/protocol.ts`
- Test: `tests/server.test.ts`

**Interfaces:**
- Consumes: типы и `parseSnapshot` из задачи 2.
- Produces: маршруты раздела 4 спецификации, кроме приглашений. `Friend.lastSeen: number | null`. `UserProfile` получает `lastSeen`, `activity: ActivitySnapshot | null`, `acceptsRequests: boolean`.

- [ ] **Шаг 1: написать тесты**

```ts
const SNAP = {
  days: [{ date: '2026-10-28', listenSec: 600, screenSec: 300 }],
  trackCount: 1,
  tracks: [{ track: track(1), sec: 600 }]
}
const setPrivacy = (u: { token: string }, patch: object) => api('PATCH', '/api/me/privacy', patch, u.token)
const activityOf = async (id: string, viewer: { token: string }) =>
  (await api('GET', `/api/users/${id}`, undefined, viewer.token)).body.activity

test('активность: по умолчанию никому, снимок не сохраняется', async () => {
  const { a, b } = await friends()
  assert.equal((await api('PUT', '/api/activity', SNAP, a.token)).status, 200)
  assert.equal(await activityOf(a.id, b), null)
  assert.equal(app.db.prepare('SELECT 1 FROM activity WHERE user_id = ?').get(a.id), undefined)
})

test('активность: выбор «никому» удаляет снимок, новая отправка ничего не хранит', async () => {
  const { a, b } = await friends()
  await setPrivacy(a, { activity: 'friends' })
  await api('PUT', '/api/activity', SNAP, a.token)
  await setPrivacy(a, { activity: 'nobody' })
  await api('PUT', '/api/activity', SNAP, a.token)
  assert.equal(await activityOf(a.id, b), null)
  assert.equal(app.db.prepare('SELECT 1 FROM activity WHERE user_id = ?').get(a.id), undefined)
})

test('статус: скрытый онлайн не виден другу и стирает последний заход', async () => {
  const { a, b } = await friends()
  await api('PUT', '/api/presence', { playing: true, track: track(1) }, a.token)
  await setPrivacy(a, { online: false })
  await api('PUT', '/api/presence', { playing: true, track: track(1) }, a.token)
  const friend = (await api('GET', '/api/friends', undefined, b.token)).body.friends[0]
  assert.equal(friend.online, false)
  assert.equal(friend.listening, null)
  assert.equal(friend.lastSeen, null)
})
```

Ещё тесты в том же файле, ожидание в скобках:

- `активность: «друзья» видна другу, но не постороннему` (другу объект, постороннему `null`).
- `активность: «все» видна постороннему`.
- `активность: удаление из друзей закрывает доступ сразу` (`null` при `activity: 'friends'`).
- `активность: снятые галочки убирают поля при чтении` (снимок с полями, `activityTracks: false` убирает `tracks` и `trackCount`, `activityScreen: false` убирает `screenSec`).
- `активность: неверный снимок отвечает 400`.
- `активность: снимок без обновления 7 дней удаляется` (сдвиг `clock`, `app.cleanup()`, строки нет).
- `приватность: значения по умолчанию и неверное значение` (`GET` равен `DEFAULT_PRIVACY`, `{ lastSeen: 'x' }` даёт 400).
- `поиск: скрытый человек не находится, сам искать может`.
- `заявки: при запрете новая заявка 403, встречная принимается` (`acceptsRequests: false` в профиле).
- `последний заход: друзья видят, посторонний нет, «никто» стирает, «все» открывает`.
- `последний заход: старше 30 дней удаляется`.
- `профиль: удаление уносит настройки и снимок` (строк в `privacy` и `activity` нет).

- [ ] **Шаг 2: убедиться, что новые тесты падают**

Run: `node --test tests/server.test.ts`
Expected: FAIL на новых тестах, старые проходят.

- [ ] **Шаг 3: реализовать**

Таблицы `privacy` и `activity` добавить в `SCHEMA` по спецификации. Помощники внутри `createApp`:

- `privacyOf(id: string): Privacy`, нет строки значит `DEFAULT_PRIVACY`.
- `audienceAllows(audience: Audience, relation: Relation): boolean`, при `self` всегда истина.
- `activityFor(id: string, relation: Relation): ActivitySnapshot | null`, убирает поля по `activityScreen` и `activityTracks`.
- `lastSeenFor(id: string, relation: Relation): number | null`.

`PATCH /api/me/privacy` принимает только известные поля и при неверном значении отвечает 400 `Настройка приватности указана неверно.` Значения `online: false`, `lastSeen: 'nobody'` и `activity: 'nobody'` сразу удаляют соответствующие данные. `PUT /api/presence` записывает `last_seen_at` через `INSERT … ON CONFLICT(user_id) DO UPDATE`. Константы `ACTIVITY_TTL_MS = 7 * 86_400_000`, `LAST_SEEN_TTL_MS = 30 * 86_400_000` используются в `cleanup`.

- [ ] **Шаг 4: проверить**

Run: `npm test` и `npm run typecheck`
Expected: всё проходит.

---

### Задача 4: сервер, приглашения в плейлисты

**Files:**
- Modify: `server/app.ts`, `server/protocol.ts`
- Test: `tests/server.test.ts`

**Interfaces:**
- Consumes: `privacyOf` из задачи 3.
- Produces: `PlaylistInvite { playlist: Pick<SharedPlaylistInfo, 'id' | 'name' | 'trackCount' | 'covers'>; from: PublicUser; createdAt: number }`. `POST /api/playlists/:id/members` отвечает `SharedPlaylistInfo & { invited: boolean }`.

- [ ] **Шаг 1: написать тесты**

```ts
test('приглашения: «спрашивать» не добавляет до согласия', async () => {
  const { a, b } = await friends()
  await setPrivacy(b, { playlistInvites: 'ask' })
  const id = (await api('POST', '/api/playlists', { name: 'Вместе' }, a.token)).body.id
  const sent = await api('POST', `/api/playlists/${id}/members`, { userId: b.id }, a.token)
  assert.equal(sent.body.invited, true)
  assert.equal((await api('GET', `/api/playlists/${id}`, undefined, b.token)).status, 404)
  const [invite] = (await api('GET', '/api/invites', undefined, b.token)).body
  assert.equal(invite.playlist.name, 'Вместе')
  assert.equal(invite.from.id, a.id)
  assert.equal((await api('POST', `/api/invites/${id}`, undefined, b.token)).status, 200)
  assert.equal((await api('GET', `/api/playlists/${id}`, undefined, b.token)).status, 200)
  assert.deepEqual((await api('GET', '/api/invites', undefined, b.token)).body, [])
})
```

Ещё тесты в том же файле, ожидание в скобках:

- `приглашения: «сразу» добавляет как раньше` (`invited: false`, человек в `members`).
- `приглашения: отклонение не добавляет и убирает из списка`.
- `приглашения: «никто» отвечает 403 и удаляет ожидающие`.
- `приглашения: чужое приглашение принять нельзя` (404).
- `приглашения: предел участников проверяется при принятии` (плейлист заполнен до `MAX_PLAYLIST_MEMBERS`, ответ 400).
- `приглашения: удаление из друзей и удаление плейлиста отменяют их` (`GET /api/invites` пуст).

- [ ] **Шаг 2: убедиться, что новые тесты падают**

Run: `node --test tests/server.test.ts`
Expected: FAIL на новых тестах.

- [ ] **Шаг 3: реализовать таблицу `playlist_invites` и маршруты из спецификации**

При режиме `deny` ответ 403 `Этот человек не принимает приглашения в плейлисты.` `DELETE /api/friends/:id` удаляет приглашения между этими людьми в обе стороны. Смена настройки на `deny` удаляет ожидающие приглашения человека.

- [ ] **Шаг 4: проверить**

Run: `npm test` и `npm run typecheck`
Expected: всё проходит, старые тесты `/members` тоже.

---

### Задача 5: счётчик в главном процессе

**Files:**
- Create: `src/main/activity.ts`
- Modify: `src/main/index.ts`, `src/main/store.ts`, `src/shared/types.ts`, `src/preload/index.ts`

**Interfaces:**
- Consumes: `ActivityMeter`, `loadLog`, `summarize`, `IDLE_LIMIT_SEC` из задачи 2.
- Produces:

```ts
// src/main/activity.ts
export function initActivity(deps: { focused(): boolean; enabled(): boolean }): void
export function syncActivity(playback?: PlaybackState): void
export function activitySummary(): ActivitySummary
export function clearActivity(): Promise<void>
export function stopActivity(): void
// NoctaApi
activity(): Promise<ActivitySummary>
clearActivity(): Promise<void>
```

Модуль импортирует Electron и в `npm test` не входит. Поведение проверяется в задаче 10.

- [ ] **Шаг 1: добавить `JsonFile.writeSync(data: T): void`**

Записывает через временный файл и `renameSync`. Асинхронная запись при выходе не успевает завершиться.

- [ ] **Шаг 2: написать `src/main/activity.ts`**

`syncActivity` формирует `MeterState`: `track` есть при `playback.playing && !playback.loading`, `active` равно `focused() && powerMonitor.getSystemIdleTime() < IDLE_LIMIT_SEC`, `enabled` из `deps`. Таймер раз в 15 секунд и `unref()`. Запись раз в 60 секунд, если `meter.dirty`. `stopActivity` закрывает отрезок и вызывает `writeSync`, без `initActivity` ничего не делает.

- [ ] **Шаг 3: подключить**

`win.on('focus')` и `win.on('blur')` вызывают `syncActivity`. `playback-state` вызывает `syncActivity(state)`. `updateSettings` вызывает его при смене `activityTracking` и `privateMode`. `initActivity` в `startApp`, `stopActivity` в `before-quit`. Обработчики `activity` и `clearActivity` пока без сервера, в задаче 6 к ним добавится удаление снимка. Обновить `NoctaApi` и preload.

- [ ] **Шаг 4: проверить**

Run: `npm run typecheck` и `npm run build`
Expected: без ошибок.

---

### Задача 6: синхронизация с сервером

**Files:**
- Modify: `src/main/online.ts`, `src/main/index.ts`

**Interfaces:**
- Consumes: `activitySummary` из задачи 5, `toSnapshot` из задачи 2, маршруты задачи 3.
- Produces:

```ts
initOnline(lost: () => void, summary: () => ActivitySummary): void
setPrivateMode(on: boolean): void
deleteActivity(): Promise<void>
```

- [ ] **Шаг 1: добавить состояние**

Переменные `privacy = DEFAULT_PRIVACY`, `privateMode = false`, `privacyReady = false`, `activityTimer`. Функция `presenceAllowed()` истинна при `privacyReady && !privateMode && privacy.online`. Пока настройки не получены, статус не отправляется: скрытый человек не должен появиться в сети при запуске.

- [ ] **Шаг 2: получить настройки при старте и входе**

`initOnline` и `signIn` вызывают `GET /api/me/privacy`, при ошибке остаётся `DEFAULT_PRIVACY`. Затем запускается статус, сразу вызывается `pushActivity` и стартует таймер снимка `ACTIVITY_PUSH_MS = 300_000`.

- [ ] **Шаг 3: написать отправку**

`sendPresence` проверяет `presenceAllowed()`. `pushActivity` выходит при отсутствии входа, `privateMode` или `privacy.activity === 'nobody'`, иначе `PUT /api/activity` со снимком, ошибки молча. `call()` при `PATCH /api/me/privacy` сохраняет ответ в `privacy`, затем вызывает `sendPresence` и `pushActivity`.

- [ ] **Шаг 4: приватный режим и выход**

`setPrivateMode(true)` отправляет `DELETE /api/presence`, `setPrivateMode(false)` сразу отправляет статус и снимок. `signOut` удаляет ещё и `/api/activity`. `signOut` и `drop` сбрасывают `privacy`, `privacyReady` и таймер. `deleteActivity` при входе вызывает `DELETE /api/activity` и пропускает ошибку наружу.

- [ ] **Шаг 5: подключить в `index.ts`**

`setPrivateMode(settings.privateMode)` перед `initOnline` и при смене настройки. Обработчик `clearActivity` стирает журнал, затем вызывает `online.deleteActivity()`.

- [ ] **Шаг 6: проверить**

Run: `npm run typecheck` и `npm run build`
Expected: без ошибок.

---

### Задача 7: вкладка «Активность»

**Files:**
- Create: `src/renderer/src/pages/Activity.tsx`
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/store/ui.ts`, `src/renderer/src/store/library.ts`, `src/renderer/src/components/Chrome.tsx`, `src/renderer/src/styles.css`

**Interfaces:**
- Consumes: `window.nocta.activity()`, `formatSpent`.
- Produces:

```ts
export interface ActivityData {
  days: { date: string; listenSec: number; screenSec?: number }[]
  trackCount?: number
  tracks?: { track: Track; sec: number }[]
}
export function ActivityView(props: { data: ActivityData }): ReactNode
export function ActivityPage(): ReactNode
```

Перед вёрсткой прочитать навыки `dataviz` и `frontend-ui-engineering`. Классы для e2e: `.activity-tile`, `.activity-bar`, `.activity-track`.

- [ ] **Шаг 1: добавить маршрут**

`{ name: 'activity' }` в `Route`, ветка в `App.tsx`, заголовок «Активность» в `TITLES`, пункт в `MIDDLE` после «Онлайн» со значком `ChartNoAxesColumn`.

- [ ] **Шаг 2: написать `ActivityView`**

Плитки считаются из `days`. Плитка экранного времени и серия графика скрыты, если нет `screenSec`. Плитка треков скрыта без `trackCount`. График: 7 групп по две полосы, подпись дня из `date` через местную дату, общий `aria-label` с итогами. Список: `Cover`, название, исполнитель, `formatSpent`, полоска относительно первого места, нажатие вызывает `playTracks`.

- [ ] **Шаг 3: написать `ActivityPage`**

Запрос при открытии и раз в 30 секунд. На своей странице показывать до 50 треков. Пустое состояние «Пока нет данных». При `privateMode` или выключенной статистике полоска с пояснением, что запись остановлена.

- [ ] **Шаг 4: приватный режим в медиатеке и заголовке**

`pushHistory` и `recordPlay` выходят при `keepHistory === false` или `privateMode === true`. В `TitleBar` при `privateMode` кнопка со значком `EyeOff` и подписью «Выключить приватный режим», она вызывает `update({ privateMode: false })`.

- [ ] **Шаг 5: проверить**

Run: `npm run typecheck` и `npm run build`
Expected: без ошибок.

---

### Задача 8: раздел настроек «Приватность»

**Files:**
- Modify: `src/renderer/src/pages/Settings.tsx`, `src/renderer/src/components/ui.tsx`, `src/renderer/src/styles.css`

**Interfaces:**
- Consumes: `api` из `store/online.ts`, `window.nocta.clearActivity()`, `Privacy`.
- Produces: `openSettings(category: string): void` экспортируется из `Settings.tsx`, ставит категорию и открывает маршрут `settings`. `Toggle` и `Segmented` принимают `disabled?: boolean`.

- [ ] **Шаг 1: добавить категорию**

`{ id: 'privacy', label: 'Приватность', icon: Shield, render: () => <PrivacySection /> }` после «Система». Группа `Discord` уходит из `SystemSection`.

- [ ] **Шаг 2: написать локальную часть `PrivacySection`**

`BoolRow` для `privateMode`, `discordPresence`, `activityTracking`. Строка «Удалить статистику» с `askConfirm`, ошибка показывается через `toast`.

- [ ] **Шаг 3: написать `OnlinePrivacy`**

Без входа подсказка и переход на вкладку «Онлайн». С входом загрузка `GET /api/me/privacy`. Ошибка загрузки: текст «Обновите сервер». Смена значения: `PATCH`, состояние из ответа, ошибка через `toast`.

Строки и подписи вариантов из таблицы спецификации: аудитория `Все / Друзья / Никто`, активность `Никому / Друзьям / Всем`, приглашения `Сразу / Спрашивать / Никто`. Строки «что я слушаю» и «Последний заход» отключены с пояснением, пока `online === false`. Переключатели экранного времени и треков видны, только если активность открыта.

- [ ] **Шаг 4: проверить**

Run: `npm run typecheck` и `npm run build`
Expected: без ошибок.

---

### Задача 9: онлайн-страницы

**Files:**
- Modify: `src/renderer/src/pages/Online.tsx`, `src/renderer/src/pages/Activity.tsx`, `src/renderer/src/store/online.ts`, `src/renderer/src/components/Chrome.tsx`, `src/renderer/src/styles.css`

**Interfaces:**
- Consumes: `ActivityView` из задачи 7, `openSettings` из задачи 8, `parseSnapshot`, `PlaylistInvite`, `lastSeenText`.
- Produces: `useOnline` получает `invites: PlaylistInvite[]`.

- [ ] **Шаг 1: приглашения в хранилище**

`refresh` запрашивает `/api/invites` с `.catch(() => [])`: старый сервер не должен ломать весь опрос. Новое приглашение показывает `toast`. `SIGNED_OUT` содержит `invites: []`. В `RailButton` значок для `library` равен числу приглашений.

- [ ] **Шаг 2: интерфейс приглашений**

В `SharedTab` над сеткой список приглашений с кнопками «Принять» и «Отклонить». В `InviteDialog` при `invited: true` показать `Приглашение отправлено`.

- [ ] **Шаг 3: статус и заявки**

`statusText` берёт `lastSeenText` вместо «Не в сети». На странице человека для `relation: 'none'` кнопка «В друзья» заменяется текстом `Не принимает заявки`, если `acceptsRequests === false`. У постороннего при открытом `lastSeen` показывается последний заход.

- [ ] **Шаг 4: активность в профиле**

На `UserPage` после блока «Сейчас слушает» секция «Активность за неделю» с `ActivityView`. Данные проходят `parseSnapshot`, треки `playable`. Подсказка секции: время обновления.

- [ ] **Шаг 5: убрать переключатель из профиля**

Группа «Приватность» в `ProfilePage` остаётся с одной кнопкой «Настройки приватности», она вызывает `openSettings('privacy')`. Лишние `share` и `update` убрать, если больше нигде не используются.

- [ ] **Шаг 6: строка «Кому видно» на вкладке активности**

В `ActivityPage` при входе в аккаунт запросить `GET /api/me/privacy` и показать над данными «Кому видно: никому», «друзьям» или «всем» с кнопкой, которая вызывает `openSettings('privacy')`. Без входа и при ошибке запроса строки нет.

- [ ] **Шаг 7: проверить**

Run: `npm run typecheck` и `npm run build`
Expected: без ошибок.

---

### Задача 10: сквозная проверка, документы, выпуск

**Files:**
- Modify: `tests/e2e/smoke.mjs`, `tests/e2e/online.mjs`, `package.json`, `README.md`, `server/README.md`, `CONTEXT.md`

- [ ] **Шаг 1: обновить `smoke.mjs`**

В шаге Discord ожидать `a.activity?.state?.startsWith('На паузе')` вместо пустого статуса. Новые проверки:

- `Discord: без трека виден статус Nocta`, в начале запуска, до первого трека.
- `приватный режим: статус убран, счётчик и история стоят, значок в заголовке`.
- `активность: играющий трек попадает во вкладку`: играть, дождаться 16 секунд, открыть вкладку, `.activity-track` не пуст, скриншот.
- `настройки: раздел Приватность` без входа, скриншот.

- [ ] **Шаг 2: обновить `online.mjs`**

Строки 258 и 260 открывают Настройки → Приватность вместо профиля. Новые проверки:

- `приватность: активность друзьям видна в профиле, никому скрыта`.
- `приватность: скрытый статус и последний заход`.
- `приватность: приглашение в плейлист с согласием`: Б выбирает «Спрашивать», А приглашает, Б принимает на вкладке «Общие», скриншот.

- [ ] **Шаг 3: запустить всё**

Run: `npm run typecheck`, `npm test`, `npm run build`, `node tests/e2e/smoke.mjs`, `node tests/e2e/online.mjs`
Expected: без FAIL. Новая ошибка страницы в списке `pageErrors` считается падением. Шаг про единственную ожидаемую ошибку 403 в смоуке не менять.

- [ ] **Шаг 4: обновить документы**

`README.md`: разделы «Статус в Discord», новые «Активность» и «Приватность», «Онлайн-режим», таблица проверок. `server/README.md`: строки таблицы «Что хранится» про снимок, настройки, последний заход и приглашения. `CONTEXT.md`: текущее состояние, запрос 8 дословно, решения, журнал сессии, что не проверено. Запись «на паузе статус убирается» заменить новым решением.

- [ ] **Шаг 5: поднять версию**

`package.json`: `0.3.0`.

- [ ] **Шаг 6: собрать в `dist`**

Перед запуском проверить `tasklist`. Если `Nocta.exe` запущена, попросить пользователя закрыть её и ждать ответа.

Run: `npm run dist`, затем `node tests/e2e/installer.mjs`
Expected: код выхода 0, есть свежий `dist\Nocta-Setup-0.3.0.exe`, тест установщика проходит на этой сборке. Падение `npm run dist` останавливает шаг: тест иначе проверит старую сборку.

- [ ] **Шаг 7: обновить память проекта**

`nocta-player-project.md`: версия и новые возможности. Сообщить пользователю, что внешний вид статуса в настоящем Discord проверяется только глазами.
