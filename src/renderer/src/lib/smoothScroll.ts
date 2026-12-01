import { canAnimate } from './transitions'
import { isMouseWheel, stepTowards, WHEEL_GAIN } from './scrollMath'

/**
 * Плавная прокрутка колесом мыши: шаг колеса не прыгает на 100 пикселей, а доезжает с мягким торможением,
 * как в Telegram. Тачпад и так плавный, его не трогаем. Работает для любой прокручиваемой области.
 */

interface Glide {
  target: number
  pos: number
  last: number
  frame: number
}

const glides = new WeakMap<HTMLElement, Glide>()

function scrollable(el: HTMLElement, dy: number): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false
  const overflow = getComputedStyle(el).overflowY
  if (overflow !== 'auto' && overflow !== 'scroll') return false
  return dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0
}

function findTarget(from: EventTarget | null, dy: number): HTMLElement | null {
  for (let el = from instanceof HTMLElement ? from : null; el; el = el.parentElement) {
    // Свои колёса: ползунки громкости и перемотки, поля ввода.
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return null
    if (el.dataset.nativeScroll !== undefined) return null
    if (scrollable(el, dy)) return el
  }
  return null
}

function run(el: HTMLElement, g: Glide): void {
  g.frame = requestAnimationFrame((now) => {
    // Позицию сдвинули мимо нас (ползунок, клавиши, код прокрутки к строке): подхватываем её.
    if (Math.abs(el.scrollTop - g.pos) > 2) {
      g.target += el.scrollTop - g.pos
      g.pos = el.scrollTop
    }
    const max = el.scrollHeight - el.clientHeight
    g.target = Math.min(Math.max(g.target, 0), max)
    g.pos = stepTowards(g.pos, g.target, Math.min(now - g.last, 50))
    g.last = now
    el.scrollTop = g.pos
    if (g.pos === g.target) {
      glides.delete(el)
      return
    }
    run(el, g)
  })
}

function onWheel(e: WheelEvent): void {
  if (e.defaultPrevented || e.ctrlKey || e.shiftKey || !e.deltaY || !isMouseWheel(e) || !canAnimate()) return
  const el = findTarget(e.target, e.deltaY)
  if (!el) return
  e.preventDefault()
  const line = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientHeight : 1
  const delta = e.deltaY * line * WHEEL_GAIN
  const g = glides.get(el)
  if (g) {
    g.target += delta
    return
  }
  const glide: Glide = { target: el.scrollTop + delta, pos: el.scrollTop, last: performance.now(), frame: 0 }
  glides.set(el, glide)
  run(el, glide)
}

export function initSmoothScroll(): void {
  window.addEventListener('wheel', onWheel, { passive: false })
}
