import { isMediaUrl, mediaSrc, mediaUrl } from '../../../shared/media.ts'
import type { Track } from '../../../shared/types'

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

export function formatDuration(ms?: number): string {
  return ms ? formatTime(ms / 1000) : ''
}

/** Число слушателей так же, как прослушивания: «323,7 тыс.», а не «323.7K». */
export function formatCount(n?: number): string {
  return n === undefined ? '' : formatCompact(n)
}

export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return many
  if (b > 1 && b < 5) return few
  return b === 1 ? one : many
}

const compact = new Intl.NumberFormat('ru', { notation: 'compact', maximumFractionDigits: 1 })

/** «1,2 млн», «34,6 тыс.»: прослушивания и лайки на сервисах. */
export function formatCompact(n: number): string {
  return compact.format(n)
}

export const PLAYS: [string, string, string] = ['прослушивание', 'прослушивания', 'прослушиваний']
export const LIKES: [string, string, string] = ['лайк', 'лайка', 'лайков']
export const REPOSTS: [string, string, string] = ['репост', 'репоста', 'репостов']

export function countLabel(n: number, forms: [string, string, string]): string {
  return `${n.toLocaleString('ru')} ${plural(n, ...forms)}`
}

export function tracksLabel(n: number): string {
  return `${n} ${plural(n, 'трек', 'трека', 'треков')}`
}

export function totalDuration(tracks: Track[]): string {
  const minutes = Math.round(tracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0) / 60000)
  if (!minutes) return ''
  if (minutes < 60) return `${minutes} мин`
  return `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`
}

/** Сколько времени потрачено: для статистики секунды не важны. */
export function formatSpent(sec: number): string {
  if (sec <= 0) return '0 мин'
  if (sec < 60) return 'меньше минуты'
  const total = Math.round(sec / 60)
  const minutes = total % 60
  if (total < 60) return `${total} мин`
  return minutes ? `${Math.floor(total / 60)} ч ${minutes} мин` : `${Math.floor(total / 60)} ч`
}

export function lastSeenText(at: number | null | undefined, now: number): string {
  if (!at) return 'Не в сети'
  const minutes = Math.floor((now - at) / 60000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (minutes < 1) return 'Последний заход: только что'
  if (minutes < 60) return `Последний заход: ${minutes} ${plural(minutes, 'минуту', 'минуты', 'минут')} назад`
  if (hours < 24) return `Последний заход: ${hours} ${plural(hours, 'час', 'часа', 'часов')} назад`
  return `Последний заход: ${days} ${plural(days, 'день', 'дня', 'дней')} назад`
}

/** Адрес через программу: чужой сайт получает заголовки CORS, без которых холст и Web Audio его не читают. */
export function proxied(url: string): string {
  return mediaSrc(isMediaUrl(url) ? url : mediaUrl('remote', `/stream?u=${encodeURIComponent(url)}`))
}
