import { publicTrack, SHARED_TRACKS, type ActivitySnapshot } from '../../server/protocol.ts'
import type { Track } from './types.ts'

export const DAYS_KEPT = 7
/** Сон компьютера таймер не видит: длинный промежуток нельзя считать прослушиванием. */
export const MAX_SPAN_SEC = 30
export const IDLE_LIMIT_SEC = 300
const MAX_DAY_SEC = 86_400
const DATE_RULE = /^\d{4}-\d{2}-\d{2}$/

export interface DayTrack {
  track: Track
  sec: number
}

export interface ActivityDay {
  listenSec: number
  screenSec: number
  tracks: Record<string, DayTrack>
}

export interface ActivityLog {
  days: Record<string, ActivityDay>
}

export interface ActivitySummary {
  days: { date: string; listenSec: number; screenSec: number }[]
  listenSec: number
  screenSec: number
  trackCount: number
  tracks: DayTrack[]
}

export interface MeterState {
  track: Track | null
  active: boolean
  enabled: boolean
}

export const emptyLog = (): ActivityLog => ({ days: {} })

const isSeconds = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0

function isDay(raw: unknown): raw is ActivityDay {
  const day = raw as Partial<ActivityDay> | null
  if (!isSeconds(day?.listenSec) || !isSeconds(day?.screenSec)) return false
  if (typeof day?.tracks !== 'object' || day.tracks === null) return false
  return Object.values(day.tracks).every((t) => isSeconds(t?.sec) && typeof t?.track?.id === 'string')
}

/** Файл могли испортить: плохой день теряется, а плеер продолжает работать. */
export function loadLog(raw: unknown): ActivityLog {
  const days = (raw as ActivityLog | null)?.days
  const log = emptyLog()
  if (typeof days !== 'object' || days === null) return log
  for (const [date, day] of Object.entries(days)) {
    if (DATE_RULE.test(date) && isDay(day)) log.days[date] = day
  }
  return log
}

const pad = (n: number) => String(n).padStart(2, '0')
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function dateKey(at: number): string {
  return keyOf(new Date(at))
}

/** Сутки при переводе часов длятся 23 или 25 часов, поэтому даты считает календарь. */
function weekDates(at: number): string[] {
  const now = new Date(at)
  return Array.from({ length: DAYS_KEPT }, (_, i) =>
    keyOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (DAYS_KEPT - 1 - i)))
  )
}

function prune(log: ActivityLog, at: number): void {
  const oldest = weekDates(at)[0]
  for (const date of Object.keys(log.days)) if (date < oldest) delete log.days[date]
}

/** Слияние журналов активности с разных устройств или из резервной копии без потери и двойного счёта. */
export function mergeActivityLogs(local: ActivityLog, incoming: ActivityLog, at = Date.now()): ActivityLog {
  const out = emptyLog()
  const dates = new Set([...Object.keys(local.days), ...Object.keys(incoming.days)])
  for (const date of dates) {
    if (!DATE_RULE.test(date)) continue
    const a = local.days[date]
    const b = incoming.days[date]
    if (!a && !b) continue
    const tracks: Record<string, DayTrack> = {}
    for (const [id, entry] of Object.entries(a?.tracks ?? {})) tracks[id] = { ...entry }
    for (const [id, entry] of Object.entries(b?.tracks ?? {})) {
      const prev = tracks[id]
      if (!prev || entry.sec > prev.sec) tracks[id] = { ...entry }
    }
    out.days[date] = {
      listenSec: Math.min(MAX_DAY_SEC, Math.max(a?.listenSec ?? 0, b?.listenSec ?? 0)),
      screenSec: Math.min(MAX_DAY_SEC, Math.max(a?.screenSec ?? 0, b?.screenSec ?? 0)),
      tracks
    }
  }
  prune(out, at)
  return out
}

export function summarize(log: ActivityLog, at: number): ActivitySummary {
  const tracks = new Map<string, DayTrack>()
  const days = weekDates(at).map((date) => {
    const day = log.days[date]
    for (const { track, sec } of Object.values(day?.tracks ?? {})) {
      tracks.set(track.id, { track, sec: (tracks.get(track.id)?.sec ?? 0) + sec })
    }
    return { date, listenSec: day?.listenSec ?? 0, screenSec: day?.screenSec ?? 0 }
  })
  return {
    days,
    listenSec: days.reduce((sum, d) => sum + d.listenSec, 0),
    screenSec: days.reduce((sum, d) => sum + d.screenSec, 0),
    trackCount: tracks.size,
    tracks: [...tracks.values()].sort((a, b) => b.sec - a.sec)
  }
}

const daySec = (sec: number) => Math.min(MAX_DAY_SEC, Math.round(sec))

/** То, что скрыто настройками, в снимок не попадает: на сервер это не уходит вовсе. */
export function toSnapshot(summary: ActivitySummary, show: { screen: boolean; tracks: boolean }): ActivitySnapshot {
  const snapshot: ActivitySnapshot = {
    days: summary.days.map(({ date, listenSec, screenSec }) => ({
      date,
      listenSec: daySec(listenSec),
      ...(show.screen ? { screenSec: daySec(screenSec) } : {})
    }))
  }
  if (show.tracks) {
    snapshot.trackCount = summary.trackCount
    snapshot.tracks = summary.tracks
      .flatMap(({ track, sec }) => {
        const shared = publicTrack(track)
        return shared ? [{ track: shared, sec: Math.round(sec) }] : []
      })
      .slice(0, SHARED_TRACKS)
  }
  return snapshot
}

/** Каждый вызов начисляет прошедший отрезок по прошлому состоянию и запоминает новое. */
export class ActivityMeter {
  log: ActivityLog
  dirty = false
  private state: MeterState = { track: null, active: false, enabled: false }
  private lastAt: number
  private lastDate: string

  constructor(log: ActivityLog, at: number) {
    this.log = log
    this.lastAt = at
    this.lastDate = dateKey(at)
    prune(log, at)
  }

  update(next: MeterState, at: number): void {
    const span = Math.min(MAX_SPAN_SEC, Math.max(0, (at - this.lastAt) / 1000))
    const { track, active, enabled } = this.state
    if (enabled && span > 0 && (track || active)) this.credit(span, track, active, at)
    this.state = next
    this.lastAt = at
  }

  private credit(span: number, track: Track | null, active: boolean, at: number): void {
    const date = dateKey(at)
    if (date !== this.lastDate) {
      this.lastDate = date
      prune(this.log, at)
    }
    const day = (this.log.days[date] ??= { listenSec: 0, screenSec: 0, tracks: {} })
    if (active) day.screenSec += span
    if (track) {
      day.listenSec += span
      // Идентификатор трека мог прийти от другого человека: «__proto__» не должен достать прототип объекта.
      const seen = Object.hasOwn(day.tracks, track.id) ? day.tracks[track.id].sec : 0
      day.tracks[track.id] = { track, sec: seen + span }
    }
    this.dirty = true
  }
}
