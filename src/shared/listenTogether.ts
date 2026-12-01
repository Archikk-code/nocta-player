/**
 * Совместное прослушивание: ведущий рассылает, что играет, а ведомые подстраиваются. Звук каждый берёт со своих
 * источников, по сети идут только эти числа. Часам ведущего не верим: позиция считается от момента получения.
 */

/** Расхождение меньше этого не исправляется: перемотка слышна, а полторы секунды нет. */
export const DRIFT_SEC = 1.5
/** Оценка задержки пути в одну сторону: по прямому каналу быстро, через ретранслятор заметно дольше. */
export const LATENCY_SEC = { direct: 0.15, relay: 0.8 } as const

export interface RoomSnapshot {
  trackId: string | null
  position: number
  playing: boolean
}

export interface Received extends RoomSnapshot {
  receivedAt: number
  via: 'direct' | 'relay'
}

export interface FollowAction {
  /** Включить трек ведущего: он сейчас другой. */
  load?: boolean
  seek?: number
  play?: boolean
}

export function hostPosition(state: Received, now: number): number {
  if (!state.playing) return state.position
  return state.position + LATENCY_SEC[state.via] + (now - state.receivedAt) / 1000
}

/** Что сделать ведомому, чтобы играло то же, что у ведущего. Пустой ответ: всё совпадает. */
export function follow(mine: RoomSnapshot & { loading: boolean }, host: Received, now: number): FollowAction {
  if (!host.trackId) return mine.playing ? { play: false } : {}
  const target = hostPosition(host, now)
  if (host.trackId !== mine.trackId) return { load: true, seek: target, play: host.playing }
  // Пока звук ищется и грузится, позиция не настоящая: поправка пришла бы не туда.
  if (mine.loading) return {}
  const action: FollowAction = {}
  if (Math.abs(target - mine.position) > DRIFT_SEC) action.seek = target
  if (host.playing !== mine.playing) action.play = host.playing
  return action
}
