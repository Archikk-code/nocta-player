import { flushSync } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { useSettings } from '../store/settings'

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { ready: Promise<void>; finished: Promise<void> }
}

export function canAnimate(): boolean {
  const { motion } = useSettings.getState().settings
  if (motion === 'system') return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  return motion !== 'off'
}

/** Плавная смена экрана: браузер сам сшивает старый и новый кадры, включая общую обложку. */
export function animateChange(update: () => void): void {
  const doc = document as ViewTransitionDocument
  if (!canAnimate() || !doc.startViewTransition) {
    update()
    return
  }
  // Новый переход отменяет прежний, и его ready отклоняется: это не ошибка, а обычное быстрое нажатие.
  doc.startViewTransition(() => flushSync(update)).ready.catch(() => {})
}

/** Смена темы круговой волной от точки клика. */
export function animateThemeChange(update: () => void, origin?: { x: number; y: number }): void {
  const doc = document as ViewTransitionDocument
  if (!canAnimate() || !doc.startViewTransition) {
    update()
    return
  }
  const root = document.documentElement
  root.classList.add('theme-reveal')
  const transition = doc.startViewTransition(() => flushSync(update))
  const x = origin?.x ?? window.innerWidth / 2
  const y = origin?.y ?? 0
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  const fast = useSettings.getState().settings.motion === 'fast'

  transition.ready
    .then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        {
          duration: fast ? 320 : 620,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)'
        }
      )
    })
    .catch(() => {})
  transition.finished.finally(() => root.classList.remove('theme-reveal')).catch(() => {})
}

/**
 * Плавное закрытие: элемент получает класс is-closing, а убирается, когда доиграет анимация ухода (var(--fast)).
 * Без анимаций закрывается сразу.
 */
export function useExit(): [closing: boolean, exit: (done: () => void) => void] {
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => void (timer.current && window.clearTimeout(timer.current)), [])
  const exit = (done: () => void) => {
    if (!canAnimate()) return done()
    if (timer.current) return
    setClosing(true)
    timer.current = window.setTimeout(() => {
      timer.current = null
      setClosing(false)
      done()
    }, useSettings.getState().settings.motion === 'fast' ? 90 : 180)
  }
  return [closing, exit]
}

/**
 * Смена вида одного экрана (полный и минимальный плеер): помеченные блоки плавно переезжают на новые места.
 * Класс на корне включает имена блоков только на время перехода, чтобы не мешать обычной смене страниц.
 */
export function animateMorph(className: string, update: () => void): void {
  const doc = document as ViewTransitionDocument
  if (!canAnimate() || !doc.startViewTransition) {
    update()
    return
  }
  const root = document.documentElement
  root.classList.add(className)
  const transition = doc.startViewTransition(() => flushSync(update))
  transition.ready.catch(() => {})
  transition.finished.finally(() => root.classList.remove(className)).catch(() => {})
}

/**
 * Для блоков, которые открывает и закрывает кто угодно (кнопка в плеере, крестик, Esc): пока open стал false,
 * блок ещё живёт с классом is-closing и доигрывает уход.
 */
export function usePresence(open: boolean): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!canAnimate()) {
      setMounted(false)
      return
    }
    setClosing(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, useSettings.getState().settings.motion === 'fast' ? 90 : 180)
    return () => window.clearTimeout(timer)
  }, [open])
  return { mounted: open || mounted, closing: !open && closing }
}
