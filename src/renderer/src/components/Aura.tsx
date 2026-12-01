import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { auraPalette } from '../lib/auraPalette'
import { coverPalette, type Rgb } from '../lib/color'
import { MOBILE } from '../lib/platform'
import { canAnimate } from '../lib/transitions'
import { engine, usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { useCurrentTrack } from './Controls'
import { Cover } from './ui'

/** Три цвета неба на корне: их берут и небо, и заголовок главной, и свечение под плеером. */
const AURA_VARS = ['--aura-1', '--aura-2', '--aura-3']
/** Бас: первые полосы анализатора, примерно до 700 Гц при fftSize 256. */
const BASS_BINS = 4
/** Насколько удар баса над его средним уровнем раздувает небо, и как быстро оно опадает за кадр. */
const BEAT_GAIN = 3.2
const BEAT_FALL = 0.92
/** Средний уровень баса догоняет текущий медленно: так удар отличается от просто громкой музыки. */
const FLOOR_FOLLOW = 0.03
/** Мельче этого шага переменная не пишется: меньше пересчётов стиля. */
const BEAT_STEP = 0.01

/** Тема светлая или тёмная: метку на корне ставит applyTheme, в том числе при смене темы системы. Нужна и Verse. */
export function useLightKind(): boolean {
  const [light, setLight] = useState(() => document.documentElement.dataset.kind === 'light')
  useEffect(() => {
    const root = document.documentElement
    const observer = new MutationObserver(() => setLight(root.dataset.kind === 'light'))
    observer.observe(root, { attributes: true, attributeFilter: ['data-kind'] })
    return () => observer.disconnect()
  }, [])
  return light
}

/**
 * Небо Aura за всем окном: большие мягкие пятна цветов обложки медленно плывут, на ударах баса небо
 * чуть раздувается и светлеет. Пятна это готовые радиальные градиенты: движение и пульс меняют только
 * transform и opacity, кадры не перерисовываются. Пульс только на компьютере и только во время игры.
 */
export function AuraSky() {
  const sky = useRef<HTMLDivElement>(null)
  const cover = useCurrentTrack()?.cover
  const playing = usePlayer((s) => s.playing)
  const motion = useSettings((s) => s.settings.motion)
  const pulse = useSettings((s) => s.settings.auraPulse)
  const light = useLightKind()

  // Пока цвета новой обложки считаются, остаются прежние: небо перетекает, а не мигает.
  useEffect(() => {
    const root = document.documentElement
    let alive = true
    const paint = (colors: Rgb[]) => {
      if (!alive) return
      auraPalette(colors, light).forEach(({ r, g, b }, i) => root.style.setProperty(AURA_VARS[i], `${r}, ${g}, ${b}`))
    }
    if (cover) coverPalette(cover).then(paint, () => paint([]))
    else paint([])
    return () => {
      alive = false
    }
  }, [cover, light])

  // Другой интерфейс: цвета неба с корня убираются.
  useEffect(
    () => () => {
      for (const name of AURA_VARS) document.documentElement.style.removeProperty(name)
    },
    []
  )

  useEffect(() => {
    const el = sky.current
    if (!el || MOBILE || !pulse || !playing || !canAnimate()) return
    const bins = new Uint8Array(engine.analyser.frequencyBinCount)
    let raf = 0
    let floor = 0
    let beat = 0
    let shown = 0
    let last = 0
    const tick = (now: number) => {
      if (document.hidden) {
        raf = 0
        return
      }
      raf = requestAnimationFrame(tick)
      if (now - last < 42) return
      last = now
      engine.analyser.getByteFrequencyData(bins)
      let sum = 0
      for (let i = 0; i < BASS_BINS; i++) sum += bins[i]
      const level = sum / (BASS_BINS * 255)
      floor += (level - floor) * FLOOR_FOLLOW
      beat = Math.max(Math.min(1, (level - floor) * BEAT_GAIN), beat * BEAT_FALL)
      if (Math.abs(beat - shown) < BEAT_STEP) return
      shown = beat
      el.style.setProperty('--beat', beat.toFixed(2))
    }
    const start = () => {
      if (!document.hidden && !raf) raf = requestAnimationFrame(tick)
    }
    document.addEventListener('visibilitychange', start)
    start()
    return () => {
      document.removeEventListener('visibilitychange', start)
      cancelAnimationFrame(raf)
      el.style.setProperty('--beat', '0')
    }
  }, [playing, motion, pulse])

  return (
    <div ref={sky} className="aura-sky" aria-hidden="true">
      <div className="aura-bloom">
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  )
}

/**
 * Обложки микса на наклонной орбите вокруг заголовка «Ваш микс»: передние проходят перед ним и ниже,
 * задние позади, выше и бледнее. Каждая обложка всё время смотрит на человека. Только украшение:
 * сами треки перечислены ниже, в «Сейчас в миксе».
 */
export function CoverOrbit({ covers }: { covers: (string | undefined)[] }) {
  if (!covers.length) return null
  return (
    <div className="aura-orbit" aria-hidden="true">
      {covers.map((src, i) => (
        <span key={i} className="aura-moon" style={{ '--i': i, '--n': covers.length } as CSSProperties}>
          <Cover src={src} />
        </span>
      ))}
    </div>
  )
}
