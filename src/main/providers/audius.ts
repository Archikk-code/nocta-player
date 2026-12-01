import { artistKey } from '../../shared/recommend'
import type { Album, Artist, ArtistPage, ParsedPlaylist, SourceStats, Track } from '../../shared/types'
import { mediaUrl } from '../../shared/media.ts'
import { getJson, SourceError } from '../net'

const BASE = 'https://api.audius.co/v1'
const APP = 'NoctaPlayer'
const LABEL = 'Audius'

type Artwork = { '150x150'?: string; '480x480'?: string; mirrors?: string[] } | null

interface AudiusTrack {
  id: string
  title: string
  duration?: number
  permalink?: string
  genre?: string
  is_streamable?: boolean
  is_stream_gated?: boolean
  is_delete?: boolean
  access?: { stream?: boolean }
  artwork?: Artwork
  user?: { name?: string }
  play_count?: number
  favorite_count?: number
  repost_count?: number
}

interface AudiusUser {
  id: string
  name: string
  follower_count?: number
  profile_picture?: Artwork
}

interface AudiusPlaylist {
  id: string
  playlist_name: string
  artwork?: Artwork
  permalink?: string
  release_date?: string
  created_at?: string
  track_count?: number
}

function url(path: string, params: Record<string, string | number> = {}): string {
  const q = new URLSearchParams({ app_name: APP })
  for (const [k, v] of Object.entries(params)) q.set(k, String(v))
  return `${BASE}${path}?${q}`
}

/**
 * Картинки лежат на десятках независимых узлов, часть из них бывает недоступна.
 * Ссылка хранит все зеркала, а живой узел выбирает протокол nocta://art.
 */
function artUrl(art: Artwork | undefined): string | undefined {
  const primary = art?.['480x480'] ?? art?.['150x150']
  if (!primary) return undefined
  const { host, pathname } = new URL(primary)
  const mirrors = (art?.mirrors ?? []).map((m) => new URL(m).host)
  return mediaUrl('art', `${pathname}?h=${[...new Set([host, ...mirrors])].join(',')}`)
}

function playable(t: AudiusTrack): boolean {
  if (t.is_delete || t.is_stream_gated || t.is_streamable === false) return false
  return t.access?.stream !== false
}

function toTrack(t: AudiusTrack): Track {
  return {
    id: `audius:${t.id}`,
    source: 'audius',
    sourceId: t.id,
    title: t.title,
    artist: t.user?.name ?? '',
    album: t.genre || undefined,
    durationMs: t.duration ? t.duration * 1000 : undefined,
    cover: artUrl(t.artwork),
    link: t.permalink ? `https://audius.co${t.permalink}` : undefined,
    plays: t.play_count
  }
}

export async function trackStats(id: string): Promise<SourceStats | null> {
  const res = await getJson<{ data?: AudiusTrack }>(url(`/tracks/${id}`), LABEL, { allow404: true })
  const t = res?.data
  return t ? { plays: t.play_count, likes: t.favorite_count, reposts: t.repost_count } : null
}

export async function searchTracks(query: string, limit = 20): Promise<Track[]> {
  const res = await getJson<{ data: AudiusTrack[] }>(url('/tracks/search', { query, limit }), LABEL)
  return (res?.data ?? []).filter(playable).map(toTrack)
}

export async function searchArtists(query: string, limit = 6): Promise<Artist[]> {
  const res = await getJson<{ data: AudiusUser[] }>(url('/users/search', { query, limit }), LABEL)
  return (res?.data ?? []).map((u) => ({
    id: `audius:${u.id}`,
    source: 'audius',
    sourceId: u.id,
    name: u.name,
    picture: artUrl(u.profile_picture),
    followers: u.follower_count
  }))
}

export async function findArtist(name: string): Promise<Artist | null> {
  const found = await searchArtists(name, 8)
  return found.find((a) => artistKey(a.name) === artistKey(name)) ?? null
}

export async function artistAlbums(id: string, artist: string): Promise<Album[]> {
  const res = await getJson<{ data: AudiusPlaylist[] }>(url(`/users/${id}/albums`, { limit: 50 }), LABEL, { allow404: true })
  return (res?.data ?? []).flatMap((a) =>
    a.permalink
      ? [
          {
            id: `audius:${a.id}`,
            source: 'audius' as const,
            title: a.playlist_name,
            artist,
            cover: artUrl(a.artwork),
            releaseDate: (a.release_date ?? a.created_at)?.slice(0, 10),
            trackCount: a.track_count,
            kind: 'album' as const,
            link: `https://audius.co${a.permalink}`
          }
        ]
      : []
  )
}

export async function trending(limit = 12): Promise<Track[]> {
  const res = await getJson<{ data: AudiusTrack[] }>(url('/tracks/trending', { limit }), LABEL)
  return (res?.data ?? []).filter(playable).map(toTrack)
}

export async function artistPage(id: string): Promise<ArtistPage> {
  const [user, tracks] = await Promise.all([
    getJson<{ data: AudiusUser }>(url(`/users/${id}`), LABEL),
    getJson<{ data: AudiusTrack[] }>(url(`/users/${id}/tracks`, { limit: 50, sort: 'plays' }), LABEL)
  ])
  if (!user?.data) throw new SourceError('Audius: исполнитель не найден.')
  return {
    artist: {
      id: `audius:${id}`,
      source: 'audius',
      sourceId: id,
      name: user.data.name,
      picture: artUrl(user.data.profile_picture),
      followers: user.data.follower_count
    },
    tracks: (tracks?.data ?? []).filter(playable).map(toTrack)
  }
}

export function streamUrl(id: string): string {
  return url(`/tracks/${id}/stream`)
}

/** Импорт по ссылке на плейлист, альбом или трек через официальный resolve. */
export async function importByUrl(link: string): Promise<ParsedPlaylist> {
  const res = await getJson<{ data: (AudiusPlaylist & Partial<AudiusTrack>)[] | AudiusTrack }>(
    url('/resolve', { url: link }),
    LABEL,
    { allow404: true }
  )
  if (!res?.data) throw new SourceError('Audius: по этой ссылке ничего не нашлось.')

  if (!Array.isArray(res.data)) {
    const t = res.data
    return { name: t.title, tracks: [toTrack(t)], origin: link }
  }
  const playlist = res.data[0]
  if (!playlist?.playlist_name) throw new SourceError('Audius: это не плейлист и не трек.')
  const items = await getJson<{ data: AudiusTrack[] }>(url(`/playlists/${playlist.id}/tracks`), LABEL)
  return {
    name: playlist.playlist_name,
    tracks: (items?.data ?? []).filter(playable).map(toTrack),
    cover: artUrl(playlist.artwork),
    origin: link
  }
}
