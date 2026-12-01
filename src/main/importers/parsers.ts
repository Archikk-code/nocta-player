import path from 'node:path'
import type { ParsedPlaylist, Playlist, Track } from '../../shared/types'

export function externalTrack(title: string, artist: string, extra: Partial<Track> = {}): Track {
  const key = `${artist}|${title}`.toLowerCase().trim()
  return { id: `external:${key}`, source: 'external', sourceId: key, title, artist, ...extra }
}

export function localTrack(filePath: string, title: string, artist: string, extra: Partial<Track> = {}): Track {
  return { id: `local:${filePath}`, source: 'local', sourceId: filePath, filePath, title, artist, ...extra }
}

/** Сам домен или его поддомен. Простое «заканчивается на» пропустило бы notsoundcloud.com. */
export function hostIs(host: string, domain: string): boolean {
  const h = host.toLowerCase()
  return h === domain || h.endsWith(`.${domain}`)
}

function baseName(fileName: string): string {
  return path.basename(fileName, path.extname(fileName))
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
}

function splitArtistTitle(text: string): { artist: string; title: string } {
  const m = text.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  if (m) return { artist: m[1].trim(), title: m[2].trim() }
  return { artist: '', title: text.trim() }
}

function isUrl(s: string): boolean {
  return /^https?:\/\//i.test(s)
}

function entryToTrack(location: string, label: string, durationSec: number | undefined, baseDir?: string): Track {
  const { artist, title } = splitArtistTitle(label || baseName(location))
  const durationMs = durationSec && durationSec > 0 ? Math.round(durationSec * 1000) : undefined
  if (isUrl(location) || !baseDir) return externalTrack(title, artist, { durationMs })
  let filePath = location.replace(/^file:\/+/i, '')
  try {
    filePath = decodeURI(filePath)
  } catch {
    // Имя файла с символом %, не закодированное как URI: оставляем как есть.
  }
  return localTrack(path.resolve(baseDir, filePath), title, artist, { durationMs })
}

export function parseM3u(content: string, baseDir?: string): Track[] {
  const tracks: Track[] = []
  let label = ''
  let duration: number | undefined
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.replace(/^﻿/, '').trim()
    if (!line) continue
    if (line.toUpperCase().startsWith('#EXTINF:')) {
      const m = line.match(/^#EXTINF:(-?\d+(?:\.\d+)?)[^,]*,(.*)$/i)
      duration = m ? Number(m[1]) : undefined
      label = m ? m[2].trim() : ''
      continue
    }
    if (line.startsWith('#')) continue
    tracks.push(entryToTrack(line, label, duration, baseDir))
    label = ''
    duration = undefined
  }
  return tracks
}

export function parsePls(content: string, baseDir?: string): Track[] {
  const files = new Map<number, string>()
  const titles = new Map<number, string>()
  const lengths = new Map<number, number>()
  for (const raw of content.split(/\r?\n/)) {
    const m = raw.trim().match(/^(File|Title|Length)(\d+)=(.*)$/i)
    if (!m) continue
    const n = Number(m[2])
    const key = m[1].toLowerCase()
    if (key === 'file') files.set(n, m[3].trim())
    else if (key === 'title') titles.set(n, m[3].trim())
    else lengths.set(n, Number(m[3]))
  }
  return [...files.keys()]
    .sort((a, b) => a - b)
    .map((n) => entryToTrack(files.get(n)!, titles.get(n) ?? '', lengths.get(n), baseDir))
}

export function parseXspf(content: string, baseDir?: string): Track[] {
  const tag = (block: string, name: string): string | undefined => {
    const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'))
    return m ? unescapeXml(m[1].trim()) : undefined
  }
  const tracks: Track[] = []
  for (const m of content.matchAll(/<track\b[^>]*>([\s\S]*?)<\/track>/gi)) {
    const block = m[1]
    const title = tag(block, 'title')
    const artist = tag(block, 'creator') ?? ''
    const album = tag(block, 'album')
    const location = tag(block, 'location')
    const durationRaw = tag(block, 'duration')
    const durationMs = durationRaw ? Number(durationRaw) || undefined : undefined
    if (location && !isUrl(location) && baseDir) {
      const t = entryToTrack(location, title ? `${artist} - ${title}` : '', undefined, baseDir)
      tracks.push({ ...t, album, durationMs })
    } else if (title) {
      tracks.push(externalTrack(title, artist, { album, durationMs }))
    }
  }
  return tracks
}

export function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^﻿/, '')
  const firstLine = clean.slice(0, clean.search(/\r?\n|$/))
  const delimiter = [',', ';', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') {
        quoted = false
      } else {
        cell += c
      }
    } else if (c === '"') {
      quoted = true
    } else if (c === delimiter) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((v) => v.trim())) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += c
    }
  }
  row.push(cell)
  if (row.some((v) => v.trim())) rows.push(row)
  return rows
}

const CSV_COLUMNS = {
  title: ['track name', 'trackname', 'song title', 'song', 'title', 'track', 'name', 'название', 'трек'],
  artist: ['artist name(s)', 'artist name', 'artist name 1', 'artists', 'artist', 'creator', 'исполнитель', 'артист'],
  album: ['album name', 'album title', 'album', 'альбом'],
  duration: ['duration (ms)', 'track duration (ms)', 'duration_ms'],
  isrc: ['isrc'],
  playlist: ['playlist name', 'playlist', 'плейлист']
}

function findColumn(header: string[], names: string[]): number {
  for (const name of names) {
    const i = header.indexOf(name)
    if (i >= 0) return i
  }
  return -1
}

export function parseCsv(content: string, fileName: string): ParsedPlaylist[] {
  const rows = parseCsvRows(content)
  if (rows.length < 2) return []
  const header = rows[0].map((h) => h.trim().toLowerCase())
  const col = {
    title: findColumn(header, CSV_COLUMNS.title),
    artist: findColumn(header, CSV_COLUMNS.artist),
    album: findColumn(header, CSV_COLUMNS.album),
    duration: findColumn(header, CSV_COLUMNS.duration),
    isrc: findColumn(header, CSV_COLUMNS.isrc),
    playlist: findColumn(header, CSV_COLUMNS.playlist)
  }
  if (col.title < 0) {
    throw new Error('В CSV нет колонки с названием трека (например, «Track Name» или «Название»).')
  }
  const groups = new Map<string, Track[]>()
  const fallback = baseName(fileName)
  for (const row of rows.slice(1)) {
    const title = row[col.title]?.trim()
    if (!title) continue
    const artist = col.artist >= 0 ? (row[col.artist] ?? '').replace(/\s*;\s*/g, ', ').trim() : ''
    const album = col.album >= 0 ? row[col.album]?.trim() || undefined : undefined
    const ms = col.duration >= 0 ? Number(row[col.duration]) : NaN
    const isrc = col.isrc >= 0 ? row[col.isrc]?.trim() || undefined : undefined
    const group = (col.playlist >= 0 && row[col.playlist]?.trim()) || fallback
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(externalTrack(title, artist, { album, isrc, durationMs: ms > 0 ? ms : undefined }))
  }
  return [...groups].map(([name, tracks]) => ({ name, tracks }))
}

export interface EmbedTrack {
  uri?: string
  title?: string
  subtitle?: string
  duration?: number
  audioPreview?: { url?: string } | null
}

export interface EmbedEntity {
  type?: string
  name?: string
  title?: string
  subtitle?: string
  uri?: string
  duration?: number
  audioPreview?: { url?: string } | null
  artists?: { name?: string; uri?: string }[]
  trackList?: EmbedTrack[]
  coverArt?: { sources?: { url: string }[] }
  visualIdentity?: { image?: { url: string; maxWidth?: number }[] }
}

/**
 * Страница встраивания отвечает HTTP 200 даже для закрытого плейлиста:
 * настоящий статус лежит внутри данных страницы. null значит, что разметка стала другой.
 */
export function parseEmbed(html: string): { entity?: EmbedEntity; status?: number } | null {
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
  if (!match) return null
  const data = JSON.parse(match[1]) as {
    props?: { pageProps?: { status?: number; state?: { data?: { entity?: EmbedEntity } } } }
  }
  const props = data.props?.pageProps
  return { entity: props?.state?.data?.entity, status: props?.status }
}

interface ApplePageSection {
  itemKind?: string
  items?: {
    title?: string
    duration?: number
    contentDescriptor?: { identifiers?: { storeAdamID?: string }; url?: string }
    artwork?: { dictionary?: { url?: string } }
    subtitleLinks?: { title?: string }[]
    tertiaryLinks?: { title?: string }[]
  }[]
}

const APPLE_COVER_SIZE = '600x600bb.jpg'

function appleArtwork(item?: { artwork?: { dictionary?: { url?: string } } }): string | undefined {
  return item?.artwork?.dictionary?.url?.replace('{w}x{h}bb.{f}', APPLE_COVER_SIZE)
}

/** Открытый API Apple плейлистов не отдаёт, а публичная страница содержит их в данных для первой отрисовки. */
export function parseApplePlaylist(html: string): ParsedPlaylist | null {
  const match = html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/)
  if (!match) return null
  const data = JSON.parse(match[1]) as { data?: { data?: { sections?: ApplePageSection[] } }[] }
  const sections = data.data?.[0]?.data?.sections ?? []
  const head = sections.find((s) => s.itemKind === 'containerDetailHeaderLockup')?.items?.[0]
  const list = sections.find((s) => s.itemKind === 'trackLockup')?.items ?? []
  const tracks = list.flatMap((item): Track[] => {
    const id = item.contentDescriptor?.identifiers?.storeAdamID
    if (!id || !item.title) return []
    return [
      {
        id: `apple:${id}`,
        source: 'apple',
        sourceId: id,
        title: item.title,
        artist: (item.subtitleLinks ?? []).flatMap((a) => a.title ?? []).join(', '),
        album: item.tertiaryLinks?.[0]?.title,
        durationMs: item.duration,
        cover: appleArtwork(item),
        link: item.contentDescriptor?.url,
        previewOnly: true
      }
    ]
  })
  return { name: head?.title ?? 'Apple Music', cover: appleArtwork(head), tracks }
}

/** Страница MusicBrainz перечисляет ссылки на сервисы: Spotify среди них не у всех. */
export function spotifyArtistFromRelations(relations: { url?: { resource?: string } }[] | undefined): string | null {
  for (const r of relations ?? []) {
    const id = r.url?.resource?.match(/open\.spotify\.com\/artist\/([A-Za-z0-9]{22})/)?.[1]
    if (id) return id
  }
  return null
}

const SPOTIFY_TRACK = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/gi

/** Ctrl+C по трекам в приложении Spotify даёт ссылки построчно, а поле ввода склеивает строки: ищем по всему тексту. */
export function parseSpotifyTrackIds(text: string): string[] {
  return [...new Set([...text.matchAll(SPOTIFY_TRACK)].map((m) => m[1]))]
}

interface SpotifyExportItem {
  track?: { trackName?: string; artistName?: string; albumName?: string } | null
}
interface SpotifyExport {
  playlists?: { name?: string; items?: SpotifyExportItem[] }[]
  tracks?: { artist?: string; album?: string; track?: string }[]
}

export function parseJson(content: string, fileName: string): ParsedPlaylist[] {
  const data = JSON.parse(content.replace(/^﻿/, '')) as SpotifyExport
  const result: ParsedPlaylist[] = []
  for (const p of data.playlists ?? []) {
    const tracks: Track[] = []
    for (const item of p.items ?? []) {
      const t = item.track
      if (!t?.trackName) continue
      tracks.push(externalTrack(t.trackName, t.artistName ?? '', { album: t.albumName || undefined }))
    }
    if (tracks.length) result.push({ name: p.name || baseName(fileName), tracks })
  }
  if (data.tracks?.length) {
    const tracks = data.tracks
      .filter((t) => t.track)
      .map((t) => externalTrack(t.track!, t.artist ?? '', { album: t.album || undefined }))
    if (tracks.length) result.push({ name: 'Spotify — любимые треки', tracks })
  }
  if (!result.length) {
    throw new Error('Формат JSON не распознан. Подходит выгрузка данных Spotify (Playlist1.json, YourLibrary.json).')
  }
  return result
}

type PlistValue = string | number | boolean | PlistValue[] | { [k: string]: PlistValue }

export function parsePlist(xml: string): PlistValue {
  const re =
    /<key>([\s\S]*?)<\/key>|<(string|integer|real|date|data)>([\s\S]*?)<\/\2>|<(true|false)\s*\/>|<(dict|array)\s*\/>|<(\/?)(dict|array)>/g
  const stack: (PlistValue[] | { [k: string]: PlistValue })[] = []
  const keys: (string | null)[] = []
  let root: PlistValue | undefined

  const push = (value: PlistValue) => {
    const top = stack[stack.length - 1]
    if (!top) root = value
    else if (Array.isArray(top)) top.push(value)
    else if (keys[keys.length - 1] !== null) {
      top[keys[keys.length - 1]!] = value
      keys[keys.length - 1] = null
    }
  }

  for (const m of xml.matchAll(re)) {
    if (m[1] !== undefined) keys[keys.length - 1] = unescapeXml(m[1])
    else if (m[2]) {
      const raw = unescapeXml(m[3])
      push(m[2] === 'integer' || m[2] === 'real' ? Number(raw) : raw)
    } else if (m[4]) push(m[4] === 'true')
    else if (m[5]) push(m[5] === 'dict' ? {} : [])
    else if (m[6] === '/') {
      const done = stack.pop()!
      keys.pop()
      push(done)
    } else {
      stack.push(m[7] === 'dict' ? {} : [])
      keys.push(null)
    }
  }
  if (root === undefined) throw new Error('Пустой или повреждённый XML.')
  return root
}

export function parseAppleLibrary(content: string): ParsedPlaylist[] {
  const lib = parsePlist(content) as Record<string, PlistValue>
  const rawTracks = lib['Tracks'] as Record<string, Record<string, PlistValue>> | undefined
  if (!rawTracks) throw new Error('Это не медиатека Apple Music: в файле нет раздела Tracks.')

  const byId = new Map<string, Track>()
  for (const [id, t] of Object.entries(rawTracks)) {
    const title = t['Name'] as string | undefined
    if (!title) continue
    byId.set(
      id,
      externalTrack(title, (t['Artist'] as string) ?? '', {
        album: t['Album'] as string | undefined,
        durationMs: t['Total Time'] as number | undefined
      })
    )
  }

  const result: ParsedPlaylist[] = []
  for (const p of (lib['Playlists'] as Record<string, PlistValue>[] | undefined) ?? []) {
    if (p['Master'] || p['Distinguished Kind'] !== undefined || p['Folder']) continue
    const items = (p['Playlist Items'] as Record<string, number>[] | undefined) ?? []
    const tracks = items.flatMap((i) => byId.get(String(i['Track ID'])) ?? [])
    if (tracks.length) result.push({ name: (p['Name'] as string) || 'Плейлист', tracks })
  }
  if (!result.length && byId.size) result.push({ name: 'Apple Music — медиатека', tracks: [...byId.values()] })
  return result
}

export function parseTextList(content: string): Track[] {
  const tracks: Track[] = []
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.replace(/^﻿/, '').replace(/^\s*\d+[.)]\s*/, '').trim()
    if (!line || line.startsWith('#')) continue
    const { artist, title } = splitArtistTitle(line)
    tracks.push(externalTrack(title, artist))
  }
  return tracks
}

export function parsePlaylistFile(fileName: string, content: string, baseDir?: string): ParsedPlaylist[] {
  const ext = path.extname(fileName).toLowerCase()
  const single = (tracks: Track[]): ParsedPlaylist[] => (tracks.length ? [{ name: baseName(fileName), tracks }] : [])
  switch (ext) {
    case '.m3u':
    case '.m3u8':
      return single(parseM3u(content, baseDir))
    case '.pls':
      return single(parsePls(content, baseDir))
    case '.xspf':
      return single(parseXspf(content, baseDir))
    case '.csv':
    case '.tsv':
      return parseCsv(content, fileName)
    case '.json':
      return parseJson(content, fileName)
    case '.xml':
      return parseAppleLibrary(content)
    case '.txt':
      return single(parseTextList(content))
    default:
      throw new Error(`Формат ${ext || 'без расширения'} не поддерживается.`)
  }
}

export function toM3u(playlist: Pick<Playlist, 'tracks'>): string {
  const lines = ['#EXTM3U']
  for (const t of playlist.tracks) {
    const sec = t.durationMs ? Math.round(t.durationMs / 1000) : -1
    lines.push(`#EXTINF:${sec},${t.artist ? `${t.artist} - ` : ''}${t.title}`)
    lines.push(t.filePath ?? t.link ?? `${t.artist} - ${t.title}`)
  }
  return `${lines.join('\r\n')}\r\n`
}
