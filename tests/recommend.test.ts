import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  artistKey,
  blendMix,
  dislikeFilter,
  buildSeeds,
  buildTrackSeeds,
  chartCandidates,
  mergeSimilar,
  songCore,
  isRussianTrack,
  mixKey,
  playWeight,
  prioritizeRussian,
  rankCandidates,
  russianArtists,
  topPlayed,
  type Candidate,
  type PlayEvent
} from '../src/shared/recommend.ts'
import type { Track } from '../src/shared/types.ts'

const NOW = 1_800_000_000_000
const DAY = 86_400_000

function track(artist: string, title: string, extra: Partial<Track> = {}): Track {
  return { id: `x:${artist}:${title}`, source: 'soundcloud', sourceId: title, title, artist, ...extra }
}

function play(artist: string, title: string, fraction: number, daysAgo = 1): PlayEvent {
  return { trackId: `x:${artist}:${title}`, artist, title, fraction, at: NOW - daysAgo * DAY }
}

function cand(artist: string, title: string, seedArtist: string, rank = 0, kind: Candidate['kind'] = 'related', extra: Partial<Track> = {}): Candidate {
  return { track: track(artist, title, extra), seedArtist, rank, kind }
}

const empty = { plays: [], liked: [], playlistTracks: [], now: NOW }

const list = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => track(`${prefix} ${i}`, `Песня ${i}`))

test('микс: половина мест у чарта, половина у вкуса, источники чередуются', () => {
  const mix = blendMix(list('Вкус', 20), list('Чарт', 20), 10)
  assert.equal(mix.length, 10)
  assert.equal(mix.filter((t) => t.artist.startsWith('Чарт')).length, 5)
  assert.ok(mix[0].artist.startsWith('Чарт'))
  assert.ok(mix[1].artist.startsWith('Вкус'))
})

test('микс: без вкуса состоит из чарта, без чарта из вкуса', () => {
  assert.equal(blendMix([], list('Чарт', 5), 30).length, 5)
  assert.equal(blendMix(list('Вкус', 5), [], 30).length, 5)
})

test('микс: короткий чарт добирается треками по вкусу до нужного размера', () => {
  const mix = blendMix(list('Вкус', 20), list('Чарт', 2), 10)
  assert.equal(mix.length, 10)
  assert.equal(mix.filter((t) => t.artist.startsWith('Чарт')).length, 2)
})

test('микс: один и тот же трек из чарта и по вкусу не повторяется', () => {
  const same = track('Zivert', 'GAZ')
  const mix = blendMix([same, track('Другой', 'Трек')], [{ ...same, id: 'apple:1' }], 10)
  assert.equal(mix.filter((t) => t.artist === 'Zivert').length, 1)
})

test('микс: один исполнитель не занимает больше двух мест на оба источника', () => {
  const titles = ['а', 'б', 'в', 'г']
  const mix = blendMix(titles.map((t) => track('Баста', `Вкус ${t}`)), titles.map((t) => track('Баста', `Чарт ${t}`)), 10)
  assert.equal(mix.length, 2)
})

test('чарт: подборка меняется при обновлении, а верх чарта встречается чаще низа', () => {
  const chart = chartCandidates(list('Чарт', 100))
  const ctx = { seeds: [], plays: [], liked: [], now: NOW, size: 30 }
  let top = 0
  let bottom = 0
  const seen = new Set<string>()
  for (let salt = 1; salt <= 40; salt++) {
    const picked = rankCandidates(chart, { ...ctx, salt })
    seen.add(picked.map((t) => t.id).sort().join())
    top += picked.filter((t) => Number(t.title.split(' ')[1]) < 10).length
    bottom += picked.filter((t) => Number(t.title.split(' ')[1]) >= 90).length
  }
  assert.ok(seen.size > 30, `вариантов только ${seen.size}`)
  assert.ok(top > bottom, `верх ${top}, низ ${bottom}`)
})

test('чарт: пропущенный и недавно игравший трек не возвращаются в микс', () => {
  const chart = chartCandidates([track('А', 'Пропущен'), track('Б', 'Недавний'), track('В', 'Новый')])
  const plays = [play('А', 'Пропущен', 0.05), play('Б', 'Недавний', 1)]
  const picked = rankCandidates(chart, { seeds: [], plays, liked: [], now: NOW, salt: 1, size: 10 })
  assert.deepEqual(picked.map((t) => t.title), ['Новый'])
})

test('нет данных: нет исполнителей, подборка идёт из холодного старта', () => {
  assert.deepEqual(buildSeeds(empty), [])
})

test('дослушанный трек даёт плюс, пропущенный минус', () => {
  assert.ok(playWeight(1) > 0)
  assert.ok(playWeight(0.5) > 0)
  assert.ok(playWeight(0.1) < 0)
})

test('лайк весит больше одного прослушивания', () => {
  const seeds = buildSeeds({ ...empty, liked: [track('Лайкнутый', 'a')], plays: [play('Слушанный', 'b', 1)] })
  assert.equal(seeds[0].artist, 'Лайкнутый')
})

test('постоянно пропускаемый исполнитель не попадает в профиль', () => {
  const plays = [play('Скучный', 'a', 0.05), play('Скучный', 'b', 0.1), play('Хороший', 'c', 1)]
  const seeds = buildSeeds({ ...empty, plays })
  assert.deepEqual(seeds.map((s) => s.artist), ['Хороший'])
})

test('свежие прослушивания важнее старых', () => {
  const plays = [play('Старый', 'a', 1, 400), play('Новый', 'b', 1, 1)]
  assert.equal(buildSeeds({ ...empty, plays })[0].artist, 'Новый')
})

test('соавторы считаются за первого исполнителя', () => {
  assert.equal(artistKey('Lil Peep, rainy bear'), artistKey('LIL PEEP'))
  assert.equal(artistKey('Daft Punk feat. Pharrell'), artistKey('daft punk'))
})

test('в профиль попадают исполнители за пределами топа', () => {
  const liked = Array.from({ length: 12 }, (_, i) => track(`Исполнитель ${i}`, 'x'))
  const seeds = buildSeeds({ ...empty, liked }, 7)
  assert.equal(seeds.length, 8)
})

const ctx = (extra = {}) => ({
  seeds: [{ artist: 'Семя', weight: 5 }],
  plays: [] as PlayEvent[],
  liked: [] as Track[],
  now: NOW,
  salt: 1,
  size: 10,
  ...extra
})

test('недавно прослушанное, пропущенное и любимое не советуем', () => {
  const candidates = [
    cand('А', 'Слушал', 'Семя'),
    cand('Б', 'Пропустил', 'Семя'),
    cand('В', 'Лайкнул', 'Семя'),
    cand('Г', 'Новое', 'Семя')
  ]
  const result = rankCandidates(candidates, ctx({
    plays: [play('А', 'Слушал', 1, 2), play('Б', 'Пропустил', 0.1, 60)],
    liked: [track('В', 'Лайкнул')]
  }))
  assert.deepEqual(result.map((t) => t.title), ['Новое'])
})

test('не больше двух треков одного исполнителя', () => {
  const candidates = Array.from({ length: 6 }, (_, i) => cand('Один', `Трек ${i}`, 'Семя'))
  candidates.push(cand('Другой', 'Трек', 'Семя'))
  const result = rankCandidates(candidates, ctx())
  assert.equal(result.filter((t) => t.artist === 'Один').length, 2)
  assert.equal(result.length, 3)
})

test('одинаковые исполнители не идут подряд, если есть из чего выбирать', () => {
  const candidates = [cand('А', '1', 'Семя'), cand('А', '2', 'Семя'), cand('Б', '1', 'Семя'), cand('Б', '2', 'Семя')]
  const result = rankCandidates(candidates, ctx())
  for (let i = 1; i < result.length; i++) assert.notEqual(result[i].artist, result[i - 1].artist)
})

test('трек, совпавший у двух любимых исполнителей, выше одиночного', () => {
  const candidates = [
    cand('Общий', 'Хит', 'Семя', 5),
    cand('Общий', 'Хит', 'Второе', 5),
    cand('Одиночка', 'Трек', 'Семя', 5)
  ]
  const result = rankCandidates(candidates, ctx({ seeds: [{ artist: 'Семя', weight: 5 }, { artist: 'Второе', weight: 5 }] }))
  assert.equal(result[0].artist, 'Общий')
})

test('дубликат из другого источника заменяет превью на полную версию', () => {
  const candidates = [
    cand('А', 'Трек', 'Семя', 0, 'radio', { previewOnly: true, source: 'deezer' }),
    cand('А', 'Трек (Remastered)', 'Семя', 0, 'related', { source: 'soundcloud' })
  ]
  const [first] = rankCandidates(candidates, ctx())
  assert.equal(first.previewOnly, undefined)
})

test('исполнитель с отрицательным балансом уходит вниз', () => {
  const plays = [play('Плохой', 'x', 0.05), play('Плохой', 'y', 0.05)]
  const candidates = [cand('Плохой', 'Новый', 'Семя', 0), cand('Хороший', 'Новый', 'Семя', 3)]
  const result = rankCandidates(candidates, ctx({ plays }))
  assert.equal(result[0].artist, 'Хороший')
})

test('кавер уступает обычному треку', () => {
  const candidates = [cand('А', 'Хит (Cover)', 'Семя', 0), cand('Б', 'Хит кавер', 'Семя', 0), cand('В', 'Оригинал', 'Семя', 6)]
  assert.equal(rankCandidates(candidates, ctx())[0].artist, 'В')
})

test('одна соль даёт один порядок, другая меняет подборку', () => {
  const candidates = Array.from({ length: 30 }, (_, i) => cand(`Исполнитель ${i}`, 'Трек', 'Семя', i % 5))
  const a = rankCandidates(candidates, ctx({ salt: 1 })).map((t) => t.artist)
  const b = rankCandidates(candidates, ctx({ salt: 1 })).map((t) => t.artist)
  const c = rankCandidates(candidates, ctx({ salt: 2 })).map((t) => t.artist)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
})

const known = (...artists: string[]) => new Set(artists.map(artistKey))

test('русский трек: кириллица в названии или исполнителе', () => {
  assert.equal(isRussianTrack(track('Кино', 'Группа крови'), known()), true)
  assert.equal(isRussianTrack(track('SLAVA MARLOW', 'Снова я напиваюсь'), known()), true)
  assert.equal(isRussianTrack(track('Sematary', 'Pain'), known()), false)
})

test('русский трек: латиницей, но исполнитель известен как русский', () => {
  assert.equal(isRussianTrack(track('MACAN', 'ASPHALT 8'), known('MACAN')), true)
  assert.equal(isRussianTrack(track('MACAN, Second', 'ASPHALT 8'), known('MACAN')), true)
})

test('известные русские исполнители берутся из их треков с кириллицей', () => {
  const artists = russianArtists([track('MACAN', 'Кино'), track('Metallica', 'One'), track('Баста', 'Sansara')])
  assert.ok(artists.has(artistKey('MACAN')))
  assert.ok(artists.has(artistKey('Баста')))
  assert.equal(artists.has(artistKey('Metallica')), false)
})

test('русское в приоритете: первые места русские, доля около 70%, западное остаётся', () => {
  const pool = [...list('West', 30).map((t, i) => track(`West ${i}`, `Song ${i}`)), ...list('Рус', 30)]
  const out = prioritizeRussian(pool, known(), 10)
  const russian = out.filter((t) => t.artist.startsWith('Рус')).length
  assert.equal(out.length, 10)
  assert.equal(russian, 7)
  assert.ok(out[0].artist.startsWith('Рус'))
  assert.ok(out[1].artist.startsWith('Рус'))
})

test('русское в приоритете: нехватка русских добирается остальным, и наоборот', () => {
  const west = list('West', 10).map((t, i) => track(`West ${i}`, `Song ${i}`))
  assert.equal(prioritizeRussian([...west, ...list('Рус', 2)], known(), 10).length, 10)
  assert.equal(prioritizeRussian(list('Рус', 10), known(), 10).length, 10)
  assert.equal(prioritizeRussian(west, known(), 5).length, 5)
})

test('ротация: треки прошлой подборки уступают свежим, пока свежих хватает', () => {
  const candidates = Array.from({ length: 12 }, (_, i) => cand(`Артист ${i}`, `Песня ${i}`, 'Любимый', i))
  const context = { seeds: [{ artist: 'Любимый', weight: 5 }], plays: [], liked: [], now: NOW, salt: 1, size: 6 }
  const first = rankCandidates(candidates, context)
  const second = rankCandidates(candidates, { ...context, avoid: new Set(first.map(mixKey)) })
  assert.equal(second.length, 6)
  assert.equal(second.filter((t) => first.some((f) => f.id === t.id)).length, 0)
})

test('ротация: если свежих мало, подборка не пустеет', () => {
  const candidates = Array.from({ length: 4 }, (_, i) => cand(`Артист ${i}`, `Песня ${i}`, 'Любимый', i))
  const context = { seeds: [{ artist: 'Любимый', weight: 5 }], plays: [], liked: [], now: NOW, salt: 1, size: 4 }
  const first = rankCandidates(candidates, context)
  assert.equal(rankCandidates(candidates, { ...context, avoid: new Set(first.map(mixKey)) }).length, 4)
})

test('часто слушаю: считаются только дослушанные повторы, самый частый первый', () => {
  const a = track('Кино', 'Группа крови')
  const b = track('Metallica', 'One')
  const skipped = track('Skip', 'Me')
  const plays = [
    play('Кино', 'Группа крови', 1),
    play('Кино', 'Группа крови', 0.9),
    play('Кино', 'Группа крови', 0.5),
    play('Metallica', 'One', 1),
    play('Metallica', 'One', 0.8),
    play('Skip', 'Me', 0.05),
    play('Skip', 'Me', 0.05),
    play('Once', 'Only', 1)
  ]
  const top = topPlayed(plays, [a, b, skipped], 10)
  assert.deepEqual(top.map((t) => t.id), [a.id, b.id])
})

test('часто слушаю: трек, которого уже нет в библиотеке, остаётся по названию', () => {
  const plays = [play('Кино', 'Звезда', 1), play('Кино', 'Звезда', 1)]
  const [top] = topPlayed(plays, [], 10)
  assert.equal(top.title, 'Звезда')
  assert.equal(top.artist, 'Кино')
  assert.equal(top.source, 'external')
})

test('опорные треки: любимые и дослушанные треки, не больше двух от одного исполнителя', () => {
  const liked = [track('A', '1'), track('A', '2'), track('A', '3'), track('B', '1')]
  const plays = [play('C', 'хит', 1), play('C', 'хит', 1), play('C', 'хит', 0.9), play('D', 'скучно', 0.05)]
  const seeds = buildTrackSeeds({ ...empty, liked, plays })
  const keys = seeds.map((s) => `${s.artist}/${s.track?.title}`)
  assert.equal(keys.filter((k) => k.startsWith('A/')).length, 2, 'от исполнителя A только два опорных')
  assert.ok(keys.includes('C/хит'), 'повторно дослушанный трек опорный')
  assert.ok(!keys.some((k) => k.startsWith('D/')), 'пропущенный не опорный')
  assert.ok(seeds.every((s) => s.key && s.track))
  // Свежий лайк весит больше старого.
  assert.ok(seeds.find((s) => s.track?.title === '1' && s.artist === 'A')!.weight > seeds.find((s) => s.track?.title === '2')!.weight)
})

test('опорные треки: вес кандидата считается по своему опорному треку', () => {
  const seeds = [
    { artist: 'A', weight: 10, key: 'a|сильный' },
    { artist: 'A', weight: 1, key: 'a|слабый' }
  ]
  const candidates: Candidate[] = [
    { ...cand('X', 'от сильного', 'A', 0), seed: 'a|сильный' },
    { ...cand('Y', 'от слабого', 'A', 0), seed: 'a|слабый' }
  ]
  const ranked = rankCandidates(candidates, { seeds, plays: [], liked: [], now: NOW, salt: 1, size: 10 })
  assert.equal(ranked[0].title, 'от сильного')
})

test('микс при известном вкусе: чарта немного, остальное личное', () => {
  const mix = blendMix(list('Личное', 40), list('Чарт', 40), 20, 0.15)
  const chart = mix.filter((t) => t.artist.startsWith('Чарт')).length
  assert.ok(chart >= 2 && chart <= 4, `чарта ${chart} из 20`)
  // Без личного весь микс из чарта.
  assert.equal(blendMix([], list('Чарт', 40), 20, 0.15).length, 20)
})

test('похожие от нескольких треков: общий сосед выше, порядок первой выдачи сохраняется', () => {
  const now = [track('N', '1'), track('N', '2'), track('Общий', 'x')]
  const recent = [track('R', '1'), track('Общий', 'x')]
  const merged = mergeSimilar([now, recent])
  assert.equal(merged[0].artist, 'Общий')
  assert.equal(merged.length, 4)
  assert.ok(merged.indexOf(now[0]) < merged.indexOf(recent[0]))
})

test('перезаливы одной песни: распознаются и в подборку попадают один раз', () => {
  assert.equal(songCore('ELLA – superfresh (tt)'), songCore('superfresh (speed up)'))
  assert.equal(songCore('𝗲𝗹𝗹𝗮 & 𝗵𝗼𝗹𝗼𝗱 - 𝘀𝘂𝗽𝗲𝗿𝗳𝗿𝗲𝘀𝗵 ( 𝗿𝗲𝗺𝗶𝘅 )'), 'superfresh')
  assert.equal(songCore('суперФРЕШ'), 'superfresh')
  assert.equal(songCore('ELLA - SUPERFRESH Feat. ХОЛОД'), 'superfresh')
  assert.equal(songCore('ELLA – superfresh 2.0 (tt)'), 'superfresh')
  assert.notEqual(songCore('Песня 1'), songCore('Песня 2'))
  const candidates = [
    cand('ELLA', 'SUPERFRESH', 'A', 0),
    cand('kozel', 'ella - superfresh (bass boosted + speed up)', 'A', 0),
    cand('tlkwdm', 'ELLA – superfresh (tt)', 'A', 1),
    cand('Третий', 'Мама', 'A', 3),
    cand('Четвёртый', 'Мама', 'A', 3),
    cand('Другой', 'Другая песня', 'A', 2)
  ]
  const ranked = rankCandidates(candidates, { seeds: [{ artist: 'A', weight: 1 }], plays: [], liked: [], now: NOW, salt: 1, size: 10 })
  assert.deepEqual(ranked.map((t) => t.artist).sort(), ['ELLA', 'Другой', 'Третий', 'Четвёртый'], 'одноимённые песни разных исполнителей остаются')
})

test('дизлайк: скрыт тот же трек и та же песня из другого источника, ремикс и чужое остаются', () => {
  const keep = dislikeFilter([{ id: 'soundcloud:1', title: 'Группа крови', artist: 'Кино' }])
  assert.equal(keep({ id: 'soundcloud:1', title: 'что угодно', artist: 'кто угодно' }), false)
  assert.equal(keep({ id: 'apple:77', title: 'Группа Крови', artist: 'КИНО' }), false)
  assert.equal(keep({ id: 'apple:78', title: 'Группа крови (Remastered 2019)', artist: 'Кино' }), false)
  assert.equal(keep({ id: 'soundcloud:2', title: 'Группа крови remix', artist: 'Кино' }), true)
  assert.equal(keep({ id: 'soundcloud:3', title: 'Кукушка', artist: 'Кино' }), true)
  assert.equal(dislikeFilter([])({ id: 'x', title: 'y', artist: 'z' }), true)
})
