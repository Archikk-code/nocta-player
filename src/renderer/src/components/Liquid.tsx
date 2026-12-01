import { useEffect } from 'react'
import { MOBILE } from '../lib/platform'
import { canAnimate } from '../lib/transitions'
import { useSettings } from '../store/settings'
import { useCurrentTrack } from './Controls'
import { Cover } from './ui'

/** Стекло, по которому бежит блик: вкладки, плеер, меню. Переменные пишутся только им, не всему окну. */
const GLASS = '.liquid-tabs, .mini, .more-pop, .menu, .liquid-hero-panel'

/**
 * Обои Liquid: обложка звучащего трека во весь экран, сильно размытая, как фон экрана «Исполняется» на айфоне.
 * Стеклу нужно, что преломлять: на ровном тёмном фоне жидкое стекло выглядело бы серой плашкой.
 */
export function LiquidWall() {
  const cover = useCurrentTrack()?.cover
  return (
    <div className="liquid-wall" aria-hidden="true">
      {cover && <Cover key={cover} src={cover} />}
    </div>
  )
}

/**
 * Блик на стекле следует за курсором: источник света один на всё окно. Координаты пишутся переменными
 * на сами стеклянные панели (а не на корень), чтобы при каждом движении мыши не пересчитывать стили всей страницы.
 * Плюс фильтр преломления для краёв стекла: SVG в backdrop-filter понимает только Chromium, поэтому только компьютер.
 */
export function LiquidLight() {
  const motion = useSettings((s) => s.settings.motion)
  useEffect(() => {
    if (MOBILE || !canAnimate()) return
    let raf = 0
    let x = 0
    let y = 0
    const apply = () => {
      raf = 0
      for (const el of document.querySelectorAll<HTMLElement>(GLASS)) {
        const r = el.getBoundingClientRect()
        el.style.setProperty('--lx', `${Math.round(x - r.left)}px`)
        el.style.setProperty('--ly', `${Math.round(y - r.top)}px`)
      }
    }
    const onMove = (e: PointerEvent) => {
      x = e.clientX
      y = e.clientY
      raf ||= requestAnimationFrame(apply)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      cancelAnimationFrame(raf)
    }
  }, [motion])

  if (MOBILE) return null
  return (
    <svg className="liquid-defs" aria-hidden="true" width="0" height="0">
      <filter id="liquid-refract" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.008 0.012" numOctaves="2" seed="7" result="noise" />
        <feGaussianBlur in="noise" stdDeviation="2" result="soft" />
        <feDisplacementMap in="SourceGraphic" in2="soft" scale="26" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  )
}
