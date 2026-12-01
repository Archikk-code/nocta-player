import { net } from 'electron'
import type { ArtistTop, ParsedPlaylist, TopPlaylist, Track } from '../../shared/types'
import { externalTrack, parseEmbed, type EmbedEntity, type EmbedTrack } from '../importers/parsers'
import { SourceError, USER_AGENT } from '../net'

const EMBED = 'https://open.spotify.com/embed'
const LIST_LIMIT = 100
/** Подборки самого Spotify: чартов по странам в открытом доступе нет, у России их нет совсем. */
const EDITORIAL = ['37i9dQZEVXbMDoHDwVN2tF', '37i9dQZEVXbNG2KDcFcKOF', '37i9dQZF1DXcBWIGoYBM5M', '37i9dQZF1DX0XUsuxWHRQd', '37i9dQZF1DX4dyzvuaRJ0n', '37i9dQZF1DWXRqgorJj26U']
const COPY_HINT = 'выделите трек в приложении Spotify, нажмите Ctrl+A и Ctrl+C и вставьте сюда'

const TRACK_WORKERS = 4
/** Примерно после 190 запросов подряд Spotify отвечает 429, поэтому держим темп ниже предела. */
const TRACK_GAP_MS = 250
const RATE_PAUSE_MS = 10000
const RATE_RETRIES = 6
const MAX_FAILS_IN_ROW = 20
const EDITORIAL_TTL_MS = 6 * 3_600_000

const previewCache = new Map<string, string | null>()
let editorialCache: { at: number; tracks: Track[] } | null = null
let editorialLoading: Promise<Track[]> | null = null

export function trackIdFromLink(link?: string): string | null {
  return link?.match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/i)?.[1] ?? null
}

/** Официальное 30-секундное превью с публичной страницы встраивания Spotify (вход и ключи не нужны). */
export async function previewUrl(id: string): Promise<string | null> {
  if (!/^[A-Za-z0-9]{22}$/.test(id)) return null
  if (previewCache.has(id)) return previewCache.get(id) ?? null
  try {
    const entity = await loadEntity('track', id)
    const url = entity.audioPreview?.url ?? null
    previewCache.set(id, url)
    return url
  } catch {
    return null
  }
}

async function editorialTracks(): Promise<Track[]> {
  if (editorialCache && Date.now() - editorialCache.at < EDITORIAL_TTL_MS) return editorialCache.tracks
  editorialLoading ??= (async () => {
    const res = await Promise.allSettled(EDITORIAL.map((id) => loadEntity('playlist', id)))
    const seen = new Set<string>()
    const tracks: Track[] = []
    for (const r of res) {
      if (r.status !== 'fulfilled') continue
      for (const item of r.value.trackList ?? []) {
        const track = toTrack(item, {})
        if (!track || seen.has(track.id)) continue
        seen.add(track.id)
        tracks.push(track)
      }
    }
    if (tracks.length) editorialCache = { at: Date.now(), tracks }
    return tracks
  })().finally(() => {
    editorialLoading = null
  })
  return editorialLoading
}

/** Поиск по кэшированным официальным подборкам Spotify (чарты и мировые хиты без входа). */
export async function searchEditorial(query: string): Promise<Track[]> {
  const words = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2)
  if (!words.length) return []
  const list = await editorialTracks().catch(() => [] as Track[])
  return list
    .filter((t) => {
      const hay = `${t.artist} ${t.title}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    .slice(0, 12)
}

class RateLimited extends SourceError {}

function entityCover(e: EmbedEntity): string | undefined {
  const images = e.visualIdentity?.image
  const best = images?.length ? [...images].sort((a, b) => (b.maxWidth ?? 0) - (a.maxWidth ?? 0))[0].url : undefined
  return best ?? e.coverArt?.sources?.[0]?.url
}

function toTrack(t: EmbedTrack, extra: Partial<Track>): Track | null {
  if (!t.title) return null
  const id = t.uri?.split(':').pop()
  return {
    ...externalTrack(t.title, (t.subtitle ?? '').replace(/\s*,\s*/g, ', ').trim(), {
      durationMs: t.duration,
      link: id ? `https://open.spotify.com/track/${id}` : undefined,
      ...extra
    }),
    source: 'spotify'
  }
}

function entityToTrack(e: EmbedEntity): Track | null {
  const artist = e.artists?.map((a) => a.name).filter(Boolean).join(', ') ?? ''
  return toTrack(
    { uri: e.uri, title: e.title ?? e.name, subtitle: artist, duration: e.duration },
    { cover: entityCover(e) }
  )
}

function notFound(kind: string): SourceError {
  return new SourceError(
    kind === 'playlist'
      ? `Spotify не показывает этот плейлист: он закрыт или удалён. Чтобы перенести закрытый плейлист, ${COPY_HINT}.`
      : 'Spotify: по этой ссылке ничего не найдено.'
  )
}

/**
 * Страница встраивания публична: её вставляют к себе любые сайты, вход и токены не нужны.
 * Она показывает название и список треков. Аудио Spotify защищено DRM и здесь не используется.
 */
async function loadEntity(kind: string, id: string): Promise<EmbedEntity> {
  let html: string
  try {
    const res = await net.fetch(`${EMBED}/${kind}/${id}`, {
      headers: { 'user-agent': USER_AGENT, 'accept-language': 'ru,en;q=0.8' },
      signal: AbortSignal.timeout(15000)
    })
    if (res.status === 404) throw notFound(kind)
    if (res.status === 429) throw new RateLimited('Spotify: слишком много запросов, попробуйте через минуту.')
    if (!res.ok) throw new SourceError(`Spotify: сервер ответил ошибкой ${res.status}.`)
    html = await res.text()
  } catch (e) {
    if (e instanceof SourceError) throw e
    throw new SourceError('Spotify: нет соединения. Проверьте интернет.')
  }

  const page = parseEmbed(html)
  if (page?.status === 404) throw notFound(kind)
  if (!page?.entity) throw new SourceError('Spotify изменил страницу плейлиста: нужно обновление Nocta.')
  return page.entity
}

/** Топ исполнителя лежит на той же публичной странице встраивания, вход не нужен. */
export async function artistTop(id: string): Promise<ArtistTop> {
  const entity = await loadEntity('artist', id)
  return {
    tracks: (entity.trackList ?? []).flatMap((t) => toTrack(t, {}) ?? []),
    url: `https://open.spotify.com/artist/${id}`
  }
}

/** Трек из импортированного плейлиста даёт точный номер исполнителя, без поиска по имени. */
export async function trackArtists(id: string): Promise<{ name: string; id: string }[]> {
  const entity = await loadEntity('track', id)
  return (entity.artists ?? []).flatMap((a) => {
    const artistId = a.uri?.split(':').pop()
    return a.name && artistId ? [{ name: a.name, id: artistId }] : []
  })
}

export async function topPlaylists(): Promise<TopPlaylist[]> {
  const entities = await Promise.allSettled(EDITORIAL.map((id) => loadEntity('playlist', id)))
  return entities.flatMap((result, i): TopPlaylist[] => {
    if (result.status === 'rejected') return []
    const e = result.value
    return [
      {
        id: `spotify:${EDITORIAL[i]}`,
        source: 'spotify',
        name: e.title ?? e.name ?? 'Spotify',
        cover: entityCover(e),
        subtitle: 'Подборка Spotify',
        link: `https://open.spotify.com/playlist/${EDITORIAL[i]}`
      }
    ]
  })
}

export async function importByUrl(link: string): Promise<ParsedPlaylist> {
  const url = new URL(link)
  const match = url.pathname.match(/(playlist|album|track)\/([A-Za-z0-9]+)/)
  if (!match) throw new SourceError('Spotify: нужна ссылка на плейлист, альбом или трек.')
  const [, kind, id] = match

  const entity = await loadEntity(kind, id)
  const cover = entityCover(entity)
  if (kind === 'track') {
    const track = entityToTrack(entity)
    return { name: entity.title ?? 'Spotify', tracks: track ? [track] : [], cover, origin: link }
  }

  const album = kind === 'album' ? (entity.title ?? entity.name) : undefined
  const list = entity.trackList ?? []
  const tracks = list.flatMap((t) => toTrack(t, kind === 'album' ? { album, cover } : {}) ?? [])
  if (!tracks.length) throw notFound(kind)
  return {
    name: entity.title ?? entity.name ?? 'Spotify',
    tracks,
    cover,
    origin: link,
    warning:
      list.length >= LIST_LIMIT
        ? `Spotify показывает только первые ${LIST_LIMIT} треков. Чтобы перенести весь плейлист, ${COPY_HINT}.`
        : undefined
  }
}

/** Закрытый плейлист по ссылке недоступен, но страница каждого его трека публична. */
export async function importTracks(
  ids: string[],
  name: string,
  onProgress: (done: number, total: number) => void
): Promise<ParsedPlaylist> {
  const tracks = new Array<Track | null>(ids.length).fill(null)
  let next = 0
  let done = 0
  let slot = 0
  let failsInRow = 0

  const takeSlot = async () => {
    const now = Date.now()
    const at = Math.max(slot, now)
    slot = at + TRACK_GAP_MS
    if (at > now) await new Promise((r) => setTimeout(r, at - now))
  }

  const read = async (id: string): Promise<Track | null> => {
    for (let attempt = 0; ; attempt++) {
      await takeSlot()
      try {
        return entityToTrack(await loadEntity('track', id))
      } catch (e) {
        if (!(e instanceof RateLimited) || attempt === RATE_RETRIES) return null
        slot = Date.now() + RATE_PAUSE_MS
      }
    }
  }

  const worker = async () => {
    while (next < ids.length && failsInRow < MAX_FAILS_IN_ROW) {
      const at = next++
      tracks[at] = await read(ids[at])
      failsInRow = tracks[at] ? 0 : failsInRow + 1
      onProgress(++done, ids.length)
    }
  }

  onProgress(0, ids.length)
  await Promise.all(Array.from({ length: TRACK_WORKERS }, worker))

  const found = tracks.flatMap((t) => t ?? [])
  if (!found.length) throw new SourceError('Spotify: не удалось прочитать треки. Проверьте интернет.')
  const missed = ids.length - found.length
  return {
    name,
    tracks: found,
    warning: missed ? `Не удалось прочитать треков: ${missed} из ${ids.length}.` : undefined
  }
}
