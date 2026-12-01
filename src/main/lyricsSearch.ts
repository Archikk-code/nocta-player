import { LYRICS_BUSY, normalizeForMatch, type LyricLine, type Lyrics } from '../shared/types.ts'
import { isSameTrack, lyricQueries } from './match.ts'

export interface LrcRecord {
  trackName?: string
  artistName?: string
  plainLyrics?: string | null
  syncedLyrics?: string | null
  instrumental?: boolean
  duration?: number
}

export interface LyricQuery {
  artist: string
  title: string
}

/** Сеть вынесена наружу: так порядок поиска и обработка сбоев проверяются тестами без Electron. */
export interface LyricsApi {
  search(query: LyricQuery): Promise<LrcRecord[]>
  get(query: LyricQuery, durationSec?: number): Promise<LrcRecord | null>
  /** Свободный поиск LRCLIB по всем полям: находит песню, когда название или исполнитель записаны иначе. */
  searchText(text: string): Promise<LrcRecord[]>
  /** Текст в формате LRC или null. */
  netease(query: LyricQuery): Promise<string | null>
  /** Поиск в LRCLIB только по названию (для перезаливов SoundCloud с чужим именем аккаунта). */
  searchTitle?(title: string): Promise<LrcRecord[]>
  /** Запасной источник синхронных текстов Kugou. */
  kugou?(query: LyricQuery, titleOnly?: boolean): Promise<string | null>
  /** Запасной источник обычных текстов lyrics.ovh. */
  lyricsOvh?(query: LyricQuery): Promise<string | null>
}

/** Больше этого версии расходятся, и синхронный текст ехал бы мимо голоса. */
const DURATION_TOLERANCE_SEC = 8
const TITLE_ONLY_DURATION_SEC = 14
const CHINESE_CREDITS = /^\[[^\]]*\]\s*(作词|作詞|作曲|编曲|編曲|制作人|混音|母带|监制|出品|和声|吉他|贝斯|鼓)\s*[:：]/

/** Разделяет склеенные имя и цифры («fortuna812» → «fortuna 812»), чтобы поиск находил обоих. */
export function splitGluedWords(s: string): string {
  return s.replace(/(\p{L})(\d)/gu, '$1 $2').replace(/(\d)(\p{L})/gu, '$1 $2')
}

function normTitle(s: string): string {
  return normalizeForMatch(splitGluedWords(s))
}

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    if (!stamps.length) continue
    const text = raw.replace(/\[[^\]]*\]/g, '').trim()
    for (const s of stamps) lines.push({ timeSec: Number(s[1]) * 60 + Number(s[2]), text })
  }
  return lines.sort((a, b) => a.timeSec - b.timeSec)
}

/** NetEase ставит в начало китайские титры с таймкодами: как строки песни они не нужны. */
export function cleanNetease(lrc: string): string {
  return lrc
    .split(/\r?\n/)
    .filter((line) => !CHINESE_CREDITS.test(line))
    .join('\n')
}

function fromRecord(r: LrcRecord): Lyrics {
  return {
    synced: r.syncedLyrics ? parseLrc(r.syncedLyrics) : undefined,
    plain: r.plainLyrics ?? undefined,
    instrumental: r.instrumental || undefined,
    source: 'LRCLIB'
  }
}

/** Лучше честное «не найдено», чем текст другой песни: поиск LRCLIB нечёткий. */
function pick(list: LrcRecord[], query: LyricQuery, durationSec?: number): Lyrics | null {
  const same = list.filter((r) =>
    isSameTrack(query, { title: r.trackName ?? '', artist: r.artistName ?? '' }, { anyLength: true })
  )
  const close = same.filter((r) => !durationSec || !r.duration || Math.abs(r.duration - durationSec) < DURATION_TOLERANCE_SEC)
  const best = close.find((r) => r.syncedLyrics) ?? close[0]
  if (best) return fromRecord(best)
  const other = same.find((r) => r.plainLyrics)
  return other ? { plain: other.plainLyrics!, source: 'LRCLIB' } : null
}

/** Пара «Исполнитель - Название» в обоих порядках даёт один и тот же набор слов: свободный поиск идёт по нему один раз. */
function textQueries(queries: LyricQuery[]): { text: string; queries: LyricQuery[] }[] {
  const groups = new Map<string, { text: string; queries: LyricQuery[] }>()
  for (const query of queries) {
    const text = `${query.artist} ${query.title}`
    const key = text.toLowerCase().split(/\s+/).sort().join(' ')
    const group = groups.get(key) ?? { text, queries: [] }
    group.queries.push(query)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/**
 * Подбор для перезаливов SoundCloud (где в поле исполнителя указан чужой аккаунт, а настоящий артист вписан
 * в название без тире, например «closer to her fortuna812»).
 * СТРОГОЕ ПРАВИЛО: никогда не берём чужой трек только по совпадению названия — артист кандидата ОБЯЗАТЕЛЬНО
 * должен быть упомянут в названии трека, а оставшиеся слова названия должны точно совпадать с названием кандидата.
 */
function pickEmbeddedArtist(list: LrcRecord[], rawTitle: string, durationSec?: number): Lyrics | null {
  const fullNorm = normTitle(rawTitle)
  if (!fullNorm) return null
  const fullCompact = fullNorm.replace(/\s+/g, '')

  const matched = list.filter((r) => {
    const rt = normTitle(r.trackName ?? '')
    const ra = normTitle(r.artistName ?? '')
    if (!rt || !ra) return false
    const rtC = rt.replace(/\s+/g, '')
    const raC = ra.replace(/\s+/g, '')
    // Имя артиста не короче 3 знаков, должно реально содержаться в названии, а остаток должен совпадать с названием песни.
    if (raC.length < 3 || !fullCompact.includes(raC)) return false
    const remainder = fullCompact.replace(raC, '')
    return remainder === rtC
  })
  if (!matched.length) return null

  const close = matched.filter((r) => !durationSec || !r.duration || Math.abs(r.duration - durationSec) <= TITLE_ONLY_DURATION_SEC)
  const best = close.find((r) => r.syncedLyrics) ?? close[0]
  if (best) return fromRecord(best)
  const plain = matched.find((r) => r.plainLyrics)
  return plain ? { plain: plain.plainLyrics!, source: 'LRCLIB' } : null
}

/**
 * Порядок выбран по замерам. Поиск LRCLIB смотрит только в свою базу и отвечает быстро. Точный запрос на незнакомой
 * песне уходит на сторонние сервисы и часто падает с 503, поэтому он последний и его сбой ничего не обрывает.
 */
export async function searchLyrics(track: { title: string; artist: string; durationMs?: number }, api: LyricsApi): Promise<Lyrics> {
  const queries = lyricQueries(track)
  const durationSec = track.durationMs ? track.durationMs / 1000 : undefined
  let answered = false
  const attempt = async <T>(call: () => Promise<T>): Promise<{ value?: T; failed: boolean }> => {
    try {
      const value = await call()
      answered = true
      return { value, failed: false }
    } catch {
      return { failed: true }
    }
  }

  let lrclibUp = true
  for (const query of queries) {
    const { value, failed } = await attempt(() => api.search(query))
    // Сервер уже просил подождать и не ответил после повторов: следующие варианты только добавили бы ему работы.
    if (failed) {
      lrclibUp = false
      break
    }
    const found = pick(value ?? [], query, durationSec)
    if (found) return found
  }

  // Поиск по полям строгий: «СТВОЛ + boogshi» у Юпи не находит запись «СТВОЛ» исполнителей «Юпи, boogshi».
  if (lrclibUp) {
    for (const group of textQueries(queries)) {
      const { value, failed } = await attempt(() => api.searchText(group.text))
      if (failed) {
        lrclibUp = false
        break
      }
      for (const query of group.queries) {
        const found = pick(value ?? [], query, durationSec)
        if (found) return found
      }
    }
  }

  for (const query of queries) {
    const { value } = await attempt(() => api.netease(query))
    if (value) return { synced: parseLrc(cleanNetease(value)), source: 'NetEase' }
  }

  if (api.kugou) {
    for (const query of queries) {
      const { value } = await attempt(() => api.kugou!(query, false))
      if (value) return { synced: parseLrc(cleanNetease(value)), source: 'Kugou' }
    }
  }

  if (lrclibUp) {
    const { value } = await attempt(() => api.get(queries[0], durationSec))
    if (value && (value.syncedLyrics || value.plainLyrics || value.instrumental)) return fromRecord(value)
  }

  // Если артист вписан прямо в название без тире («closer to her fortuna812» от чужого аккаунта SoundCloud):
  // проверяем кандидатов СТРОГО — артист должен быть упомянут в названии, чужих песен по одному названию не берём.
  const cleanTitle = splitGluedWords(queries[0]?.title ?? track.title).trim()
  if (lrclibUp && api.searchTitle && cleanTitle && /\s/.test(cleanTitle)) {
    const { value } = await attempt(() => api.searchTitle!(cleanTitle))
    const found = pickEmbeddedArtist(value ?? [], cleanTitle, durationSec)
    if (found) return found
  }

  if (api.lyricsOvh) {
    for (const query of queries) {
      if (!query.artist) continue
      const { value } = await attempt(() => api.lyricsOvh!(query))
      if (value && value.trim()) return { plain: value.trim(), source: 'lyrics.ovh' }
    }
  }

  // LRCLIB так и не ответил: «текста нет» было бы неправдой, скорее всего он там есть.
  if (!answered || !lrclibUp) throw new Error(LYRICS_BUSY)
  return {}
}
