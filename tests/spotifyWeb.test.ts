import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  apiErrorText,
  apiTrackToTrack,
  authorizeUrl,
  callbackPage,
  CLIENT_ID_PATTERN,
  loginErrorText,
  parseCallback,
  pkcePair,
  REDIRECT_URI
} from '../src/main/spotifyWeb.ts'

test('PKCE: challenge это SHA-256 от verifier в base64url, пары разные', () => {
  const a = pkcePair()
  const b = pkcePair()
  assert.notEqual(a.verifier, b.verifier)
  assert.ok(a.verifier.length >= 43 && a.verifier.length <= 128)
  assert.match(a.verifier, /^[A-Za-z0-9_-]+$/)
  assert.equal(a.challenge, createHash('sha256').update(a.verifier).digest('base64url'))
})

test('адрес входа: без секрета, с PKCE, state и адресом возврата', () => {
  const url = new URL(authorizeUrl('0123456789abcdef0123456789abcdef', 'CH', 'ST'))
  assert.equal(url.origin + url.pathname, 'https://accounts.spotify.com/authorize')
  const p = url.searchParams
  assert.equal(p.get('client_id'), '0123456789abcdef0123456789abcdef')
  assert.equal(p.get('response_type'), 'code')
  assert.equal(p.get('redirect_uri'), REDIRECT_URI)
  assert.equal(p.get('code_challenge_method'), 'S256')
  assert.equal(p.get('code_challenge'), 'CH')
  assert.equal(p.get('state'), 'ST')
  assert.equal(p.get('client_secret'), null)
  assert.equal(REDIRECT_URI, 'http://127.0.0.1:43821/callback')
})

test('Client ID: 32 шестнадцатеричных знака', () => {
  assert.ok(CLIENT_ID_PATTERN.test('0123456789abcdef0123456789abcdef'))
  assert.ok(!CLIENT_ID_PATTERN.test('0123456789abcdef0123456789abcde'))
  assert.ok(!CLIENT_ID_PATTERN.test('0123456789abcdef0123456789abcdez'))
  assert.ok(!CLIENT_ID_PATTERN.test(' 0123456789abcdef0123456789abcdef'))
})

test('возврат из браузера: код, отказ, чужой state и посторонние запросы', () => {
  assert.deepEqual(parseCallback('/callback?code=abc&state=S1', 'S1'), { code: 'abc' })
  assert.deepEqual(parseCallback('/callback?error=access_denied&state=S1', 'S1'), { error: 'access_denied' })
  assert.deepEqual(parseCallback('/callback?code=abc&state=OTHER', 'S1'), { error: 'state_mismatch' })
  assert.deepEqual(parseCallback('/callback?code=abc', 'S1'), { error: 'state_mismatch' })
  assert.deepEqual(parseCallback('/callback?state=S1', 'S1'), { error: 'no_code' })
  assert.equal(parseCallback('/favicon.ico', 'S1'), null)
})

test('страница возврата: текст из адреса не становится разметкой', () => {
  const page = callbackPage(false, loginErrorText('<img src=x onerror=alert(1)>&"\''))
  assert.ok(!page.includes('<img'))
  assert.match(page, /&lt;img src=x onerror=alert\(1\)&gt;&amp;&quot;&#39;/)
  assert.match(callbackPage(true, 'Готово'), /Spotify подключён/)
  assert.match(callbackPage(false, 'Нет'), /Spotify не подключён/)
})

test('тексты ошибок понятные и подсказывают, что делать', () => {
  assert.match(loginErrorText('access_denied'), /отменён/)
  assert.match(loginErrorText('invalid_client'), /Client ID/)
  assert.match(loginErrorText('port_busy'), /43821/)
  assert.match(apiErrorText(403), /Premium/)
  assert.match(apiErrorText(403), /User Management/)
  assert.match(apiErrorText(429, 120), /2 мин/)
  assert.match(apiErrorText(500), /500/)
})

test('трек из поиска совпадает с импортированным по ссылке и несёт ISRC', () => {
  const track = apiTrackToTrack({
    id: '4uLU6hMCjMI75M1A2tKUQC',
    name: 'Never Gonna Give You Up',
    duration_ms: 213573,
    artists: [{ name: 'Rick Astley' }],
    album: {
      name: 'Whenever You Need Somebody',
      images: [
        { url: 'https://i.scdn.co/big', width: 640 },
        { url: 'https://i.scdn.co/small', width: 64 },
        { url: 'https://i.scdn.co/mid', width: 300 }
      ]
    },
    external_ids: { isrc: 'GBARL9300135' }
  })
  assert.ok(track)
  assert.equal(track.source, 'spotify')
  assert.equal(track.id, 'external:rick astley|never gonna give you up')
  assert.equal(track.artist, 'Rick Astley')
  assert.equal(track.album, 'Whenever You Need Somebody')
  assert.equal(track.durationMs, 213573)
  assert.equal(track.cover, 'https://i.scdn.co/big')
  assert.equal(track.isrc, 'GBARL9300135')
  assert.equal(track.link, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC')
  assert.equal(track.previewOnly, undefined)
})

test('несколько исполнителей через запятую, битые записи отбрасываются', () => {
  const t = apiTrackToTrack({ id: 'abc123', name: 'Song', artists: [{ name: 'A' }, { name: 'B' }, {}] })
  assert.equal(t?.artist, 'A, B')
  assert.equal(apiTrackToTrack({ id: 'abc', name: '' }), null)
  assert.equal(apiTrackToTrack({ name: 'No id' }), null)
  // id попадает в ссылку: посторонние знаки не пропускаются.
  assert.equal(apiTrackToTrack({ id: '../evil', name: 'X' }), null)
})
