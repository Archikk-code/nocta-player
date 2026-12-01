import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  hostIs,
  parseAppleLibrary,
  parseCsv,
  parseCsvRows,
  parseEmbed,
  parseJson,
  parseM3u,
  parsePlaylistFile,
  parsePls,
  parseSpotifyTrackIds,
  parseTextList,
  parseXspf,
  toM3u
} from '../src/main/importers/parsers.ts'

const embedPage = (pageProps: unknown) =>
  `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script></html>`

test('spotify: закрытый плейлист отвечает HTTP 200, а статус 404 лежит внутри страницы', () => {
  const page = parseEmbed(embedPage({ status: 404, title: 'Page not found', rtl: false }))
  assert.equal(page?.status, 404)
  assert.equal(page?.entity, undefined)
})

test('spotify: открытая страница отдаёт данные плейлиста', () => {
  const page = parseEmbed(embedPage({ state: { data: { entity: { name: 'Rock', trackList: [{ title: 'Dreams' }] } } } }))
  assert.equal(page?.status, undefined)
  assert.equal(page?.entity?.trackList?.length, 1)
})

test('spotify: страница без данных отличается от закрытого плейлиста', () => {
  assert.equal(parseEmbed('<html>другая разметка</html>'), null)
})

const ID_A = '0ofHAoxe9vBkTCp2UQIavz'
const ID_B = '11dFghVXANMlKmJXsNCbNl'

test('spotify: Ctrl+C по трекам даёт ссылки по одной на строку', () => {
  const text = `https://open.spotify.com/track/${ID_A}\r\nhttps://open.spotify.com/track/${ID_B}?si=abc123\r\n`
  assert.deepEqual(parseSpotifyTrackIds(text), [ID_A, ID_B])
})

test('spotify: поле ввода склеивает строки, ссылки всё равно разбираются', () => {
  const text = `https://open.spotify.com/track/${ID_A}https://open.spotify.com/track/${ID_B}`
  assert.deepEqual(parseSpotifyTrackIds(text), [ID_A, ID_B])
})

test('spotify: подходят адреса spotify:track и региональные ссылки', () => {
  const text = `spotify:track:${ID_A}\nhttps://open.spotify.com/intl-ru/track/${ID_B}`
  assert.deepEqual(parseSpotifyTrackIds(text), [ID_A, ID_B])
})

test('spotify: повторы убираются, порядок сохраняется', () => {
  const link = (id: string) => `https://open.spotify.com/track/${id}`
  assert.deepEqual(parseSpotifyTrackIds([link(ID_B), link(ID_A), link(ID_B)].join('\n')), [ID_B, ID_A])
})

test('spotify: обычный текст и ссылки на плейлист не считаются треками', () => {
  assert.deepEqual(parseSpotifyTrackIds('Кино - Группа крови'), [])
  assert.deepEqual(parseSpotifyTrackIds(`https://open.spotify.com/playlist/${ID_A}`), [])
})

test('m3u: EXTINF даёт исполнителя, название и длительность', () => {
  const base = path.resolve('C:/Music')
  const tracks = parseM3u('#EXTM3U\r\n#EXTINF:142,Lil Peep - Star Shopping\r\nsongs/star.mp3\r\n', base)
  assert.equal(tracks.length, 1)
  assert.equal(tracks[0].source, 'local')
  assert.equal(tracks[0].artist, 'Lil Peep')
  assert.equal(tracks[0].title, 'Star Shopping')
  assert.equal(tracks[0].durationMs, 142000)
  assert.equal(tracks[0].filePath, path.resolve(base, 'songs/star.mp3'))
})

test('m3u: URL становится внешним треком без пути к файлу', () => {
  const tracks = parseM3u('#EXTINF:-1,Band - Song\nhttps://example.com/a.mp3\n', 'C:/Music')
  assert.equal(tracks[0].source, 'external')
  assert.equal(tracks[0].filePath, undefined)
  assert.equal(tracks[0].durationMs, undefined)
})

test('pls: собирает записи по номерам в правильном порядке', () => {
  const pls = '[playlist]\nFile2=b.mp3\nTitle2=B - Two\nFile1=a.mp3\nTitle1=A - One\nLength1=60\nNumberOfEntries=2\n'
  const tracks = parsePls(pls, 'C:/Music')
  assert.deepEqual(tracks.map((t) => t.title), ['One', 'Two'])
  assert.equal(tracks[0].durationMs, 60000)
})

test('xspf: разбирает метаданные и XML-сущности', () => {
  const xml = `<?xml version="1.0"?><playlist><trackList>
    <track><title>Rock &amp; Roll</title><creator>Led Zeppelin</creator><album>IV</album><duration>220000</duration></track>
  </trackList></playlist>`
  const [t] = parseXspf(xml)
  assert.equal(t.title, 'Rock & Roll')
  assert.equal(t.artist, 'Led Zeppelin')
  assert.equal(t.album, 'IV')
  assert.equal(t.durationMs, 220000)
})

test('csv: кавычки, запятые внутри значений и CRLF', () => {
  const rows = parseCsvRows('a,b\r\n"x, y","he said ""hi"""\r\n')
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'he said "hi"']])
})

test('csv: формат Exportify, несколько исполнителей через точку с запятой', () => {
  const csv = '"Track URI","Track Name","Album Name","Artist Name(s)","Duration (ms)"\n' +
    '"spotify:track:1","nuts","Crybaby","Lil Peep;rainy bear","123000"\n'
  const [p] = parseCsv(csv, 'my mix.csv')
  assert.equal(p.name, 'my mix')
  assert.equal(p.tracks[0].artist, 'Lil Peep, rainy bear')
  assert.equal(p.tracks[0].durationMs, 123000)
})

test('csv: формат TuneMyMusic раскладывается по плейлистам', () => {
  const csv = 'Track name,Artist name,Album,Playlist name,Type,ISRC\n' +
    'One,A,X,Road,Playlist,US1\nTwo,B,Y,Gym,Playlist,US2\n'
  const result = parseCsv(csv, 'export.csv')
  assert.deepEqual(result.map((p) => p.name), ['Road', 'Gym'])
  assert.equal(result[0].tracks[0].isrc, 'US1')
})

test('csv: кириллические заголовки и разделитель ;', () => {
  const [p] = parseCsv('Название;Исполнитель\nГруппа крови;Кино\n', 'рок.csv')
  assert.equal(p.tracks[0].title, 'Группа крови')
  assert.equal(p.tracks[0].artist, 'Кино')
})

test('csv: без колонки названия даёт понятную ошибку', () => {
  assert.throws(() => parseCsv('foo,bar\n1,2\n', 'x.csv'), /колонки с названием/)
})

test('json: выгрузка Spotify Playlist1.json', () => {
  const json = JSON.stringify({
    playlists: [{
      name: 'Лето',
      items: [
        { track: { trackName: 'Song', artistName: 'Band', albumName: 'LP', trackUri: 'spotify:track:1' } },
        { track: null, episode: { episodeName: 'Подкаст' } }
      ]
    }]
  })
  const [p] = parseJson(json, 'Playlist1.json')
  assert.equal(p.name, 'Лето')
  assert.equal(p.tracks.length, 1)
  assert.equal(p.tracks[0].album, 'LP')
})

test('json: выгрузка Spotify YourLibrary.json', () => {
  const [p] = parseJson(JSON.stringify({ tracks: [{ artist: 'A', album: 'B', track: 'C', uri: 'x' }] }), 'YourLibrary.json')
  assert.equal(p.tracks[0].title, 'C')
})

test('json: неизвестный формат отклоняется', () => {
  assert.throws(() => parseJson('{"a":1}', 'x.json'), /не распознан/)
})

const LIBRARY_XML = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Major Version</key><integer>1</integer>
  <key>Tracks</key><dict>
    <key>100</key><dict><key>Track ID</key><integer>100</integer><key>Name</key><string>AC&#38;DC Song</string><key>Artist</key><string>AC/DC</string><key>Album</key><string>Back</string><key>Total Time</key><integer>210000</integer></dict>
    <key>101</key><dict><key>Track ID</key><integer>101</integer><key>Name</key><string>Other</string></dict>
  </dict>
  <key>Playlists</key><array>
    <dict><key>Name</key><string>Library</string><key>Master</key><true/><key>Playlist Items</key><array><dict><key>Track ID</key><integer>100</integer></dict></array></dict>
    <dict><key>Name</key><string>Music</string><key>Distinguished Kind</key><integer>4</integer><key>Playlist Items</key><array><dict><key>Track ID</key><integer>100</integer></dict></array></dict>
    <dict><key>Name</key><string>Мой плейлист</string><key>Playlist Items</key><array><dict><key>Track ID</key><integer>101</integer></dict><dict><key>Track ID</key><integer>100</integer></dict></array></dict>
  </array>
</dict></plist>`

test('xml: медиатека Apple Music, служебные плейлисты пропускаются', () => {
  const result = parseAppleLibrary(LIBRARY_XML)
  assert.deepEqual(result.map((p) => p.name), ['Мой плейлист'])
  assert.deepEqual(result[0].tracks.map((t) => t.title), ['Other', 'AC&DC Song'])
  assert.equal(result[0].tracks[1].durationMs, 210000)
})

test('xml: чужой файл не принимается за медиатеку', () => {
  assert.throws(() => parseAppleLibrary('<plist><dict><key>A</key><string>b</string></dict></plist>'), /не медиатека/)
})

test('txt: нумерация, разные тире и строка без исполнителя', () => {
  const tracks = parseTextList('1. Кино - Группа крови\n2) Metallica — One\nПросто название\n\n# комментарий\n')
  assert.deepEqual(tracks.map((t) => [t.artist, t.title]), [
    ['Кино', 'Группа крови'],
    ['Metallica', 'One'],
    ['', 'Просто название']
  ])
})

test('одинаковые треки дают одинаковый id, чтобы не дублироваться', () => {
  const [a] = parseTextList('Кино - Группа крови')
  const [b] = parseTextList('КИНО - ГРУППА КРОВИ')
  assert.equal(a.id, b.id)
})

test('неизвестное расширение отклоняется', () => {
  assert.throws(() => parsePlaylistFile('song.exe', ''), /не поддерживается/)
})

test('toM3u: экспорт читается обратно', () => {
  const m3u = toM3u({ tracks: parseTextList('Кино - Группа крови') })
  const [t] = parseM3u(m3u)
  assert.equal(t.title, 'Группа крови')
  assert.equal(t.artist, 'Кино')
})

test('домен ссылки: сам сайт и поддомены, но не похожее имя', () => {
  assert.ok(hostIs('soundcloud.com', 'soundcloud.com'))
  assert.ok(hostIs('m.SoundCloud.com', 'soundcloud.com'))
  assert.ok(!hostIs('notsoundcloud.com', 'soundcloud.com'))
  assert.ok(!hostIs('soundcloud.com.evil.example', 'soundcloud.com'))
})
