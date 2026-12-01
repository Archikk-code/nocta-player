/** Адаптивная пауза после обрыва связи: не блокирует источник на минуты при смене обхода или скачке мобильной сети. */
const BACKOFF_MS = [10_000, 20_000, 45_000]
const RETRY_GAP_MS = 1200
const RETRY_MAX_MS = 3000

const downUntil = new Map<string, number>()
const failCounts = new Map<string, number>()
const listeners = new Set<(label: string) => void>()

export function isDown(label: string, now = Date.now()): boolean {
  return (downUntil.get(label) ?? 0) > now
}

export function reportDown(label: string, now = Date.now()): void {
  const fresh = !isDown(label, now)
  const count = (failCounts.get(label) ?? 0) + 1
  failCounts.set(label, count)
  const wait = BACKOFF_MS[Math.min(count - 1, BACKOFF_MS.length - 1)]
  downUntil.set(label, now + wait)
  if (fresh) for (const listener of listeners) listener(label)
}

export function reportUp(label: string): void {
  downUntil.delete(label)
  failCounts.delete(label)
}

/** Сбрасывает блокировку источников: например, после смены VPN/обхода или восстановления сети. */
export function resetOutage(label?: string): void {
  if (label) {
    downUntil.delete(label)
    failCounts.delete(label)
    return
  }
  downUntil.clear()
  failCounts.clear()
}

export function hasDownSources(now = Date.now()): boolean {
  for (const until of downUntil.values()) if (until > now) return true
  return false
}

export function onOutage(listener: (label: string) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Что на самом деле случилось при «нет соединения»: у fetch причина (DNS, сертификат, обрыв) лежит в cause,
 * а в сообщении только «fetch failed». Адреса с ключами сюда не попадают: только имя и код ошибки.
 */
export function failureText(e: unknown): string {
  if (!(e instanceof Error)) return String(e).slice(0, 200)
  const cause = (e as { cause?: unknown }).cause
  const code = (cause as { code?: unknown } | undefined)?.code
  const inner = cause instanceof Error ? `${cause.name}: ${cause.message}` : cause === undefined ? '' : String(cause)
  return [`${e.name}: ${e.message}`, typeof code === 'string' ? code : '', inner].filter(Boolean).join(' | ').slice(0, 300)
}

/** Сервер сам говорит, сколько подождать, но плеер не должен висеть дольше пары секунд на попытку. */
export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  const asked = Number(retryAfter) * 1000
  return Math.min(asked > 0 ? asked : RETRY_GAP_MS * (attempt + 1), RETRY_MAX_MS)
}
