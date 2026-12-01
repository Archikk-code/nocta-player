import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanNetease, parseLrc, searchLyrics, type LrcRecord, type LyricsApi } from '../src/main/lyricsSearch.ts'
import { retryDelayMs } from '../src/main/outage.ts'

const track = { title: 'Группа крови', artist: 'Кино', durationMs: 285000 }
const LRC = '[00:01.00]Тёплое место\n[00:05.00]Но улицы ждут'

const record = (extra: Partial<LrcRecord> = {}): LrcRecord => ({
  trackName: 'Группа крови',
  artistName: 'Кино',
  duration: 285,
  syncedLyrics: LRC,
  plainLyrics: 'Тёплое место',
  ...extra
})

function api(over: Partial<LyricsApi> = {}): LyricsApi & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    search: async (q) => (calls.push(`search:${q.artist}|${q.title}`), []),
    searchText: async (q) => (calls.push(`text:${q}`), []),
    get: async (q) => (calls.push(`get:${q.artist}|${q.title}`), null),
    netease: async (q) => (calls.push(`netease:${q.artist}|${q.title}`), null),
    ...over
  }
}

const busy = async (): Promise<never> => {
  throw new Error('503')
}

test('текст находится обычным поиском', async () => {
  const found = await searchLyrics(track, api({ search: async () => [record()] }))
  assert.equal(found.synced?.length, 2)
  assert.equal(found.source, 'LRCLIB')
})

test('главный баг: сбой точного запроса не обрывает поиск', async () => {
  const found = await searchLyrics(track, api({ get: busy, search: async () => [record()] }))
  assert.equal(found.source, 'LRCLIB')
})

test('LRCLIB перегружен: текст приходит из запасного источника, а не ошибкой', async () => {
  const found = await searchLyrics(track, api({ search: busy, get: busy, netease: async () => LRC }))
  assert.equal(found.source, 'NetEase')
  assert.equal(found.synced?.length, 2)
})

test('LRCLIB перегружен: остальные варианты названия его уже не нагружают', async () => {
  const fake = api({ search: async (q) => (fake.calls.push(`search:${q.artist}`), busy()), netease: async () => LRC })
  await searchLyrics({ title: 'Кино - Группа крови', artist: 'Аккаунт' }, fake)
  assert.equal(fake.calls.filter((c) => c.startsWith('search')).length, 1)
})

test('ошибка показывается, только если не ответил никто', async () => {
  await assert.rejects(searchLyrics(track, api({ search: busy, get: busy, netease: busy })), /перегружен/)
})

test('LRCLIB так и не ответил, а запасной не нашёл: это «перегружен, повторите», а не «текста нет»', async () => {
  await assert.rejects(searchLyrics(track, api({ search: busy, get: busy })), /перегружен/)
})

test('поиск по полям пуст: свободный поиск находит ту же песню', async () => {
  const fake = api({ searchText: async () => [record({ trackName: 'Группа крови', artistName: 'Кино, Цой' })] })
  const found = await searchLyrics(track, fake)
  assert.equal(found.source, 'LRCLIB')
  assert.equal(found.synced?.length, 2)
})

test('свободный поиск не подсовывает чужую песню', async () => {
  const fake = api({ searchText: async () => [record({ trackName: 'Звезда по имени Солнце' })] })
  assert.deepEqual(await searchLyrics(track, fake), {})
})

test('свободный поиск не повторяет одинаковый набор слов для обратного порядка', async () => {
  const fake = api()
  await searchLyrics({ title: 'Кино - Группа крови', artist: 'Аккаунт' }, fake)
  const texts = fake.calls.filter((c) => c.startsWith('text:'))
  assert.equal(texts.length, 2, texts.join(' ; '))
})

test('ответили все и текста нет: это «не найдено», а не ошибка', async () => {
  assert.deepEqual(await searchLyrics(track, api()), {})
})

test('чужая песня из нечёткого поиска не показывается', async () => {
  const other = record({ trackName: 'Звезда по имени Солнце' })
  assert.deepEqual(await searchLyrics(track, api({ search: async () => [other] })), {})
})

test('исполнитель из названия: запрос уходит с настоящим именем, а не с именем аккаунта', async () => {
  const fake = api({
    search: async (q) => (q.artist === 'Кино' ? [record()] : [])
  })
  const found = await searchLyrics({ title: 'Кино - Группа крови', artist: 'Аккаунт 2007' }, fake)
  assert.equal(found.source, 'LRCLIB')
})

test('другая длина: простой текст подходит, а синхронный разъехался бы', async () => {
  const found = await searchLyrics(track, api({ search: async () => [record({ duration: 200 })] }))
  assert.equal(found.synced, undefined)
  assert.equal(found.plain, 'Тёплое место')
})

test('синхронный текст предпочитается простому', async () => {
  const plain = record({ syncedLyrics: null })
  const found = await searchLyrics(track, api({ search: async () => [plain, record()] }))
  assert.equal(found.synced?.length, 2)
})

test('NetEase: китайские титры в начале убираются, строки песни остаются', () => {
  const text = '[00:00.00] 作词 : Цой\n[00:00.50] 作曲 : Цой\n[00:01.00]Тёплое место'
  assert.deepEqual(parseLrc(cleanNetease(text)).map((l) => l.text), ['Тёплое место'])
})

test('пауза перед повтором: сервер важнее, но не дольше разумного', () => {
  assert.equal(retryDelayMs('1', 0), 1000)
  assert.equal(retryDelayMs(null, 0), 1200)
  assert.equal(retryDelayMs('600', 0), 3000)
  assert.equal(retryDelayMs('abc', 1), 2400)
})

test('перезалив SoundCloud: находит «closer to her fortuna812», но ОТКЛОНЯЕТ чужого артиста с тем же названием', async () => {
  const fake = api({
    searchTitle: async () => [
      record({ trackName: 'closer to her', artistName: 'FORTUNA 812', duration: 145, syncedLyrics: LRC })
    ]
  })
  const found = await searchLyrics({ title: 'closer to her fortuna812', artist: 'reupload_archive', durationMs: 146000 }, fake)
  assert.equal(found.source, 'LRCLIB')
  assert.equal(found.synced?.length, 2)

  // Если артист НЕ упомянут в названии и не совпадает с автором трека — чужой текст НЕ подсовывается!
  const wrongArtist = api({
    searchTitle: async () => [
      record({ trackName: 'closer to her', artistName: 'Other Singer', duration: 145, syncedLyrics: LRC })
    ]
  })
  assert.deepEqual(await searchLyrics({ title: 'closer to her', artist: 'reupload_archive', durationMs: 146000 }, wrongArtist), {})
})

test('запасные источники Kugou и lyrics.ovh отдают текст, когда LRCLIB и NetEase пусты', async () => {
  const fromKugou = await searchLyrics(track, api({ kugou: async () => LRC }))
  assert.equal(fromKugou.source, 'Kugou')
  assert.equal(fromKugou.synced?.length, 2)

  const fromOvh = await searchLyrics(track, api({ lyricsOvh: async () => 'Обычный текст песни' }))
  assert.equal(fromOvh.source, 'lyrics.ovh')
  assert.equal(fromOvh.plain, 'Обычный текст песни')
})
