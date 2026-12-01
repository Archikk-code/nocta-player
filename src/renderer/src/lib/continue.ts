import type { Track } from '../../../shared/types'

/** Лента дополняется, когда впереди осталось столько треков или меньше. */
export const CONTINUE_AHEAD = 2

const key = (t: Track) => `${t.artist}|${t.title}`.toLowerCase().replace(/\s+/g, ' ').trim()

/** Похожие треки для продолжения ленты: без того, что уже в очереди или недавно играло, и без дублей под другим id. */
export function continuation(similar: Track[], queue: Track[], history: Track[], limit: number): Track[] {
  const ids = new Set([...queue, ...history].map((x) => x.id))
  const keys = new Set([...queue, ...history].map(key))
  const out: Track[] = []
  for (const track of similar) {
    if (out.length >= limit) break
    if (ids.has(track.id) || keys.has(key(track))) continue
    ids.add(track.id)
    keys.add(key(track))
    out.push(track)
  }
  return out
}

/** При повторе всей очереди лента и так бесконечна: дописывать в неё чужое незачем. */
export function needsContinuation(s: { length: number; index: number; repeat: string }): boolean {
  return s.length > 0 && s.repeat !== 'all' && s.length - s.index - 1 <= CONTINUE_AHEAD
}
