import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ANDROID_MEDIA_BASE, isMediaUrl, mediaPath, mediaSrc, mediaUrl, newMediaToken, setMediaToken } from '../src/shared/media.ts'

const TOKEN = '0123456789abcdef0123456789abcdef'

test('главный процесс всегда строит nocta://, чтобы адрес в медиатеке не зависел от устройства', () => {
  assert.equal(mediaUrl('cover', '/a.jpg'), 'nocta://cover/a.jpg')
  assert.equal(mediaUrl('remote', '/stream?u=x'), 'nocta://remote/stream?u=x')
})

test('на компьютере адрес не меняется, а старый адрес телефона возвращается к nocta://', () => {
  setMediaToken(null)
  assert.equal(mediaSrc('nocta://cover/a.jpg'), 'nocta://cover/a.jpg')
  assert.equal(mediaSrc('https://cdn.example/a.jpg'), 'https://cdn.example/a.jpg')
  assert.equal(mediaSrc('data:image/png;base64,AA'), 'data:image/png;base64,AA')
  assert.equal(mediaSrc(`${ANDROID_MEDIA_BASE}art/content/a/b.jpg?h=x`), 'nocta://art/content/a/b.jpg?h=x')
})

test('на телефоне адрес получает токен: и nocta://, и сохранённый раньше без токена', () => {
  setMediaToken(TOKEN)
  const base = `${ANDROID_MEDIA_BASE}${TOKEN}/`
  assert.equal(mediaSrc('nocta://cover/a.jpg'), `${base}cover/a.jpg`)
  assert.equal(mediaSrc(`${ANDROID_MEDIA_BASE}cover/a.jpg`), `${base}cover/a.jpg`)
  assert.equal(mediaSrc(`${base}cover/a.jpg`), `${base}cover/a.jpg`, 'повторный перевод ничего не портит')
  assert.equal(mediaSrc('https://cdn.example/a.jpg'), 'https://cdn.example/a.jpg')
  assert.ok(isMediaUrl(mediaSrc('nocta://remote/stream?u=x')))
  setMediaToken(null)
})

test('сервер на телефоне пускает только с токеном', () => {
  assert.equal(mediaPath(`/${TOKEN}/remote/stream?u=https%3A%2F%2Fa`, TOKEN), '/remote/stream?u=https%3A%2F%2Fa')
  assert.equal(mediaPath(`/${TOKEN}/cover/a.jpg`, TOKEN), '/cover/a.jpg')
  assert.equal(mediaPath('/remote/stream?u=x', TOKEN), null, 'без токена')
  assert.equal(mediaPath('/ffffffffffffffffffffffffffffffff/cover/a.jpg', TOKEN), null, 'чужой токен')
  assert.equal(mediaPath(`/${TOKEN}`, TOKEN), null)
  assert.equal(mediaPath(`/${TOKEN}x/cover/a.jpg`, TOKEN), null)
  assert.equal(mediaPath(`/${TOKEN}/cover/a.jpg`, null), null, 'окно ещё не прислало токен')
  assert.equal(mediaPath(`//cover/a.jpg`, ''), null, 'пустой токен ничего не открывает')
})

test('токен: 32 шестнадцатеричных знака, каждый раз новый', () => {
  const a = newMediaToken()
  assert.match(a, /^[0-9a-f]{32}$/)
  assert.notEqual(a, newMediaToken())
})
