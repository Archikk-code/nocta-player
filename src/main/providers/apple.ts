import { net } from 'electron'
import { artistKey } from '../../shared/recommend'
import type { Album, ParsedPlaylist, TopPlaylist, Track } from '../../shared/types'
import { parseApplePlaylist } from '../importers/parsers'
import { getJson, SourceError, USER_AGENT } from '../net'
import { JsonFile } from '../store'

const BASE = 'https://itunes.apple.com'
const LABEL = 'Apple Music'
const FEED = 'https://rss.marketingtools.apple.com/api/v2/ru/music/most-played'
const RUSSIAN_CHART = `${FEED}/100/songs.json`
const TOP_PLAYLISTS = `${FEED}/25/playlists.json`
const SINGLE_SUFFIX = /\s+-\s+(Single|EP)$/i
/** Часть русских треков есть только в российском магазине, часть импортированных только в другом. */
const STOREFRONTS = ['ru', 'us']
const CHART_TTL_MS = 6 * 3_600_000
const CHART_ATTEMPTS = 7
const CHART_ATTEMPT_GAP_MS = 2500
const CHART_TIMEOUT_MS = 8000

const chartFile = new JsonFile<{ at: number; tracks: Track[] }>('chart.json')
const playlistsFile = new JsonFile<{ at: number; items: TopPlaylist[] }>('apple-playlists.json')
let loadingChart: Promise<Track[]> | null = null

interface ItunesItem {
  wrapperType?: string
  kind?: string
  trackId?: number
  collectionId?: number
  trackName?: string
  artistName?: string
  collectionName?: string
  trackTimeMillis?: number
  artworkUrl100?: string
  previewUrl?: string
  trackViewUrl?: string
  isrc?: string
  artistId?: number
  collectionViewUrl?: string
  releaseDate?: string
  trackCount?: number
}

function bigCover(url?: string): string | undefined {
  return url?.replace('100x100bb', '600x600bb')
}

function toTrack(t: ItunesItem): Track {
  return {
    id: `apple:${t.trackId}`,
    source: 'apple',
    sourceId: String(t.trackId),
    title: t.trackName ?? '',
    artist: t.artistName ?? '',
    album: t.collectionName,
    durationMs: t.trackTimeMillis,
    cover: bigCover(t.artworkUrl100),
    link: t.trackViewUrl,
    previewOnly: true
  }
}

export async function searchTracks(query: string, limit = 20): Promise<Track[]> {
  const res = await getJson<{ results: ItunesItem[] }>(
    `${BASE}/search?term=${encodeURIComponent(query)}&entity=song&limit=${limit}`,
    LABEL
  )
  return (res?.results ?? []).filter((t) => t.trackId && t.previewUrl).map(toTrack)
}

export async function previewUrl(id: string): Promise<string | null> {
  for (const country of STOREFRONTS) {
    const res = await getJson<{ results: ItunesItem[] }>(
      `${BASE}/lookup?id=${encodeURIComponent(id)}&country=${country}`,
      LABEL
    )
    if (res?.results?.[0]?.previewUrl) return res.results[0].previewUrl
  }
  return null
}

export async function findArtist(name: string): Promise<{ id: string; name: string } | null> {
  const res = await getJson<{ results: ItunesItem[] }>(
    `${BASE}/search?term=${encodeURIComponent(name)}&entity=musicArtist&country=ru&limit=8`,
    LABEL
  )
  const hit = res?.results?.find((a) => a.artistName && artistKey(a.artistName) === artistKey(name))
  return hit?.artistId ? { id: String(hit.artistId), name: hit.artistName! } : null
}

export async function artistAlbums(id: string): Promise<Album[]> {
  const res = await getJson<{ results: ItunesItem[] }>(
    `${BASE}/lookup?id=${encodeURIComponent(id)}&entity=album&country=ru&limit=50&sort=recent`,
    LABEL
  )
  return (res?.results ?? [])
    .filter((a) => a.wrapperType === 'collection' && a.collectionId && a.collectionViewUrl)
    .map((a) => {
      const title = a.collectionName ?? ''
      return {
        id: `apple:${a.collectionId}`,
        source: 'apple',
        title: title.replace(SINGLE_SUFFIX, ''),
        artist: a.artistName ?? '',
        cover: bigCover(a.artworkUrl100),
        releaseDate: a.releaseDate?.slice(0, 10),
        trackCount: a.trackCount,
        kind: SINGLE_SUFFIX.test(title) ? 'single' : 'album',
        link: a.collectionViewUrl!
      }
    })
}

export async function artistSongs(id: string): Promise<Track[]> {
  const res = await getJson<{ results: ItunesItem[] }>(
    `${BASE}/lookup?id=${encodeURIComponent(id)}&entity=song&country=ru&limit=30`,
    LABEL
  )
  return (res?.results ?? []).filter((t) => t.trackId && t.previewUrl).map(toTrack)
}

/** Лента отвечает примерно на 6 запросов из 10, остальные зависают или дают 502, бывает 4 отказа подряд. */
async function feedResults<T>(url: string, failure: string): Promise<T[]> {
  let answered = false
  const attempt = async (i: number) => {
    await new Promise((r) => setTimeout(r, i * CHART_ATTEMPT_GAP_MS))
    if (answered) throw new SourceError('Уже есть ответ.')
    const feed = await getJson<{ feed?: { results?: T[] } }>(url, LABEL, { timeoutMs: CHART_TIMEOUT_MS })
    answered = true
    return feed?.feed?.results ?? []
  }
  try {
    return await Promise.any(Array.from({ length: CHART_ATTEMPTS }, (_, i) => attempt(i)))
  } catch {
    throw new SourceError(failure)
  }
}

async function chartIds(): Promise<string[]> {
  const results = await feedResults<{ id: string }>(RUSSIAN_CHART, 'Apple Music: чарт России сейчас не отвечает.')
  return results.map((t) => t.id)
}

export async function topPlaylists(): Promise<TopPlaylist[]> {
  const saved = playlistsFile.read()
  if (saved && Date.now() - saved.at < CHART_TTL_MS) return saved.items
  try {
    const results = await feedResults<{ id: string; name: string; artworkUrl100?: string; url: string }>(
      TOP_PLAYLISTS,
      'Apple Music: топ плейлистов сейчас не отвечает.'
    )
    const items: TopPlaylist[] = results.map((p) => ({
      id: `apple:${p.id}`,
      source: 'apple',
      name: p.name,
      cover: bigCover(p.artworkUrl100),
      subtitle: 'Топ России в Apple Music',
      link: p.url
    }))
    if (items.length) await playlistsFile.write({ at: Date.now(), items })
    return items
  } catch (e) {
    if (saved?.items.length) return saved.items
    throw e
  }
}

async function importPlaylist(link: string): Promise<ParsedPlaylist> {
  let html: string
  try {
    const res = await net.fetch(link, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new SourceError(`Apple Music: сервер ответил ошибкой ${res.status}.`)
    html = await res.text()
  } catch (e) {
    if (e instanceof SourceError) throw e
    throw new SourceError('Apple Music: нет соединения. Проверьте интернет.')
  }
  const parsed = parseApplePlaylist(html)
  if (!parsed?.tracks.length) throw new SourceError('Apple Music: этот плейлист не удалось прочитать.')
  return { ...parsed, origin: link }
}

/**
 * Deezer ушёл из России и его чарт пуст, а лента Apple Music обновляется ежедневно.
 * В ленте нет длительности, без неё не проверить совпадение с полной версией, поэтому данные берём из lookup.
 */
async function loadChart(): Promise<Track[]> {
  const ids = await chartIds()
  if (!ids.length) return []
  const found = await getJson<{ results: ItunesItem[] }>(
    `${BASE}/lookup?id=${ids.join(',')}&country=ru&entity=song&limit=200`,
    LABEL
  )
  const byId = new Map(found?.results?.map((t) => [String(t.trackId), t]))
  return ids.flatMap((id) => byId.get(id) ?? []).filter((t) => t.previewUrl).map(toTrack)
}

async function refreshChart(saved: { tracks: Track[] } | null): Promise<Track[]> {
  try {
    const tracks = await loadChart()
    if (tracks.length) await chartFile.write({ at: Date.now(), tracks })
    return tracks.length ? tracks : (saved?.tracks ?? [])
  } catch (e) {
    if (saved?.tracks.length) return saved.tracks
    throw e
  }
}

export function russianChart(): Promise<Track[]> {
  const saved = chartFile.read()
  if (saved && Date.now() - saved.at < CHART_TTL_MS) return Promise.resolve(saved.tracks)
  loadingChart ??= refreshChart(saved).finally(() => {
    loadingChart = null
  })
  return loadingChart
}

export async function importByUrl(link: string): Promise<ParsedPlaylist> {
  const parsed = new URL(link)
  const songId = parsed.searchParams.get('i')
  const last = parsed.pathname.split('/').filter(Boolean).pop() ?? ''
  if (parsed.pathname.includes('/playlist/')) return importPlaylist(link)
  const id = songId ?? (/^\d+$/.test(last) ? last : null)
  if (!id) throw new SourceError('Apple Music: не удалось распознать ссылку на альбом или песню.')

  let items: ItunesItem[] = []
  for (const country of STOREFRONTS) {
    const res = await getJson<{ results: ItunesItem[] }>(
      `${BASE}/lookup?id=${encodeURIComponent(id)}&entity=song&limit=200&country=${country}`,
      LABEL
    )
    items = res?.results ?? []
    if (items.some((i) => i.kind === 'song')) break
  }
  const songs = items.filter((i) => i.kind === 'song' && i.trackId)
  if (!songs.length) throw new SourceError('Apple Music: по этой ссылке ничего не нашлось.')
  const head = items.find((i) => i.wrapperType === 'collection') ?? songs[0]
  return {
    name: head.collectionName ?? head.trackName ?? 'Apple Music',
    tracks: songs.map(toTrack),
    cover: bigCover(head.artworkUrl100),
    origin: link
  }
}
