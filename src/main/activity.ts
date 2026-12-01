import { powerMonitor } from 'electron'
import { ActivityMeter, emptyLog, IDLE_LIMIT_SEC, loadLog, mergeActivityLogs, summarize, type ActivityLog, type ActivitySummary } from '../shared/activity'
import type { PlaybackState, Track } from '../shared/types'
import { JsonFile } from './store'

const TICK_MS = 15000
const SAVE_MS = 60000

interface Deps {
  focused(): boolean
  enabled(): boolean
}

const file = new JsonFile<unknown>('activity.json')

let meter: ActivityMeter | null = null
let deps: Deps | null = null
let playing: Track | null = null

function save(): void {
  if (!meter?.dirty) return
  meter.dirty = false
  void file.write(meter.log)
}

/** Закрывает текущий отрезок. Вызывается таймером и при каждом событии, которое меняет то, что считается. */
export function syncActivity(playback?: PlaybackState): void {
  if (!meter || !deps) return
  if (playback) playing = playback.playing && !playback.loading ? (playback.track ?? null) : null
  const focused = deps.focused()
  // Когда окно не в фокусе, системный таймер простоя не нужен: лишний вызов ОС в фоне не делаем.
  const active = focused && powerMonitor.getSystemIdleTime() < IDLE_LIMIT_SEC
  meter.update({ track: playing, active, enabled: deps.enabled() }, Date.now())
}

export function initActivity(next: Deps): void {
  deps = next
  meter = new ActivityMeter(loadLog(file.read()), Date.now())
  setInterval(() => syncActivity(), TICK_MS).unref()
  setInterval(save, SAVE_MS).unref()
  syncActivity()
}

export function activitySummary(): ActivitySummary {
  syncActivity()
  return summarize(meter?.log ?? emptyLog(), Date.now())
}

export function activityLog(): ActivityLog {
  syncActivity()
  return meter?.log ?? emptyLog()
}

export async function mergeActivity(raw: unknown): Promise<void> {
  const incoming = loadLog(raw)
  const merged = mergeActivityLogs(activityLog(), incoming, Date.now())
  meter = new ActivityMeter(merged, Date.now())
  syncActivity()
  await file.write(merged)
}

export async function clearActivity(): Promise<void> {
  meter = new ActivityMeter(emptyLog(), Date.now())
  syncActivity()
  await file.write(emptyLog())
}

export function stopActivity(): void {
  if (!meter) return
  syncActivity()
  try {
    file.writeSync(meter.log)
  } catch {
    // Диск недоступен при выходе: теряются последние минуты статистики, программа закрывается спокойно.
  }
}
