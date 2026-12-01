import { Search } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { MOBILE } from '../lib/platform'
import { SMOKE_BOX, smokeLoop } from '../lib/smokeLoop'
import { canAnimate } from '../lib/transitions'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'

/** Форма движется медленно: 30 кадров в секунду хватает глазу и вдвое дешевле частоты экрана, на телефоне 20. */
const FIGURE_FRAME_MS = MOBILE ? 50 : 33
/** С какого момента начинается форма: при t = 0 фазы волн совпадают и контур слишком ровный. */
const FIGURE_START_SEC = 40
/** Во время игры микса форма перетекает быстрее, как раньше «дышали» кольца. */
const FIGURE_LIVELY = 2.4

/**
 * Поле поиска в вырезе панели. Это кнопка, а не второе поле ввода: страница поиска открывается
 * со своим полем и шторкой источников, а здесь виден последний запрос.
 */
export function TopSearch() {
  const navigate = useUi((s) => s.navigate)
  const query = useUi((s) => s.searchQuery)
  return (
    <div className="nb-notch">
      <button type="button" className="nb-search" title="Поиск (Ctrl + F)" onClick={() => navigate({ name: 'search' })}>
        <Search size={16} aria-hidden="true" />
        <span className={query ? 'has-query' : ''}>{query || 'Поиск'}</span>
        <kbd>Ctrl F</kbd>
      </button>
    </div>
  )
}

/**
 * Дымка за содержимым панели. Контуры размыты один раз и только вращаются: анимация идёт на видеокарте
 * без перерисовки, поэтому не грузит слабые телефоны. Цвет берётся из акцента, то есть от обложки.
 */
/**
 * Светящаяся петля за «Ваш микс», как дым в примере: один контур медленно меняет форму, рядом бледная вторая
 * линия. Три слоя одного пути: широкая дымка, мягкое свечение и тонкая линия. Путь считает smokeLoop,
 * размытие делает видеокарта. При выключенных анимациях форма стоит на месте.
 */
export function SmokeFigure({ lively }: { lively: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const speed = useRef(1)
  speed.current = lively ? FIGURE_LIVELY : 1
  const motion = useSettings((s) => s.settings.motion)

  useEffect(() => {
    const paths = [...box.current!.querySelectorAll('path')]
    let clock = FIGURE_START_SEC
    const draw = () => {
      const main = smokeLoop(clock, 0)
      const echo = smokeLoop(clock, 1)
      for (const path of paths) path.setAttribute('d', path.dataset.echo ? echo : main)
    }
    draw()
    if (!canAnimate()) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      if (document.hidden) {
        raf = 0
        return
      }
      raf = requestAnimationFrame(tick)
      if (now - last < FIGURE_FRAME_MS) return
      // После свёрнутого окна форма не прыгает: время берётся не больше одной десятой секунды за кадр.
      clock += (Math.min(now - last, 100) / 1000) * speed.current
      last = now
      draw()
    }
    const start = () => {
      if (!document.hidden && !raf) {
        last = performance.now()
        raf = requestAnimationFrame(tick)
      }
    }
    document.addEventListener('visibilitychange', start)
    start()
    return () => {
      document.removeEventListener('visibilitychange', start)
      cancelAnimationFrame(raf)
    }
  }, [motion])

  const layer = (name: string) => (
    <svg className={`nb-figure-${name}`} viewBox={`0 0 ${SMOKE_BOX} ${SMOKE_BOX}`}>
      <path />
      <path data-echo="1" />
    </svg>
  )
  return (
    <div ref={box} className="nb-figure" aria-hidden="true">
      {layer('haze')}
      {layer('glow')}
      {layer('line')}
    </div>
  )
}

export function NebulaSmoke() {
  return (
    <div className="nb-smoke" aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
  )
}
