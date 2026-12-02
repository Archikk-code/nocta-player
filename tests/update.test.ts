import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installRelation, isNewer, pickAsset, updateFrom } from '../src/shared/update.ts'
import { isProfileLink, parseInvite, profileLink } from '../src/shared/friends.ts'
import { sourcesFor, DEFAULT_SETTINGS } from '../src/shared/types.ts'

const ASSETS = ['Nocta-Setup-0.14.0.exe', 'Nocta-0.14.0.apk', 'Nocta-0.14.0-armv7.apk', 'Nocta-0.14.0-x86_64.apk', 'Nocta-0.14.0.AppImage'].map(
  (name) => ({ name, browser_download_url: `https://github.com/ThreeTWOThreee/nocta-player/releases/download/v0.14.0/${name}` })
)

test('isNewer сравнивает по числам, а не по строкам', () => {
  assert.equal(isNewer('v0.14.0', '0.13.0'), true)
  assert.equal(isNewer('v0.10.0', '0.9.0'), true)
  assert.equal(isNewer('v0.99.99.5', '0.99.99.4'), true)
  assert.equal(isNewer('v0.99.99.4', '0.99.99'), true)
  assert.equal(isNewer('v0.13.0', '0.13.0'), false)
  assert.equal(isNewer('v0.12.5', '0.13.0'), false)
  assert.equal(isNewer('latest', '0.13.0'), false)
})

test('pickAsset выбирает файл под платформу и процессор', () => {
  assert.equal(pickAsset(ASSETS, 'windows', 'x64')?.name, 'Nocta-Setup-0.14.0.exe')
  assert.equal(pickAsset(ASSETS, 'linux', 'x64')?.name, 'Nocta-0.14.0.AppImage')
  assert.equal(pickAsset(ASSETS, 'android', 'arm64')?.name, 'Nocta-0.14.0.apk')
  assert.equal(pickAsset(ASSETS, 'android', 'arm')?.name, 'Nocta-0.14.0-armv7.apk')
  assert.equal(pickAsset(ASSETS, 'android', 'x64')?.name, 'Nocta-0.14.0-x86_64.apk')
})

test('updateFrom: нет файла, черновик и старая версия', () => {
  const release = { tag_name: 'v0.14.0', html_url: 'https://github.com/ThreeTWOThreee/nocta-player/releases/tag/v0.14.0', assets: ASSETS }
  assert.equal(updateFrom(release, '0.13.0', 'windows', 'x64')?.url.endsWith('Nocta-Setup-0.14.0.exe'), true)
  assert.equal(updateFrom({ ...release, assets: [] }, '0.13.0', 'linux', 'x64')?.url, release.html_url)
  assert.equal(updateFrom({ ...release, draft: true }, '0.13.0', 'windows', 'x64'), null)
  assert.equal(updateFrom(release, '0.14.0', 'windows', 'x64'), null)
  assert.equal(updateFrom({ ...release, html_url: 'https://evil.example/' }, '0.13.0', 'windows', 'x64'), null)
})

const KEY = 'abababababababababababababababababababababababababababababababab'

test('ссылка на профиль разбирается как код друга, с кириллицей и пробелами', () => {
  const link = profileLink(KEY, 'Арчи К')
  assert.equal(isProfileLink(link), true)
  assert.deepEqual(parseInvite(link), { pubkey: KEY, name: 'Арчи К' })
  assert.deepEqual(parseInvite(`Добавляйся: ${profileLink(KEY, '')} пока`), { pubkey: KEY, name: '' })
})

test('старый код друга с косой чертой в имени читается как раньше', () => {
  const code = parseInvite('nocta-friend:npub14w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w46h2at4w4scf6zts:323/Archik')
  assert.deepEqual(code, { pubkey: KEY, name: '323/Archik' })
})

test('sourcesFor: лента и поиск видят только свои источники', () => {
  const settings = { sources: { ...DEFAULT_SETTINGS.sources, deezer: false }, sourceScope: { soundcloud: 'search' as const, apple: 'feed' as const } }
  const feed = sourcesFor(settings, 'feed')
  const search = sourcesFor(settings, 'search')
  assert.deepEqual([feed.soundcloud, feed.apple, feed.audius, feed.deezer], [false, true, true, false])
  assert.deepEqual([search.soundcloud, search.apple, search.audius, search.deezer], [true, false, true, false])
})

test('iPhone: берётся IPA, а без него остаётся страница релиза', () => {
  const ipa = { name: 'Nocta-0.17.0.ipa', browser_download_url: 'https://github.com/ThreeTWOThreee/nocta-player/releases/download/v0.17.0/Nocta-0.17.0.ipa' }
  assert.equal(pickAsset([...ASSETS, ipa], 'ios', 'arm64')?.name, 'Nocta-0.17.0.ipa')
  assert.equal(pickAsset(ASSETS, 'ios', 'arm64'), undefined)
})

test('installRelation различает чистую установку, обновление, ту же и более новую версию', () => {
  assert.equal(installRelation('1.0.1', null), 'fresh')
  assert.equal(installRelation('1.0.1', '1.0.0'), 'update')
  assert.equal(installRelation('1.0.1', '1.0.1'), 'same')
  assert.equal(installRelation('1.0.1', '1.0.2'), 'downgrade')
  assert.equal(installRelation('1.1.0', '1.0.9'), 'update')
})
