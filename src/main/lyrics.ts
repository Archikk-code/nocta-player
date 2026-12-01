import type { Lyrics, Track } from '../shared/types'
import { searchLyrics, splitGluedWords, type LrcRecord, type LyricQuery, type LyricsApi } from './lyricsSearch'
import { isSameTrack } from './match'
import { getJson, SourceError } from './net'
import { JsonFile } from './store'

const LRCLIB = 'https://lrclib.net/api'
const NETEASE = 'https://music.163.com/api'
const KUGOU_SEARCH = 'https://mobilecdn.kugou.com/api/v3/search/song'
const KUGOU_LRC = 'https://krcs.kugou.com'
const LYRICS_OVH = 'https://api.lyrics.ovh/v1'
const LABEL = 'Тексты'
const TIMEOUT_MS = 8000
/** LRCLIB часто отвечает 503 с просьбой повторить через секунду: без повторов пропадает половина запросов. */
const BUSY_RETRIES = 3
const NETEASE_RESULTS = 6
/** Сайт NetEase отвечает только запросам со своей страницы. */
const NETEASE_HEADERS = { referer: 'https://music.163.com/' }

interface NeteaseSong {
  id: number
  name: string
  artists?: { name?: string }[]
}

interface KugouSong {
  songname?: string
  singername?: string
  hash?: string
  duration?: number
}

const cache = new Map<string, Lyrics>()
/**
 * Найденные тексты хранятся и после перезапуска: LRCLIB часто перегружен, а песни, которые слушают постоянно,
 * так открываются сразу. Пустые ответы сюда не попадают.
 */
const saved = new JsonFile<Record<string, { at: number; lyrics: Lyrics }>>('lyrics-cache.json')
const SAVED_LIMIT = 300
let savedEntries: Record<string, { at: number; lyrics: Lyrics }> | null = null

function savedLyrics(): Record<string, { at: number; lyrics: Lyrics }> {
  savedEntries ??= saved.read() ?? {}
  return savedEntries
}

function remember(key: string, lyrics: Lyrics): void {
  cache.set(key, lyrics)
  const entries = savedLyrics()
  entries[key] = { at: Date.now(), lyrics }
  const keys = Object.keys(entries)
  if (keys.length > SAVED_LIMIT) {
    keys.sort((a, b) => entries[a].at - entries[b].at)
    for (const old of keys.slice(0, keys.length - SAVED_LIMIT)) delete entries[old]
  }
  saved.write(entries).catch(() => {})
}

const lrclibOptions = { timeoutMs: TIMEOUT_MS, busyRetries: BUSY_RETRIES }

/** Запасной источник: без ключей, API неофициальный. Нужен, когда LRCLIB перегружен, и для части русских треков. */
async function netease(query: LyricQuery): Promise<string | null> {
  const found = await getJson<{ result?: { songs?: NeteaseSong[] } }>(
    `${NETEASE}/search/get?s=${encodeURIComponent(`${query.artist} ${query.title}`)}&type=1&limit=${NETEASE_RESULTS}`,
    LABEL,
    { timeoutMs: TIMEOUT_MS, headers: NETEASE_HEADERS }
  )
  const song = found?.result?.songs?.find((s) =>
    isSameTrack(query, { title: s.name, artist: s.artists?.map((a) => a.name).join(' ') ?? '' }, { anyLength: true })
  )
  if (!song) return null
  const lyric = await getJson<{ lrc?: { lyric?: string } }>(`${NETEASE}/song/lyric?id=${song.id}&lv=1&kv=1&tv=-1`, LABEL, {
    timeoutMs: TIMEOUT_MS,
    headers: NETEASE_HEADERS
  })
  return lyric?.lrc?.lyric || null
}

/** Запасной источник синхронных LRC-текстов без ключа (Kugou Music): только строгое совпадение артиста и названия. */
async function kugou(query: LyricQuery): Promise<string | null> {
  const kw = splitGluedWords(`${query.artist} ${query.title}`).trim()
  if (!kw || !query.artist.trim()) return null
  const found = await getJson<{ data?: { info?: KugouSong[] } }>(
    `${KUGOU_SEARCH}?format=json&keyword=${encodeURIComponent(kw)}&page=1&pagesize=8`,
    LABEL,
    { timeoutMs: 6000 }
  )
  const list = found?.data?.info ?? []
  const song = list.find((s) => {
    const title = s.songname ?? ''
    const artist = s.singername ?? ''
    return Boolean(title && s.hash && isSameTrack(query, { title, artist }, { anyLength: true }))
  })
  if (!song?.hash) return null
  const durMs = Math.max(0, Math.round((song.duration ?? 0) * 1000))
  const cand = await getJson<{ candidates?: { id?: string; accesskey?: string }[] }>(
    `${KUGOU_LRC}/search?ver=1&man=yes&client=mobi&keyword=&duration=${durMs}&hash=${encodeURIComponent(song.hash)}`,
    LABEL,
    { timeoutMs: 6000 }
  )
  const best = cand?.candidates?.[0]
  if (!best?.id || !best?.accesskey) return null
  const dl = await getJson<{ content?: string }>(
    `${KUGOU_LRC}/download?ver=1&client=pc&id=${encodeURIComponent(best.id)}&accesskey=${encodeURIComponent(best.accesskey)}&fmt=lrc&charset=utf8`,
    LABEL,
    { timeoutMs: 6000 }
  )
  if (!dl?.content) return null
  return Buffer.from(dl.content, 'base64').toString('utf8')
}

/** Запасной источник обычных текстов без таймкодов (lyrics.ovh). */
async function lyricsOvh(query: LyricQuery): Promise<string | null> {
  const artist = splitGluedWords(query.artist).trim()
  const title = splitGluedWords(query.title).trim()
  if (!artist || !title) return null
  const res = await getJson<{ lyrics?: string }>(
    `${LYRICS_OVH}/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
    LABEL,
    { timeoutMs: 6000, allow404: true }
  )
  return res?.lyrics?.trim() || null
}

const api: LyricsApi = {
  search: async ({ artist, title }) => {
    const params = new URLSearchParams({ track_name: splitGluedWords(title), artist_name: splitGluedWords(artist) })
    return (await getJson<LrcRecord[]>(`${LRCLIB}/search?${params}`, LABEL, lrclibOptions)) ?? []
  },
  searchText: async (text) => {
    const params = new URLSearchParams({ q: splitGluedWords(text) })
    return (await getJson<LrcRecord[]>(`${LRCLIB}/search?${params}`, LABEL, lrclibOptions)) ?? []
  },
  searchTitle: async (title) => {
    const params = new URLSearchParams({ q: splitGluedWords(title) })
    return (await getJson<LrcRecord[]>(`${LRCLIB}/search?${params}`, LABEL, lrclibOptions)) ?? []
  },
  get: ({ artist, title }, durationSec) => {
    const params = new URLSearchParams({ artist_name: splitGluedWords(artist), track_name: splitGluedWords(title) })
    if (durationSec) params.set('duration', String(Math.round(durationSec)))
    return getJson<LrcRecord>(`${LRCLIB}/get?${params}`, LABEL, { ...lrclibOptions, allow404: true })
  },
  netease,
  kugou,
  lyricsOvh
}

export async function findLyrics(track: Track): Promise<Lyrics> {
  // v2: сбрасывает старый кэш, куда могли попасть случайные тексты из нечёткого поиска.
  const key = `v2|${track.artist}|${track.title}`.toLowerCase()
  const hit = cache.get(key) ?? (Object.hasOwn(savedLyrics(), key) ? savedLyrics()[key].lyrics : undefined)
  if (hit) return hit
  let lyrics: Lyrics
  try {
    lyrics = await searchLyrics(track, api)
  } catch (e) {
    throw new SourceError((e as Error).message)
  }
  // Пустой ответ не запоминается: сервис мог быть перегружен, и следующая попытка найдёт текст.
  if (lyrics.synced?.length || lyrics.plain || lyrics.instrumental) remember(key, lyrics)
  return lyrics
}
