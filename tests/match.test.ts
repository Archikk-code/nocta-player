import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isSameTrack, matchQuery, pickOptions, trackKey, lyricQueries } from '../src/main/match.ts'

const wanted = { title: 'Star Shopping', artist: 'Lil Peep', durationMs: 142000 }

test('запрос: приписки о соавторах и продюсере не мешают поиску', () => {
  assert.equal(matchQuery({ title: 'star shopping (prod. kryptik)', artist: 'Lil Peep' }), 'Lil Peep star shopping')
  assert.equal(matchQuery({ title: 'Сансара (feat. Скриптонит, АНТ)', artist: 'Баста' }), 'Баста Сансара')
  assert.equal(matchQuery({ title: 'One [ft. Band]', artist: 'A' }), 'A One')
})

test('запрос: издание ремикса в скобках остаётся, иначе найдётся оригинал', () => {
  assert.equal(matchQuery({ title: 'One (Live Remix)', artist: 'A' }), 'A One (Live Remix)')
})

test('выбор источника: чужие песни и ремиксы не предлагаются', () => {
  const found = [
    { title: 'Star Shopping', artist: 'Lil Peep', durationMs: 142000 },
    { title: 'Star Shopping (Remix)', artist: 'Lil Peep', durationMs: 150000 },
    { title: 'Beamer Boy', artist: 'Lil Peep', durationMs: 142000 }
  ]
  assert.deepEqual(pickOptions(wanted, found).map((t) => t.title), ['Star Shopping'])
})

test('выбор источника: другая длительность допустима, ближайшая версия идёт первой', () => {
  const found = [
    { title: 'Star Shopping', artist: 'Lil Peep', durationMs: 200000 },
    { title: 'Star Shopping', artist: 'Lil Peep', durationMs: 143000 }
  ]
  assert.deepEqual(pickOptions(wanted, found).map((t) => t.durationMs), [143000, 200000])
})

test('выбор источника: версия без длительности идёт последней', () => {
  const found = [
    { title: 'Star Shopping', artist: 'Lil Peep' },
    { title: 'Star Shopping', artist: 'Lil Peep', durationMs: 200000 }
  ]
  assert.deepEqual(pickOptions(wanted, found).map((t) => t.durationMs), [200000, undefined])
})

test('выбор источника: от одного источника не больше трёх вариантов', () => {
  const found = Array.from({ length: 8 }, () => ({ title: 'Star Shopping', artist: 'Lil Peep' }))
  assert.equal(pickOptions(wanted, found).length, 3)
})

test('точное совпадение', () => {
  assert.ok(isSameTrack(wanted, { title: 'Star Shopping', artist: 'Lil Peep', durationMs: 143000 }))
})

test('загрузчик указал исполнителя в названии', () => {
  assert.ok(isSameTrack(wanted, { title: 'Lil Peep - Star Shopping', artist: 'gothboiclique_fan' }))
})

test('совпадение без учёта регистра и скобок', () => {
  assert.ok(isSameTrack({ title: 'Song (feat. Someone)', artist: 'Band' }, { title: 'SONG', artist: 'band' }))
})

test('другой исполнитель не подходит', () => {
  assert.equal(isSameTrack(wanted, { title: 'Star Shopping', artist: 'Someone Else' }), false)
})

test('другая длительность не подходит', () => {
  assert.equal(isSameTrack(wanted, { title: 'Star Shopping', artist: 'Lil Peep', durationMs: 200000 }), false)
})

test('ремиксы и каверы не подменяют оригинал', () => {
  for (const title of ['Star Shopping (Slowed)', 'Star Shopping Remix', 'Star Shopping - Cover', 'Star Shopping Nightcore']) {
    assert.equal(isSameTrack(wanted, { title, artist: 'Lil Peep' }), false, title)
  }
})

test('ремикс подходит, если искали именно ремикс', () => {
  assert.ok(isSameTrack({ title: 'Song Remix', artist: 'Band' }, { title: 'Song Remix', artist: 'Band' }))
})

test('слово with в названии не обрезается', () => {
  assert.equal(isSameTrack({ title: 'Dance with Me', artist: 'Band' }, { title: 'Dance', artist: 'Band' }), false)
})

test('кириллица сравнивается как обычные слова', () => {
  assert.ok(isSameTrack({ title: 'Группа крови', artist: 'Кино' }, { title: 'КИНО - Группа Крови', artist: 'архив' }))
})

test('из нескольких исполнителей обязателен первый', () => {
  assert.ok(isSameTrack({ title: 'nuts', artist: 'Lil Peep, rainy bear' }, { title: 'nuts', artist: 'Lil Peep' }))
})

test('имя исполнителя слитно и через пробел: один и тот же исполнитель', () => {
  assert.ok(isSameTrack({ title: 'tectonic', artist: 'fortuna812' }, { title: 'tectonic', artist: 'FORTUNA 812' }))
  assert.ok(isSameTrack({ title: 'sexy supra', artist: 'FORTUNA 812' }, { title: 'sexy supra', artist: 'fortuna812' }))
})

test('слитное имя совпадает только целыми словами, а не куском другого имени', () => {
  assert.equal(isSameTrack({ title: 'Dirt', artist: 'Vandal' }, { title: 'Dirt', artist: 'vandalism' }), false)
  assert.equal(isSameTrack({ title: 'tectonic', artist: 'fortuna812' }, { title: 'tectonic', artist: 'FORTUNA 8120' }), false)
})

test('пустое название не совпадает ни с чем', () => {
  assert.equal(isSameTrack({ title: '', artist: 'A' }, { title: 'x', artist: 'A' }), false)
})

test('издание в названии Spotify не мешает найти трек', () => {
  const cases = [
    ['Dreams - 2004 Remaster', 'Dreams (2004 Remaster)'],
    ['Stairway to Heaven - Remaster', 'Stairway to Heaven'],
    ['Another One Bites The Dust - Remastered 2011', 'Another One Bites The Dust'],
    ['Paranoid - 2012 - Remaster', 'Paranoid (2012 - Remaster)'],
    ['Behind Blue Eyes - Original Album Version', 'Behind Blue Eyes'],
    ['Song - Radio Edit', 'Song'],
    ['Song - Mono', 'Song']
  ]
  for (const [wanted, found] of cases) {
    assert.ok(isSameTrack({ title: wanted, artist: 'Band' }, { title: found, artist: 'Band' }), wanted)
  }
})

test('осмысленное окончание после тире остаётся частью названия', () => {
  assert.equal(isSameTrack({ title: 'Part 1 - The Beginning', artist: 'Band' }, { title: 'Part 1', artist: 'Band' }), false)
})

test('живая версия не подменяет студийную и после чистки названия', () => {
  const candidate = { title: 'Stairway to Heaven (Live 1972; Remaster)', artist: 'Led Zeppelin' }
  assert.equal(isSameTrack({ title: 'Stairway to Heaven - Remaster', artist: 'Led Zeppelin' }, candidate), false)
})

test('для превью длина не важна, а для полного трека важна', () => {
  const wanted = { title: 'Song', artist: 'Band', durationMs: 200000 }
  const other = { title: 'Song', artist: 'Band', durationMs: 260000 }
  assert.equal(isSameTrack(wanted, other), false)
  assert.ok(isSameTrack(wanted, other, { anyLength: true }))
})

test('запрос к источникам чистится от издания и соавторов', () => {
  assert.equal(matchQuery({ title: 'Dreams - 2004 Remaster', artist: 'Fleetwood Mac' }), 'Fleetwood Mac Dreams')
  assert.equal(matchQuery({ title: 'Get Lucky', artist: 'Daft Punk, Pharrell Williams' }), 'Daft Punk Get Lucky')
})

test('trackKey не зависит от регистра и пунктуации', () => {
  assert.equal(trackKey({ title: 'Song!', artist: 'Band' }), trackKey({ title: 'song', artist: 'BAND' }))
})

test('запрос текста: обычный трек идёт как есть, без издания и авторов бита', () => {
  assert.deepEqual(lyricQueries({ title: 'Dreams - 2004 Remaster', artist: 'Fleetwood Mac' })[0], { artist: 'Fleetwood Mac', title: 'Dreams' })
  assert.deepEqual(lyricQueries({ title: 'СТВОЛ + boogshi (prod. by Jupi)', artist: 'Юпи (@jupi_sleep)' })[0], { artist: 'Юпи', title: 'СТВОЛ + boogshi' })
  assert.deepEqual(lyricQueries({ title: 'Патрон', artist: 'Miyagi & Andy Panda' })[0], { artist: 'Miyagi', title: 'Патрон' })
})

test('запрос текста: загрузчик SoundCloud написал исполнителя в названии', () => {
  assert.deepEqual(lyricQueries({ title: 'НЕКОГЛАЙ - CUMBECK', artist: 'LOVE' })[0], { artist: 'НЕКОГЛАЙ', title: 'CUMBECK' })
  assert.deepEqual(lyricQueries({ title: 'Strange – Зависай', artist: 'Strage' })[0], { artist: 'Strange', title: 'Зависай' })
})

test('запрос текста: порядок в названии бывает обратным', () => {
  const queries = lyricQueries({ title: 'Кошмар — FORTUNA 812 (фортуна⋆812)', artist: 'just_sad_maan' })
  assert.ok(queries.some((q) => q.artist === 'FORTUNA 812' && q.title === 'Кошмар'))
})

test('запрос текста: «й» из двух символов (загрузка с Mac) приводится к обычной', () => {
  const decomposed = 'Письмо домой'.normalize('NFD')
  assert.notEqual(decomposed, 'Письмо домой')
  assert.deepEqual(lyricQueries({ title: decomposed, artist: 'Гуф' })[0], { artist: 'Гуф', title: 'Письмо домой' })
  assert.ok(isSameTrack({ title: decomposed, artist: 'Гуф' }, { title: 'Письмо домой', artist: 'ГУФ' }))
})

test('сравнение: «ё» и «е» считаются одной буквой', () => {
  assert.ok(isSameTrack({ title: 'Ангел шепчет моё имя', artist: 'Юпи' }, { title: 'Ангел шепчет мое имя', artist: 'Юпи' }))
})

test('запрос текста: соавтор перед тире не съедает название', () => {
  assert.deepEqual(lyricQueries({ title: 'Баста feat. Бумбокс - Здесь солнца не видно', artist: 'kirillblagov' })[0], {
    artist: 'Баста',
    title: 'Здесь солнца не видно'
  })
})

test('запрос текста: тире без пробелов между исполнителем и названием', () => {
  const queries = lyricQueries({ title: 'Fortuna 812-Trytofriend', artist: 'lovex_zr1' })
  assert.ok(queries.some((q) => q.artist === 'Fortuna 812' && q.title === 'Trytofriend'))
  // Дефис внутри имени не делит его: «Jay-Z» остаётся целым.
  assert.equal(lyricQueries({ title: 'Song', artist: 'Jay-Z' }).length, 1)
  assert.equal(lyricQueries({ title: 'Hi-Fi', artist: 'Band' }).length, 1)
})

test('запрос текста: без расширения файла и подчёркиваний', () => {
  assert.deepEqual(lyricQueries({ title: 'Lida and Tenderlybae - Грустный рэп (dizer.net).mp3', artist: 'GROZA' })[0], {
    artist: 'Lida and Tenderlybae',
    title: 'Грустный рэп'
  })
  assert.equal(lyricQueries({ title: '☆я_так_хочу_тратить_все_свои_деньги_☆', artist: 'СКОРОСТЬ' })[0].title, '☆я так хочу тратить все свои деньги ☆')
})

test('запрос текста: варианты не повторяются и исходный остаётся', () => {
  const queries = lyricQueries({ title: 'Кино - Группа крови', artist: 'Кино' })
  assert.deepEqual(queries[0], { artist: 'Кино', title: 'Группа крови' })
  assert.equal(new Set(queries.map((q) => `${q.artist}|${q.title}`)).size, queries.length)
  assert.ok(lyricQueries({ title: 'Просто песня', artist: 'Группа' }).length === 1)
})
