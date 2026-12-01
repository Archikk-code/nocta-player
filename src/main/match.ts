import { baseTitle, normalizeForMatch } from '../shared/types.ts'

interface Comparable {
  title: string
  artist: string
  durationMs?: number
}

const VERSION_MARKERS = /\b(remix|cover|live|slowed|sped|speed up|nightcore|karaoke|instrumental|acoustic|8d|reverb|mashup|bootleg)\b/i
const DURATION_TOLERANCE_MS = 6000
const MAX_OPTIONS_PER_SOURCE = 3
const CREDITS = /\s*[([](?:prod|feat|ft|with)\b[^)\]]*[)\]]/gi

function tokens(s: string): string[] {
  return normalizeForMatch(s).split(' ').filter(Boolean)
}

/**
 * Имя исполнителя пишут и слитно, и через пробел: «FORTUNA 812» и «fortuna812». Слитное имя сравнивается
 * с подряд идущими словами целиком, поэтому кусок другого имени («Vandal» в «vandalism») не подходит.
 */
function hasArtist(name: string[], words: string[]): boolean {
  if (name.every((w) => words.includes(w))) return true
  const joined = name.join('')
  for (let i = 0; i < words.length; i++) {
    let acc = ''
    for (let j = i; j < words.length && acc.length < joined.length; j++) {
      acc += words[j]
      if (acc === joined) return true
    }
  }
  return false
}

/**
 * Строгая проверка, что кандидат — та же запись.
 * Загрузчики на Audius часто пишут «Исполнитель - Название» в поле названия,
 * поэтому слова ищем в заголовке и имени вместе. Лучше не найти трек,
 * чем молча сыграть другой.
 */
export function isSameTrack(wanted: Comparable, candidate: Comparable, opts: { anyLength?: boolean } = {}): boolean {
  const titleWords = tokens(wanted.title)
  if (!titleWords.length) return false
  const words = tokens(`${candidate.title} ${candidate.artist}`)
  const haystack = new Set(words)
  if (!titleWords.every((w) => haystack.has(w))) return false

  const firstArtist = wanted.artist.split(/,|&|;/)[0] ?? ''
  if (!hasArtist(tokens(firstArtist), words)) return false

  if (VERSION_MARKERS.test(candidate.title) && !VERSION_MARKERS.test(wanted.title)) return false

  if (!opts.anyLength && wanted.durationMs && candidate.durationMs) {
    if (Math.abs(wanted.durationMs - candidate.durationMs) > DURATION_TOLERANCE_MS) return false
  }
  return true
}

/** Варианты для ручного выбора: человек видит длительность и решает сам, поэтому она не отсекает версию. */
export function pickOptions<T extends Comparable>(wanted: Comparable, found: T[]): T[] {
  const gap = (t: T) =>
    wanted.durationMs && t.durationMs ? Math.abs(wanted.durationMs - t.durationMs) : Number.MAX_SAFE_INTEGER
  return found
    .filter((c) => isSameTrack(wanted, c, { anyLength: true }))
    .sort((a, b) => gap(a) - gap(b))
    .slice(0, MAX_OPTIONS_PER_SOURCE)
}

/** Запрос к источникам: без издания в названии и без соавторов, иначе поиск часто пустой. */
export function matchQuery(t: { title: string; artist: string }): string {
  const firstArtist = t.artist.split(/,|&|;/)[0] ?? ''
  return `${firstArtist} ${baseTitle(t.title).replace(CREDITS, '')}`.trim()
}

const BRACKETS = /\s*[([{][^)\]}]*[)\]}]/g
const TRAILING_CREDITS = /\s+(?:prod|feat|ft)\.?\s.*$/i
const DASH_PAIR = /^(.+?)\s+[-–—]\s+(.+)$/
/** «Fortuna 812-Trytofriend»: тире без пробелов. Хотя бы одна часть из нескольких слов, иначе это «Hi-Fi». */
const TIGHT_PAIR = /^([^-–—]{2,})[-–—]([^-–—]{2,})$/
const FILE_EXT = /\.(?:mp3|m4a|wav|flac|ogg|aac)$/i

/**
 * Варианты запроса текста, самый вероятный первым. На SoundCloud трек часто загружен чужим аккаунтом:
 * исполнитель там имя аккаунта, а настоящий записан в названии через тире, причём в любом порядке.
 * Загрузки с Mac приходят в NFD («й» из двух символов): такой запрос LRCLIB не находит, поэтому NFC.
 */
export function lyricQueries(t: { title: string; artist: string }): { artist: string; title: string }[] {
  const strip = (s: string) => s.replace(TRAILING_CREDITS, '').trim()
  const full = baseTitle(t.title.normalize('NFC').replace(FILE_EXT, ''))
    .replace(BRACKETS, '')
    .replace(/[_\s]+/g, ' ')
    .trim()
  const title = strip(full)
  const artist = (t.artist.normalize('NFC').split(/,|&|;/)[0] ?? '').replace(BRACKETS, '').trim()
  // Соавтор перед тире («Баста feat. Бумбокс - …») отрезается у каждой части отдельно, иначе пропадёт название.
  const pair = full.match(DASH_PAIR)
  const tight = pair ? null : full.match(TIGHT_PAIR)
  const swapped = (m: RegExpMatchArray) => [
    { artist: strip(m[1]), title: strip(m[2]) },
    { artist: strip(m[2]), title: strip(m[1]) }
  ]
  const variants = pair
    ? [...swapped(pair), { artist, title }]
    : tight && /\s/.test(tight[1] + tight[2])
      ? [{ artist, title }, ...swapped(tight)]
      : [{ artist, title }]
  const seen = new Set<string>()
  return variants.filter(({ artist: a, title: b }) => {
    const key = `${a}|${b}`.toLowerCase()
    if (!b || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function trackKey(t: { title: string; artist: string }): string {
  return `${normalizeForMatch(t.artist)}|${normalizeForMatch(t.title)}`
}
