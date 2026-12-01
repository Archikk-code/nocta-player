import { BellOff, BellPlus, Disc3, Mic2, Play, Trophy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { artistKey, splitArtists } from '../../../shared/recommend'
import type { Album, ArtistProfile, ArtistTop, SourceId, Track } from '../../../shared/types'
import { CardGrid, TrackList } from '../components/Tracks'
import { useKeepFilter } from '../lib/dislikes'
import { CardSkeleton, Cover, EmptyState, Section } from '../components/ui'
import { SourceMark } from '../components/SourceMark'
import { formatCount } from '../lib/format'
import { useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'

const VISIBLE_TRACKS = 12

/** Возврат из альбома не должен снова показывать загрузку. Живёт до перезапуска, как лента главной. */
const profiles = new Map<string, ArtistProfile>()
const tops = new Map<string, ArtistTop | null>()

function spotifyLinks(name: string): string[] {
  const { liked, history, playlists } = useLibrary.getState()
  const key = artistKey(name)
  const mine = (t: Track) => t.source === 'spotify' && Boolean(t.link) && splitArtists(t.artist).some((a) => artistKey(a) === key)
  return [...new Set([...liked, ...history, ...playlists.flatMap((p) => p.tracks)].filter(mine).map((t) => t.link!))]
}

function albumLabel(album: Album): string {
  const kind = album.kind === 'single' ? 'Сингл' : 'Альбом'
  return album.releaseDate ? `${album.releaseDate.slice(0, 4)} · ${kind}` : kind
}

function AlbumCard({ album }: { album: Album }) {
  const navigate = useUi((s) => s.navigate)
  return (
    <button
      type="button"
      className="playlist-card"
      onClick={() => navigate({ name: 'collection', url: album.link, title: album.title })}
    >
      <Cover src={album.cover} className="card-cover" />
      <strong title={album.title}>{album.title}</strong>
      <span>{albumLabel(album)}</span>
    </button>
  )
}

function FollowButton({ profile }: { profile: ArtistProfile }) {
  const following = useLibrary((s) => s.followed.some((a) => a.key === profile.key))
  const toggleFollow = useLibrary((s) => s.toggleFollow)
  return (
    <button
      type="button"
      className={`btn ${following ? '' : 'btn-primary'}`}
      onClick={() => {
        toggleFollow(profile)
        toast(following ? `Вы отписались: ${profile.name}` : `Вы подписались: ${profile.name}`)
      }}
    >
      {following ? <BellOff size={15} /> : <BellPlus size={15} />}
      {following ? 'Отписаться' : 'Подписаться'}
    </button>
  )
}

export function ArtistPage({ route }: { route: { artist: string; source?: SourceId; id?: string } }) {
  const [profile, setProfile] = useState(profiles.get(route.artist) ?? null)
  const [top, setTop] = useState(tops.get(route.artist))
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const back = useUi((s) => s.back)
  const playTracks = usePlayer((s) => s.playTracks)
  const sources = useSettings((s) => s.settings.sources)
  const keep = useKeepFilter()

  useEffect(() => {
    let alive = true
    if (!profiles.has(route.artist)) {
      window.nocta
        .artistProfile({ name: route.artist, source: route.source, id: route.id })
        .then((p) => {
          profiles.set(route.artist, p)
          if (alive) setProfile(p)
        })
        .catch((e: Error) => alive && setError(e.message))
    }
    // Топ Spotify ищется дольше: страница не ждёт его и дорисовывает раздел, когда он придёт.
    if (!tops.has(route.artist)) {
      window.nocta
        .artistTop(route.artist, spotifyLinks(route.artist))
        .catch(() => null)
        .then((t) => {
          tops.set(route.artist, t)
          if (alive) setTop(t)
        })
    }
    return () => {
      alive = false
    }
  }, [route.artist, route.source, route.id])

  if (error) {
    return (
      <div className="page">
        <EmptyState
          icon={<Disc3 size={26} />}
          title="Не удалось открыть"
          text={error}
          action={
            <button type="button" className="btn" onClick={back}>
              Назад
            </button>
          }
        />
      </div>
    )
  }
  if (!profile) {
    return (
      <div className="page">
        <CardSkeleton />
      </div>
    )
  }

  // «Не нравится» у исполнителя не показывается: найти такой трек можно только поиском.
  const topTracks = (top?.tracks ?? []).filter(keep)
  const otherTracks = profile.tracks.filter(keep)
  const best = topTracks.length ? topTracks : otherTracks
  const empty = !profile.tracks.length && !profile.albums.length && !top?.tracks.length
  const services = (Object.keys(profile.ids) as (keyof typeof sources)[]).filter((id) => sources[id])
  const shown = expanded ? otherTracks : otherTracks.slice(0, VISIBLE_TRACKS)

  return (
    <div className="page">
      <header className="collection-head">
        <Cover src={profile.picture} round className="collection-cover" />
        <div className="collection-text">
          <h1>{profile.name}</h1>
          <p className="muted artist-meta">
            {services.map((id) => (
              <SourceMark key={id} source={id} />
            ))}
            {profile.followers !== undefined && <span>{formatCount(profile.followers)} слушателей</span>}
          </p>
          <div className="collection-actions">
            <button type="button" className="btn btn-primary" disabled={!best.length} onClick={() => playTracks(best)}>
              <Play size={15} fill="currentColor" />
              Играть
            </button>
            <FollowButton profile={profile} />
          </div>
        </div>
      </header>

      {empty && (
        <EmptyState
          icon={<Mic2 size={26} />}
          title="Исполнитель не найден"
          text={top === undefined ? 'Ищем его в Spotify…' : 'Ни один включённый источник не знает этого имени'}
        />
      )}

      {topTracks.length ? (
        <Section title="Топ на Spotify" icon={<Trophy size={18} />} hint="Самое прослушиваемое. Звук ищем в ваших источниках">
          <TrackList tracks={topTracks} />
        </Section>
      ) : null}

      {otherTracks.length > 0 && (
        <Section
          title={topTracks.length ? 'Другие треки' : 'Популярные треки'}
          icon={<Mic2 size={18} />}
          hint={top === null ? 'На Spotify этого исполнителя найти не удалось' : undefined}
        >
          <TrackList tracks={shown} />
          {otherTracks.length > VISIBLE_TRACKS && (
            <button type="button" className="btn show-more" onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Свернуть' : `Показать все: ${otherTracks.length}`}
            </button>
          )}
        </Section>
      )}

      {profile.albums.length > 0 && (
        <Section title="Альбомы и синглы" icon={<Disc3 size={18} />}>
          <CardGrid>
            {profile.albums.map((a) => (
              <AlbumCard key={a.id} album={a} />
            ))}
          </CardGrid>
        </Section>
      )}
    </div>
  )
}
