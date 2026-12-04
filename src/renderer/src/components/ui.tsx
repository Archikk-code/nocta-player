import { Music } from 'lucide-react'
import { memo, useEffect, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { mediaSrc } from '../../../shared/media.ts'

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  active?: boolean
  size?: 'sm' | 'md' | 'lg'
}

export function IconButton({ label, active, size = 'md', className = '', children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`icon-btn icon-btn-${size} ${active ? 'is-active' : ''} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

export const Cover = memo(function Cover({
  src,
  alt = '',
  className = '',
  round,
  onFail
}: {
  src?: string
  alt?: string
  className?: string
  round?: boolean
  /** Картинка не открылась: например, сервис с ней недоступен из этой сети. */
  onFail?(): void
}) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  return (
    <div className={`cover ${round ? 'cover-round' : ''} ${className}`}>
      {src && !failed ? (
        <img
          src={mediaSrc(src)}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => {
            setFailed(true)
            onFail?.()
          }}
        />
      ) : (
        <Music aria-hidden="true" />
      )}
    </div>
  )
})

/**
 * Своя обложка (main), а если её нет или она не открылась, мозаика из обложек треков.
 * Неоткрывшиеся картинки выпадают: часть сервисов с картинками бывает недоступна из сети человека.
 */
export function Mosaic({ covers, main, className = '' }: { covers: (string | undefined)[]; main?: string; className?: string }) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  const fail = (src: string) => setBroken((b) => new Set(b).add(src))
  if (main && !broken.has(main)) return <Cover src={main} className={className} onFail={() => fail(main)} />
  const all = [...new Set(covers.filter((c): c is string => Boolean(c) && !broken.has(c!)))]
  const list = all.slice(0, 4)
  if (list.length < 4) return <Cover key={list[0]} src={list[0]} className={className} onFail={() => list[0] && fail(list[0])} />
  return (
    <div className={`cover mosaic ${className}`}>
      {list.map((src) => (
        <img key={src} src={mediaSrc(src)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => fail(src)} />
      ))}
    </div>
  )
}

export function PreviewChip() {
  return (
    <span className="chip chip-warn" title="Источник отдаёт только 30-секундный отрывок">
      30 сек
    </span>
  )
}

export function Slider({
  value,
  min = 0,
  max = 1,
  step = 0.01,
  label,
  className = '',
  onChange,
  onCommit
}: {
  value: number
  min?: number
  max?: number
  step?: number
  label: string
  className?: string
  onChange(value: number): void
  onCommit?(value: number): void
}) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0
  return (
    <input
      type="range"
      className={`slider ${className}`}
      style={{ '--pct': `${pct}%` } as CSSProperties}
      min={min}
      max={max}
      step={step}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={(e) => onCommit?.(Number(e.currentTarget.value))}
      onPointerCancel={(e) => onCommit?.(Number(e.currentTarget.value))}
      onKeyUp={(e) => onCommit?.(Number(e.currentTarget.value))}
    />
  )
}

export function Toggle({
  checked,
  label,
  disabled,
  onChange
}: {
  checked: boolean
  label: string
  disabled?: boolean
  onChange(checked: boolean): void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  )
}

export function Section({
  title,
  icon,
  hint,
  action,
  children
}: {
  title: string
  icon?: ReactNode
  hint?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="section">
      <header className="section-head">
        <h2>
          {icon}
          {title}
        </h2>
        {hint && <span className="section-hint">{hint}</span>}
        {action && <span className="section-action">{action}</span>}
      </header>
      {children}
    </section>
  )
}

export function EmptyState({
  icon,
  title,
  text,
  action
}: {
  icon: ReactNode
  title: string
  text?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {action}
    </div>
  )
}

export function CardSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="card-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton-card">
          <div className="skeleton" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line short" />
        </div>
      ))}
    </div>
  )
}
