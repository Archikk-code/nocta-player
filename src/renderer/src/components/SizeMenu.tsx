import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { useSettings } from '../store/settings'
import { Slider } from './ui'

type Panel = 'dock' | 'island'

const SETTING = { dock: 'auraDockScale', island: 'islandScale' } as const
const TITLE = { dock: 'Размер панели разделов', island: 'Размер плеера' }
const MIN = 80
const MAX = 150
const STEP = 5
const DEFAULT = 100

export interface SizeMenuAt {
  x: number
  y: number
}

/** Правый щелчок по панели открывает её размер прямо на месте. Возвращает обработчик и само меню. */
export function useSizeMenu(panel: Panel) {
  const [at, setAt] = useState<SizeMenuAt | null>(null)
  const open = (e: MouseEvent) => {
    e.preventDefault()
    setAt({ x: e.clientX, y: e.clientY })
  }
  const menu = at && <SizeMenu panel={panel} at={at} onClose={() => setAt(null)} />
  return { open, menu }
}

/**
 * Ползунок размера панели. Пока его тянут, размер меняется сразу (только в окне), в файл настроек
 * значение пишется, когда ползунок отпустили: иначе каждое движение мыши было бы записью на диск.
 */
function SizeMenu({ panel, at, onClose }: { panel: Panel; at: SizeMenuAt; onClose(): void }) {
  const key = SETTING[panel]
  const value = useSettings((s) => s.settings[key])
  const update = useSettings((s) => s.update)
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: at.x, top: at.y })

  useLayoutEffect(() => {
    if (!box.current) return
    const { width, height } = box.current.getBoundingClientRect()
    // Меню нижней панели раскрывается вверх: под курсором ему нет места.
    const top = at.y + height + 12 > window.innerHeight ? at.y - height - 8 : at.y + 8
    setPosition({ left: Math.max(12, Math.min(at.x - width / 2, window.innerWidth - width - 12)), top: Math.max(12, top) })
  }, [at])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const preview = (next: number) => {
    const { settings, replace } = useSettings.getState()
    replace({ ...settings, [key]: next })
  }

  return createPortal(
    <div className="size-menu-backdrop" onClick={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())}>
      <div ref={box} className="menu size-menu" style={position} role="dialog" aria-label={TITLE[panel]} onClick={(e) => e.stopPropagation()}>
        <strong>{TITLE[panel]}</strong>
        <div className="size-menu-row">
          <Slider label={TITLE[panel]} value={value} min={MIN} max={MAX} step={STEP} onChange={preview} onCommit={(v) => update({ [key]: v })} />
          <span>{value}%</span>
        </div>
        <button type="button" className="btn" disabled={value === DEFAULT} onClick={() => update({ [key]: DEFAULT })}>
          Как было
        </button>
      </div>
    </div>,
    document.body
  )
}
