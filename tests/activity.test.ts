import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatSpent, lastSeenText } from '../src/renderer/src/lib/format.ts'
import { ActivityMeter, emptyLog, loadLog, mergeActivityLogs, summarize, toSnapshot, type ActivitySummary } from '../src/shared/activity.ts'
import type { Track } from '../src/shared/types.ts'
import { parseSnapshot } from '../server/protocol.ts'

const T0 = new Date(2026, 9, 28, 12, 0, 0).getTime()
const HOUR = 3_600_000

const make = (n: number, extra: Partial<Track> = {}): Track => ({
  id: `deezer:${n}`,
  source: 'deezer',
  sourceId: String(n),
  title: `Песня ${n}`,
  artist: 'Группа',
  ...extra
})
const song = make(1)
const on = (track: Track | null, active = false) => ({ track, active, enabled: true })

/** Каждый трек играет 10 секунд. */
function summaryWith(tracks: Track[]): ActivitySummary {
  const meter = new ActivityMeter(emptyLog(), T0)
  let at = T0
  for (const track of tracks) {
    meter.update(on(track, true), at)
    at += 10_000
  }
  meter.update(on(null), at)
  return summarize(meter.log, at)
}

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
  m.update(on(song), T0 + 8 * HOUR)
  assert.equal(summarize(m.log, T0 + 8 * HOUR).listenSec, 30)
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

test('счётчик: чужой идентификатор __proto__ не портит объекты', () => {
  const m = new ActivityMeter(emptyLog(), T0)
  m.update(on(make(2, { id: '__proto__' })), T0)
  m.update(on(null), T0 + 10_000)
  assert.equal(({} as { sec?: number }).sec, undefined)
  assert.equal(summarize(m.log, T0 + 10_000).listenSec, 10)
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

test('сводка: один трек за разные дни складывается, сортировка по убыванию', () => {
  const log = emptyLog()
  log.days['2026-10-27'] = { listenSec: 100, screenSec: 0, tracks: { [song.id]: { track: song, sec: 100 } } }
  log.days['2026-10-28'] = {
    listenSec: 170,
    screenSec: 0,
    tracks: { [song.id]: { track: song, sec: 50 }, 'deezer:2': { track: make(2), sec: 120 } }
  }
  const { tracks, trackCount, listenSec } = summarize(log, T0)
  assert.deepEqual(
    tracks.map((t) => [t.track.id, t.sec]),
    [
      ['deezer:1', 150],
      ['deezer:2', 120]
    ]
  )
  assert.equal(trackCount, 2)
  assert.equal(listenSec, 270)
})

test('журнал: испорченный файл не роняет плеер', () => {
  assert.deepEqual(loadLog(null), emptyLog())
  assert.deepEqual(loadLog({ days: 5 }), emptyLog())
  assert.deepEqual(loadLog({ days: { '2026-10-28': { listenSec: 'x' } } }), emptyLog())
  assert.deepEqual(loadLog({ days: { 'не дата': { listenSec: 1, screenSec: 1, tracks: {} } } }), emptyLog())
})

test('журнал: хорошие дни остаются рядом с плохими', () => {
  const good = { listenSec: 1, screenSec: 2, tracks: { [song.id]: { track: song, sec: 1 } } }
  const log = loadLog({ days: { '2026-10-27': good, '2026-10-28': { listenSec: 1, screenSec: 1, tracks: { a: { sec: 1 } } } } })
  assert.deepEqual(log, { days: { '2026-10-27': good } })
})

test('снимок: скрытые поля не уходят', () => {
  const s = toSnapshot(summaryWith([song]), { screen: false, tracks: false })
  assert.equal('tracks' in s, false)
  assert.equal('trackCount' in s, false)
  assert.equal(s.days.some((d) => 'screenSec' in d), false)
})

test('снимок: разрешённые поля уходят', () => {
  const s = toSnapshot(summaryWith([song]), { screen: true, tracks: true })
  assert.equal(s.tracks?.[0].sec, 10)
  assert.equal(s.trackCount, 1)
  assert.equal(s.days.at(-1)?.screenSec, 10)
})

test('снимок: путь к файлу не уходит', () => {
  const file = make(3, { source: 'local', filePath: 'C:\\Users\\Имя\\Music\\a.mp3', sourceId: 'C:\\Users\\Имя\\Music\\a.mp3' })
  const s = toSnapshot(summaryWith([file]), { screen: true, tracks: true })
  assert.equal(JSON.stringify(s).includes('Users'), false)
  assert.equal(s.tracks?.[0].track.source, 'external')
})

test('снимок: треков не больше 20, секунды целые', () => {
  const summary = summaryWith(Array.from({ length: 25 }, (_, i) => make(i + 1)))
  summary.tracks[0].sec = 12.7
  summary.days[6].listenSec = 99.4
  const s = toSnapshot(summary, { screen: true, tracks: true })
  assert.equal(s.tracks?.length, 20)
  assert.equal(s.trackCount, 25)
  assert.equal(s.tracks?.[0].sec, 13)
  assert.equal(s.days[6].listenSec, 99)
})

test('снимок: parseSnapshot принимает результат toSnapshot', () => {
  const s = toSnapshot(summaryWith([song]), { screen: true, tracks: true })
  assert.deepEqual(parseSnapshot(JSON.parse(JSON.stringify(s))), s)
})

test('снимок: parseSnapshot отклоняет больше 7 дней, неверную дату и секунды вне 0..86400', () => {
  const day = { date: '2026-10-28', listenSec: 1 }
  assert.equal(parseSnapshot({ days: Array(8).fill(day) }), null)
  assert.equal(parseSnapshot({ days: [{ ...day, date: '28.10.2026' }] }), null)
  assert.equal(parseSnapshot({ days: [{ ...day, listenSec: 86401 }] }), null)
  assert.equal(parseSnapshot({ days: [{ ...day, listenSec: -1 }] }), null)
  assert.equal(parseSnapshot({ days: [{ ...day, screenSec: 1.5 }] }), null)
  assert.equal(parseSnapshot({ days: 'нет' }), null)
  assert.equal(parseSnapshot(null), null)
})

test('снимок: parseSnapshot убирает лишние поля и больше 20 треков не принимает', () => {
  const parsed = parseSnapshot({ days: [{ date: '2026-10-28', listenSec: 1, secret: 'x' }], extra: 'y' })
  assert.deepEqual(parsed, { days: [{ date: '2026-10-28', listenSec: 1 }] })
  const tracks = Array.from({ length: 21 }, (_, i) => ({ track: make(i), sec: 1 }))
  assert.equal(parseSnapshot({ days: [], tracks }), null)
})

test('снимок: parseSnapshot не пропускает путь к файлу у чужого трека', () => {
  const track = make(1, { source: 'local', filePath: 'C:\\Users\\Имя\\a.mp3', sourceId: 'C:\\Users\\Имя\\a.mp3' })
  const parsed = parseSnapshot({ days: [], tracks: [{ track, sec: 1 }] })
  assert.equal(JSON.stringify(parsed).includes('Users'), false)
})

test('формат: formatSpent', () => {
  assert.equal(formatSpent(0), '0 мин')
  assert.equal(formatSpent(30), 'меньше минуты')
  assert.equal(formatSpent(600), '10 мин')
  assert.equal(formatSpent(3900), '1 ч 5 мин')
  assert.equal(formatSpent(7200), '2 ч')
})

test('формат: lastSeenText', () => {
  const now = T0
  assert.equal(lastSeenText(null, now), 'Не в сети')
  assert.equal(lastSeenText(now - 30_000, now), 'Последний заход: только что')
  assert.equal(lastSeenText(now - 5 * 60_000, now), 'Последний заход: 5 минут назад')
  assert.equal(lastSeenText(now - 2 * HOUR, now), 'Последний заход: 2 часа назад')
  assert.equal(lastSeenText(now - 3 * 24 * HOUR, now), 'Последний заход: 3 дня назад')
})

test('слияние активности с другого устройства не теряет дни и не занижает счётчики', () => {
  const local = {
    days: {
      '2026-10-28': { listenSec: 120, screenSec: 200, tracks: { [song.id]: { track: song, sec: 120 } } }
    }
  }
  const song2 = make(2)
  const incoming = {
    days: {
      '2026-10-28': {
        listenSec: 300,
        screenSec: 100,
        tracks: { [song.id]: { track: song, sec: 90 }, [song2.id]: { track: song2, sec: 180 } }
      },
      '2026-10-27': { listenSec: 60, screenSec: 60, tracks: { [song2.id]: { track: song2, sec: 60 } } }
    }
  }
  const merged = mergeActivityLogs(local, incoming, T0)
  assert.equal(merged.days['2026-10-28'].listenSec, 300)
  assert.equal(merged.days['2026-10-28'].screenSec, 200)
  assert.equal(merged.days['2026-10-28'].tracks[song.id].sec, 120)
  assert.equal(merged.days['2026-10-28'].tracks[song2.id].sec, 180)
  assert.equal(merged.days['2026-10-27'].listenSec, 60)
})
