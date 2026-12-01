/** Математика плавной прокрутки отдельно от DOM: её проверяют тесты. */

/** Постоянная времени торможения: за 3τ проходится 95% пути. */
const TAU_MS = 85
/** Шаг колеса чуть длиннее родного: при плавном доезде короткий шаг кажется вялым. */
export const WHEEL_GAIN = 1.15

/** Новая позиция за кадр длиной dt: экспоненциальное приближение к цели, не зависит от частоты кадров. */
export function stepTowards(pos: number, target: number, dtMs: number, tau = TAU_MS): number {
  const next = pos + (target - pos) * (1 - Math.exp(-dtMs / tau))
  return Math.abs(target - next) < 0.5 ? target : next
}

/** Колесо мыши, а не тачпад: целые шаги от 40 пикселей или построчная прокрутка. */
export function isMouseWheel(e: Pick<WheelEvent, 'deltaMode' | 'deltaY'>): boolean {
  return e.deltaMode !== 0 || (Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY))
}

