import type { Track } from './types.ts'

/** Одно прослушивание: сколько трека дослушали, от 0 до 1. */
export interface PlayEvent {
  trackId: string
  title: string
  artist: string
  at: number
  fraction: number
}

export interface TasteInput {
  plays: PlayEvent[]
  liked: Track[]
  playlistTracks: Track[]
  now: number
}

export interface Seed {
  artist: string
  weight: number
  /** Трек исполнителя: по нему источники отдают похожие. */
  track?: Track
  /** Опорный трек: похожие ищутся именно на него, а вес считается по нему, а не по исполнителю. */
  key?: string
}

export interface Candidate {
  track: Track
  seedArtist: string
  /** Ключ опорного трека, если кандидат найден от трека. */
  seed?: string
  /** Позиция в выдаче источника: первые места надёжнее. */
  rank: number
  kind: 'related' | 'radio' | 'top' | 'chart'
}

export interface RankContext {
  seeds: Seed[]
  plays: PlayEvent[]
  liked: Track[]
  now: number
  salt: number
  size: number
  /** Показанное в прошлых подборках уступает свежему: так «Обновить» даёт новые треки, а не тот же список в другом порядке. */
  avoid?: Set<string>
}

const HALF_LIFE_DAYS = 30
const DAY_MS = 86_400_000
const LIKE_WEIGHT = 4
const PLAYLIST_WEIGHT = 0.6
const SKIP_FRACTION = 0.3
const FINISH_FRACTION = 0.8
const SKIP_WEIGHT = -1.5
const TOP_SEEDS = 6
const EXPLORE_SEEDS = 2
const EXPLORE_POOL = 10
const MAX_PER_ARTIST = 2
const RECENT_DAYS = 10
const FULL_AUDIO_BONUS = 1.25
/** Исполнитель, которого человек слушает, чуть выше: так устроены личные миксы, знакомое вперемешку с новым. */
const FAMILIAR_ARTIST_BONUS = 1.15
/** Перезаливы и переделки: ускоренные, замедленные, «для тиктока», с бустом баса. На SoundCloud их больше, чем оригиналов. */
const DERIVATIVE = /\b(cover|karaoke|tribute|nightcore|slowed|reverb|sped ?up|speed ?up|bass ?boost(?:ed)?|tik ?tok|tt ver|larp|8d|mashup|snippet)\b|кавер|ускорен|замедлен/i
const DERIVATIVE_WORDS = new RegExp(DERIVATIVE.source, 'gi')
const DERIVATIVE_PENALTY = 0.25
const JITTER = 0.35
const KIND_WEIGHT: Record<Candidate['kind'], number> = { related: 1.3, radio: 1, top: 0.7, chart: 1 }
/** Все сто мест чарта популярны: место в нём весит меньше, иначе микс застынет на верхушке. */
const CHART_RANK_SCALE = 0.25
/** Русское в приоритете, но вкус человека остаётся: каждое четвёртое место отдано остальному. */
const RUSSIAN_SHARE = 0.7
const CYRILLIC = /\p{Script=Cyrillic}/u
/** Меньше двух прослушиваний это ещё не привычка. */
const MIN_REPEATS = 2

export function artistKey(artist: string): string {
  return (artist.split(/,|&|;| feat\.? | ft\.? /i)[0] ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/** Строка исполнителей с сервисов: «A, B & C feat. D». Каждый получает свою ссылку на профиль. */
export function splitArtists(artist: string): string[] {
  return artist
    .split(/\s*(?:,|&|;|\bfeat\.?|\bft\.?)\s+/i)
    .map((name) => name.trim())
    .filter(Boolean)
}

/** Жирные и курсивные буквы из математических символов («𝗲𝗹𝗹𝗮») становятся обычными. */
const plain = (s: string) => s.normalize('NFKC')

/**
 * Сама песня без исполнителя и пометок: «ELLA – superfresh 2.0 (tt)» и «superfresh (speed up)» дают одно.
 * По нему из подборки убираются перезаливы одной и той же вещи.
 */
export function songCore(title: string): string {
  const t = plain(title).toLowerCase()
  const afterDash = t.split(/\s[-–—]\s/).pop() ?? t
  const core = afterDash
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\b(feat|ft)\.?\s.*$/, ' ')
    .replace(DERIVATIVE_WORDS, ' ')
    .replace(/\d+(?:\.\d+)+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
  // «суперфреш» и «superfresh» одна песня: сравнение идёт латиницей.
  return [...core].map((c) => TRANSLIT[c] ?? c).join('').slice(0, 40)
}

const TRANSLIT: Record<string, string> = Object.fromEntries(
  [...'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'].map((c, i) =>
    [c, ['a', 'b', 'v', 'g', 'd', 'e', 'e', 'zh', 'z', 'i', 'i', 'k', 'l', 'm', 'n', 'o', 'p', 'r', 's', 't', 'u', 'f', 'h', 'c', 'ch', 'sh', 'sh', '', 'y', '', 'e', 'yu', 'ya'][i]]
  )
)

/** Перезалив: с пометками переделки или с исполнителем в названии («ELLA – superfresh»). */
const isReupload = (title: string) => DERIVATIVE.test(plain(title)) || /\s[-–—]\s/.test(title)

/**
 * Песни подборки. Одной песней считается совпадение названия, если хотя бы один трек перезалив или исполнитель
 * тот же: «Мама» у двух разных исполнителей это две песни, а «superfresh (speed up)» от кого угодно это superfresh.
 */
/** Исполнитель для сравнения песен: «мс улыбочка (mc ulibochka)» и «мс улыбочка» один человек. */
const songArtist = (artist: string) => artistKey(artist.replace(/\(.*?\)/g, ' '))

class SongSet {
  private readonly cores = new Set<string>()
  private readonly loose = new Set<string>()
  private readonly own = new Set<string>()

  has(t: Track): boolean {
    const core = songCore(t.title)
    if (core.length < 3) return false
    if (isReupload(t.title)) return this.cores.has(core)
    return this.loose.has(core) || this.own.has(`${songArtist(t.artist)}|${core}`)
  }

  add(t: Track): void {
    const core = songCore(t.title)
    if (core.length < 3) return
    this.cores.add(core)
    if (isReupload(t.title)) this.loose.add(core)
    this.own.add(`${songArtist(t.artist)}|${core}`)
  }
}

function trackKey(t: { title: string; artist: string }): string {
  const title = plain(t.title).toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return `${artistKey(t.artist)}|${title}`
}

export const mixKey = trackKey

type Song = { id: string; title: string; artist: string }

/**
 * Дизлайки: что оставить в рекомендациях. Трек скрыт, если совпал id или исполнитель с названием: та же песня
 * из другого источника тоже не должна вернуться. Ремиксы и другие версии с иным названием остаются.
 */
export function dislikeFilter(disliked: Song[]): (track: Song) => boolean {
  if (!disliked.length) return () => true
  const ids = new Set(disliked.map((t) => t.id))
  const keys = new Set(disliked.map(trackKey))
  return (track) => !ids.has(track.id) && !keys.has(trackKey(track))
}

function hasCyrillic(s: string): boolean {
  return CYRILLIC.test(s)
}

/** Исполнитель пишет латиницей, но его песни кириллицей: так видно, что он русский, без списков имён. */
export function russianArtists(tracks: { title: string; artist: string }[]): Set<string> {
  const artists = new Set<string>()
  for (const t of tracks) {
    if (hasCyrillic(t.title) || hasCyrillic(t.artist)) artists.add(artistKey(t.artist))
  }
  return artists
}

export function isRussianTrack(t: { title: string; artist: string }, known: Set<string>): boolean {
  return hasCyrillic(t.title) || hasCyrillic(t.artist) || known.has(artistKey(t.artist))
}

/** Русские треки идут первыми и занимают долю мест. Если какой-то группы не хватает, места отдаются другой. */
export function prioritizeRussian<T extends { title: string; artist: string }>(tracks: T[], known: Set<string>, size: number): T[] {
  const russian = tracks.filter((t) => isRussianTrack(t, known))
  const other = tracks.filter((t) => !isRussianTrack(t, known))
  const out: T[] = []
  let r = 0
  let o = 0
  while (out.length < size && (r < russian.length || o < other.length)) {
    const wanted = Math.ceil((out.length + 1) * RUSSIAN_SHARE)
    const takeRussian = r < russian.length && (r < wanted || o >= other.length)
    out.push(takeRussian ? russian[r++] : other[o++])
  }
  return out
}

/** Треки, к которым человек возвращается: повторы с дослушиванием, самые частые выше, при равенстве свежие. */
export function topPlayed(plays: PlayEvent[], known: Track[], limit: number): Track[] {
  const byId = new Map(known.map((t) => [t.id, t]))
  const counts = new Map<string, { event: PlayEvent; count: number; last: number }>()
  for (const p of plays) {
    if (p.fraction < SKIP_FRACTION) continue
    const entry = counts.get(p.trackId) ?? { event: p, count: 0, last: 0 }
    entry.count++
    entry.last = Math.max(entry.last, p.at)
    counts.set(p.trackId, entry)
  }
  return [...counts.values()]
    .filter((e) => e.count >= MIN_REPEATS)
    .sort((a, b) => b.count - a.count || b.last - a.last)
    .slice(0, limit)
    .map(({ event: { trackId, title, artist } }) => {
      return byId.get(trackId) ?? { id: trackId, source: 'external', sourceId: `${artist}|${title}`.toLowerCase(), title, artist }
    })
}

function decay(at: number, now: number): number {
  return Math.pow(0.5, Math.max(0, now - at) / (HALF_LIFE_DAYS * DAY_MS))
}

/** Вес события: дослушанный трек поднимает исполнителя, пропущенный опускает. */
export function playWeight(fraction: number): number {
  if (fraction < SKIP_FRACTION) return SKIP_WEIGHT
  return fraction >= FINISH_FRACTION ? 1 : fraction
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Профиль вкуса: исполнители с весом. Свежие сигналы важнее старых. */
export function buildSeeds(input: TasteInput, salt = 0): Seed[] {
  const scores = new Map<string, { artist: string; weight: number; track?: Track }>()
  const add = (artist: string, weight: number, track?: Track) => {
    const key = artistKey(artist)
    if (!key) return
    const entry = scores.get(key) ?? { artist: artist.split(/,|&|;/)[0].trim(), weight: 0 }
    entry.weight += weight
    if (track && !entry.track) entry.track = track
    scores.set(key, entry)
  }

  for (const t of input.liked) add(t.artist, LIKE_WEIGHT, t)
  for (const t of input.playlistTracks) add(t.artist, PLAYLIST_WEIGHT, t)
  for (const p of input.plays) add(p.artist, playWeight(p.fraction) * decay(p.at, input.now))

  const ranked = [...scores.values()].filter((s) => s.weight > 0).sort((a, b) => b.weight - a.weight)
  const top = ranked.slice(0, TOP_SEEDS)
  // Пара случайных исполнителей из следующих мест не даёт подборке закиснуть на одних и тех же.
  const pool = ranked.slice(TOP_SEEDS, TOP_SEEDS + EXPLORE_POOL)
  const random = mulberry32(salt)
  for (let i = 0; i < EXPLORE_SEEDS && pool.length; i++) {
    top.push(pool.splice(Math.floor(random() * pool.length), 1)[0])
  }
  return top
}

/** Опорных треков: похожие ищутся на каждый, поэтому их немного, зато они разные. */
const TRACK_SEEDS = 8
const TRACK_EXPLORE = 3
const TRACK_EXPLORE_POOL = 15
/** От одного исполнителя не больше стольких опорных: иначе подборка из соседей одного и того же. */
const SEEDS_PER_ARTIST = 2
/** Свежий лайк весит полностью, старый вполовину меньше: лайки без даты, их порядок и есть время. */
const LIKE_FADE = 25

/**
 * Профиль вкуса по трекам, а не по исполнителям. Похожие на конкретную песню точнее похожих на исполнителя:
 * у исполнителя бывают совсем разные вещи, а случайный его трек давал случайных соседей.
 */
export function buildTrackSeeds(input: TasteInput & { history?: Track[] }, salt = 0): Seed[] {
  const known = new Map<string, Track>()
  for (const t of [...input.liked, ...input.playlistTracks, ...(input.history ?? [])]) {
    const key = trackKey(t)
    if (!known.has(key)) known.set(key, t)
  }
  const scores = new Map<string, { track: Track; weight: number }>()
  const add = (track: Track, weight: number) => {
    const key = trackKey(track)
    if (!artistKey(track.artist) || !track.title) return
    const entry = scores.get(key) ?? { track: known.get(key) ?? track, weight: 0 }
    entry.weight += weight
    scores.set(key, entry)
  }
  input.liked.forEach((t, i) => add(t, LIKE_WEIGHT * (0.5 + 0.5 * Math.exp(-i / LIKE_FADE))))
  for (const t of input.playlistTracks) add(t, PLAYLIST_WEIGHT)
  for (const p of input.plays) {
    const track = known.get(trackKey(p)) ?? { id: p.trackId, source: 'external' as const, sourceId: `${p.artist}|${p.title}`.toLowerCase(), title: p.title, artist: p.artist }
    add(track, playWeight(p.fraction) * decay(p.at, input.now))
  }
  // Исполнитель, которого постоянно пропускают, не даёт опорных треков, даже если один его трек любимый.
  const artistNet = new Map<string, number>()
  for (const p of input.plays) artistNet.set(artistKey(p.artist), (artistNet.get(artistKey(p.artist)) ?? 0) + playWeight(p.fraction))
  const ranked = [...scores.values()]
    .filter((s) => s.weight > 0 && (artistNet.get(artistKey(s.track.artist)) ?? 0) > -3)
    .sort((a, b) => b.weight - a.weight)

  const perArtist = new Map<string, number>()
  const diverse = ranked.filter((s) => {
    const a = artistKey(s.track.artist)
    const n = perArtist.get(a) ?? 0
    if (n >= SEEDS_PER_ARTIST) return false
    perArtist.set(a, n + 1)
    return true
  })
  const top = diverse.slice(0, TRACK_SEEDS)
  const pool = diverse.slice(TRACK_SEEDS, TRACK_SEEDS + TRACK_EXPLORE_POOL)
  const random = mulberry32(salt)
  for (let i = 0; i < TRACK_EXPLORE && pool.length; i++) top.push(pool.splice(Math.floor(random() * pool.length), 1)[0])
  return top.map((s) => ({ artist: s.track.artist, weight: s.weight, track: s.track, key: trackKey(s.track) }))
}

export function rankCandidates(candidates: Candidate[], ctx: RankContext): Track[] {
  const seedWeight = new Map(ctx.seeds.map((s) => [artistKey(s.artist), s.weight]))
  const trackWeight = new Map(ctx.seeds.flatMap((s) => (s.key ? [[s.key, s.weight] as const] : [])))
  const maxWeight = Math.max(1, ...seedWeight.values(), ...trackWeight.values())

  const netArtist = new Map<string, number>()
  const recent = new Set<string>()
  const skipped = new Set<string>()
  for (const p of ctx.plays) {
    const key = artistKey(p.artist)
    netArtist.set(key, (netArtist.get(key) ?? 0) + playWeight(p.fraction))
    const tKey = trackKey(p)
    if (ctx.now - p.at < RECENT_DAYS * DAY_MS) recent.add(tKey)
    if (p.fraction < SKIP_FRACTION) skipped.add(tKey)
  }
  const likedKeys = new Set(ctx.liked.map(trackKey))

  const merged = new Map<string, { track: Track; score: number }>()
  for (const c of candidates) {
    const key = trackKey(c.track)
    if (!c.track.title || recent.has(key) || skipped.has(key) || likedKeys.has(key)) continue
    const weight = ((c.seed ? trackWeight.get(c.seed) : undefined) ?? seedWeight.get(artistKey(c.seedArtist)) ?? 1) / maxWeight
    const gain = (0.4 + weight) * KIND_WEIGHT[c.kind] * (1 / (1 + c.rank * 0.06))
    const entry = merged.get(key)
    if (!entry) merged.set(key, { track: c.track, score: gain })
    else {
      // Трек, который советуют несколько любимых исполнителей, надёжнее одиночного.
      entry.score += gain
      if (entry.track.previewOnly && !c.track.previewOnly) entry.track = c.track
    }
  }

  const random = mulberry32(ctx.salt)
  const scored = [...merged.values()].map(({ track, score }) => {
    const artist = artistKey(track.artist)
    let value = score * (1 + (random() - 0.5) * JITTER)
    if (!track.previewOnly && track.source !== 'external') value *= FULL_AUDIO_BONUS
    if (seedWeight.has(artist)) value *= FAMILIAR_ARTIST_BONUS
    if (DERIVATIVE.test(plain(track.title))) value *= DERIVATIVE_PENALTY
    if ((netArtist.get(artist) ?? 0) < 0) value *= 0.2
    return { track, value }
  })
  scored.sort((a, b) => b.value - a.value)
  const avoid = ctx.avoid ?? new Set<string>()
  const ordered = [
    ...scored.filter(({ track }) => !avoid.has(trackKey(track))),
    ...scored.filter(({ track }) => avoid.has(trackKey(track)))
  ]

  const perArtist = new Map<string, number>()
  const songs = new SongSet()
  const picked: Track[] = []
  for (const { track } of ordered) {
    if (picked.length >= ctx.size) break
    const artist = artistKey(track.artist)
    const count = perArtist.get(artist) ?? 0
    if (count >= MAX_PER_ARTIST) continue
    // Одна песня в подборке один раз: перезаливы под другими именами пропускаются.
    if (songs.has(track)) continue
    songs.add(track)
    perArtist.set(artist, count + 1)
    picked.push(track)
  }
  return spreadArtists(picked)
}

export function chartCandidates(tracks: Track[]): Candidate[] {
  return tracks.map((track, i) => ({ track, seedArtist: '', rank: i * CHART_RANK_SCALE, kind: 'chart' }))
}

/**
 * Смешивает личное с популярным. chartShare: доля популярного. Пока вкус неизвестен, это весь микс, а при
 * известном вкусе совсем немного: иначе половина подборки была бы чартом, не связанным с тем, что человек слушает.
 * Чего не хватает в одной группе, добирается из другой.
 */
export function blendMix(personal: Track[], chart: Track[], size: number, chartShare = 0.5): Track[] {
  const picked = new Map<string, Track>()
  const perArtist = new Map<string, number>()
  const songs = new SongSet()
  const take = (track: Track | undefined): boolean => {
    if (!track || picked.has(trackKey(track)) || songs.has(track)) return false
    const artist = artistKey(track.artist)
    const count = perArtist.get(artist) ?? 0
    if (count >= MAX_PER_ARTIST) return false
    perArtist.set(artist, count + 1)
    picked.set(trackKey(track), track)
    songs.add(track)
    return true
  }
  let p = 0
  let c = 0
  let fromChart = 0
  while (picked.size < size && (p < personal.length || c < chart.length)) {
    const wantChart = fromChart < Math.ceil((picked.size + 1) * chartShare)
    const useChart = c < chart.length && (wantChart || p >= personal.length)
    if (useChart) {
      if (take(chart[c++])) fromChart++
    } else take(personal[p++])
  }
  return spreadArtists([...picked.values()])
}

/**
 * Похожие от нескольких треков сразу: от того, что играет, и от последних дослушанных. Трек, который советуют
 * несколько из них, идёт первым, остальные по месту в выдаче. Так лента держится настроения, а не уходит за одним треком.
 */
export function mergeSimilar(lists: Track[][]): Track[] {
  const merged = new Map<string, { track: Track; score: number; first: number }>()
  lists.forEach((list, li) =>
    list.forEach((track, rank) => {
      const key = trackKey(track)
      const gain = (li === 0 ? 1.4 : 1) / (1 + rank * 0.08)
      const entry = merged.get(key)
      if (entry) entry.score += gain
      else merged.set(key, { track, score: gain, first: rank * lists.length + li })
    })
  )
  return [...merged.values()].sort((a, b) => b.score - a.score || a.first - b.first).map((e) => e.track)
}

/** Раздвигает одинаковых исполнителей, чтобы они не шли подряд. */
export function spreadArtists(tracks: Track[]): Track[] {
  const out: Track[] = []
  const rest = [...tracks]
  while (rest.length) {
    const last = out.length ? artistKey(out[out.length - 1].artist) : ''
    const i = rest.findIndex((t) => artistKey(t.artist) !== last)
    out.push(rest.splice(Math.max(0, i), 1)[0])
  }
  return out
}
