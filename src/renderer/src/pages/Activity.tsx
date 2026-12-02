import { ChartNoAxesColumn } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ActivitySummary } from '../../../shared/activity'
import type { Track } from '../../../shared/types'
import { Cover, EmptyState } from '../components/ui'
import { formatSpent } from '../lib/format'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { openSettings } from './Settings'

const OWN_TRACKS = 50
const REFRESH_MS = 30000
/** Верх шкалы: круглые значения читаются легче, чем точный максимум недели, и половина тоже круглая. */
const SCALE_STEPS = [600, 1800, 3600, 7200, 14400, 28800, 43200, 86400]
const AUDIENCE_TEXT = { nobody: 'никому', friends: 'друзьям' } as const

export interface ActivityData {
  days: { date: string; listenSec: number; screenSec?: number }[]
  trackCount?: number
  tracks?: { track: Track; sec: number }[]
}

function localDate(date: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export const shortDate = (date: string) => localDate(date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
const weekday = (date: string) => localDate(date).toLocaleDateString('ru-RU', { weekday: 'short' })
const fullDate = (date: string) =>
  localDate(date).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })

function dayText(day: ActivityData['days'][number]): string[] {
  const lines = [`Прослушано: ${formatSpent(day.listenSec)}`]
  if (day.screenSec !== undefined) lines.push(`Экранное время: ${formatSpent(day.screenSec)}`)
  return lines
}

function Bar({ sec, top, screen }: { sec: number; top: number; screen?: boolean }) {
  const height = sec ? `max(2px, ${(sec / top) * 100}%)` : 0
  return <i className={`activity-bar ${screen ? 'is-screen' : ''}`} style={{ height }} />
}

function ActivityChart({ days }: { days: ActivityData['days'] }) {
  const [shown, setShown] = useState<string | null>(null)
  const peak = Math.max(0, ...days.flatMap((d) => [d.listenSec, d.screenSec ?? 0]))
  const top = SCALE_STEPS.find((step) => step >= peak) ?? SCALE_STEPS[SCALE_STEPS.length - 1]

  return (
    <div className="activity-plot">
      <div className="activity-scale" aria-hidden="true">
        <small>{formatSpent(top)}</small>
        <small>{formatSpent(top / 2)}</small>
      </div>
      <div className="activity-days">
        <i className="activity-grid" />
        <i className="activity-grid is-middle" />
        {days.map((day) => (
          <div
            key={day.date}
            className="activity-day"
            tabIndex={0}
            aria-label={`${fullDate(day.date)}. ${dayText(day).join('. ')}`}
            onMouseEnter={() => setShown(day.date)}
            onMouseLeave={() => setShown(null)}
            onFocus={() => setShown(day.date)}
            onBlur={() => setShown(null)}
          >
            <div className="activity-bars">
              <Bar sec={day.listenSec} top={top} />
              {day.screenSec !== undefined && <Bar sec={day.screenSec} top={top} screen />}
            </div>
            <small aria-hidden="true">{weekday(day.date)}</small>
            {shown === day.date && (
              <span className="activity-tip" aria-hidden="true">
                <strong>{fullDate(day.date)}</strong>
                {dayText(day).map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function Tile({ label, value, swatch }: { label: string; value: string; swatch?: 'listen' | 'screen' }) {
  return (
    <div className="activity-tile">
      <span>
        {swatch && <i className={`activity-swatch is-${swatch}`} aria-hidden="true" />}
        {label}
      </span>
      <strong>{value}</strong>
    </div>
  )
}

function TrackList({ tracks }: { tracks: NonNullable<ActivityData['tracks']> }) {
  const playTracks = usePlayer((s) => s.playTracks)
  const list = tracks.map((t) => t.track)
  const top = tracks[0]?.sec || 1
  return (
    <ol className="activity-tracks">
      {tracks.map(({ track, sec }, index) => (
        <li key={track.id}>
          <button type="button" className="activity-track" onClick={() => playTracks(list, index)}>
            <span className="activity-rank">{index + 1}</span>
            <Cover src={track.cover} />
            <span className="activity-name">
              <strong>{track.title}</strong>
              <small>{track.artist}</small>
            </span>
            <span className="activity-meter" aria-hidden="true">
              <i style={{ width: `${(sec / top) * 100}%` }} />
            </span>
            <span className="activity-spent">{formatSpent(sec)}</span>
          </button>
        </li>
      ))}
    </ol>
  )
}

export function ActivityView({ data }: { data: ActivityData }) {
  const hasScreen = data.days.some((d) => d.screenSec !== undefined)
  const total = (pick: (day: ActivityData['days'][number]) => number) => data.days.reduce((sum, d) => sum + pick(d), 0)
  return (
    <>
      <div className="activity-tiles">
        <Tile label="Прослушано" value={formatSpent(total((d) => d.listenSec))} swatch="listen" />
        {hasScreen && <Tile label="Экранное время" value={formatSpent(total((d) => d.screenSec ?? 0))} swatch="screen" />}
        {data.trackCount !== undefined && <Tile label="Треков" value={String(data.trackCount)} />}
      </div>
      <ActivityChart days={data.days} />
      {data.tracks && data.tracks.length > 0 && (
        <>
          <h2 className="activity-subtitle">Треки за неделю</h2>
          <TrackList tracks={data.tracks} />
        </>
      )}
    </>
  )
}

/** Кому видна сводка: настройка приватности, кнопка открывает её. */
function ShareLine() {
  const audience = useSettings((s) => s.settings.activityAudience)
  return (
    <button type="button" className="btn activity-share" onClick={() => openSettings('privacy')}>
      Кому видно: {AUDIENCE_TEXT[audience]}
    </button>
  )
}

export function ActivityPane() {
  const tracking = useSettings((s) => s.settings.activityTracking)
  const privateMode = useSettings((s) => s.settings.privateMode)
  const [data, setData] = useState<ActivitySummary | null>(null)

  useEffect(() => {
    const load = () => {
      if (document.hidden) return
      window.nocta.activity().then(setData).catch(() => {})
    }
    load()
    const timer = window.setInterval(load, REFRESH_MS)
    const onVisibility = () => {
      if (!document.hidden) load()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const stopped = privateMode
    ? 'Включён приватный режим: статистика сейчас не записывается.'
    : tracking
      ? ''
      : 'Запись статистики выключена в настройках приватности.'
  const empty = data && !data.listenSec && !data.screenSec

  return (
    <div className="activity-page">
      <header className="activity-head">
        <h1>Активность</h1>
        <small>за 7 дней</small>
        <ShareLine />
      </header>
      {stopped && <p className="activity-note">{stopped}</p>}
      {data &&
        (empty ? (
          <EmptyState
            icon={<ChartNoAxesColumn size={26} />}
            title="Пока нет данных"
            text="Здесь появится время прослушивания и экранное время за неделю"
          />
        ) : (
          <ActivityView data={{ ...data, tracks: data.tracks.slice(0, OWN_TRACKS) }} />
        ))}
    </div>
  )
}
