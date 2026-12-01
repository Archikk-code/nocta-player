import type { SourceComment } from '../shared/types.ts'

export const COMMENT_TEXT_MAX = 1000
const AUTHOR_MAX = 100
const NO_AUTHOR = 'Слушатель SoundCloud'

const text = (v: unknown, max: number) => (typeof v === 'string' ? [...v.trim()].slice(0, max).join('') : '')

/** Ответ сервиса это чужие данные: в интерфейс проходят только эти поля, только нужного типа и длины. */
export function parseScComments(raw: unknown): SourceComment[] {
  const list = (raw as { collection?: unknown } | null)?.collection
  if (!Array.isArray(list)) return []
  return list.flatMap((item): SourceComment[] => {
    const c = item as Record<string, unknown> | null
    if (!c || typeof c !== 'object') return []
    const body = text(c.body, COMMENT_TEXT_MAX)
    const id = typeof c.id === 'number' || typeof c.id === 'string' ? String(c.id) : ''
    if (!body || !id) return []
    const user = (c.user ?? {}) as Record<string, unknown>
    const avatar = typeof user.avatar_url === 'string' && user.avatar_url.startsWith('https://') ? user.avatar_url : undefined
    const at = c.timestamp
    const created = typeof c.created_at === 'string' ? Date.parse(c.created_at) : NaN
    return [
      {
        id,
        text: body,
        author: text(user.username, AUTHOR_MAX) || NO_AUTHOR,
        avatar,
        atSec: typeof at === 'number' && Number.isFinite(at) && at >= 0 ? at / 1000 : undefined,
        createdAt: Number.isFinite(created) ? created : 0
      }
    ]
  })
}
