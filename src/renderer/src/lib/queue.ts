import type { Track } from '../../../shared/types'

/**
 * Очередь после выключения перемешивания: исходный порядок, но только те треки, что ещё в очереди,
 * а добавленные после перемешивания (вручную или бесконечной лентой) встают в конец в своём порядке.
 * Сами записи берутся из нынешней очереди: к ним за это время могли дописать обложку и длительность.
 */
export function unshuffledQueue(original: Track[], queue: Track[]): Track[] {
  const left = new Map<string, Track[]>()
  for (const track of queue) left.set(track.id, [...(left.get(track.id) ?? []), track])
  const kept = original.flatMap((track) => left.get(track.id)?.shift() ?? [])
  const used = new Set(kept)
  return [...kept, ...queue.filter((track) => !used.has(track))]
}

export interface Session {
  queue: Track[]
  index: number
  positionSec: number
}

const isTrack = (value: unknown): value is Track => {
  const t = value as Track | null
  return Boolean(t) && typeof t!.id === 'string' && typeof t!.title === 'string'
}

/** Очередь из файла медиатеки: файл мог быть обрезан или исправлен руками, а запуск от этого падать не должен. */
export function restoredSession(raw: unknown): Session | null {
  const s = (raw ?? {}) as { queue?: unknown; index?: unknown; positionSec?: unknown }
  if (!Array.isArray(s.queue) || !s.queue.length || !s.queue.every(isTrack)) return null
  const index = Number.isInteger(s.index) ? Math.min(Math.max(s.index as number, 0), s.queue.length - 1) : 0
  const position = typeof s.positionSec === 'number' && Number.isFinite(s.positionSec) && s.positionSec > 0 ? s.positionSec : 0
  return { queue: s.queue, index, positionSec: position }
}
