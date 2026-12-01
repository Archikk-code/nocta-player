import { test } from 'node:test'
import assert from 'node:assert/strict'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { directoryEvent, DIRECTORY_KIND, matchDirectory, parseDirectory } from '../src/main/friends/directory.ts'

const anya = generateSecretKey()
const borya = generateSecretKey()

test('запись каталога: подписана своим ключом, помечена тегом Nocta, внутри только карточка', () => {
  const event = directoryEvent({ nick: 'anya_99', name: 'Аня', accent: '#ff00aa' }, anya)
  assert.equal(event.kind, DIRECTORY_KIND)
  assert.equal(event.pubkey, getPublicKey(anya))
  assert.ok(event.tags.some((t) => t[0] === 't' && t[1] === 'nocta-player'))
  assert.deepEqual(JSON.parse(event.content), { nick: 'anya_99', name: 'Аня', accent: '#ff00aa' })
})

test('из нескольких записей одного человека берётся самая новая', () => {
  const old = directoryEvent({ nick: 'anya_old', name: 'Аня' }, anya, 1000)
  const fresh = directoryEvent({ nick: 'anya_new', name: 'Аня' }, anya, 2000)
  const list = parseDirectory([fresh, old])
  assert.equal(list.length, 1)
  assert.equal(list[0].card.nick, 'anya_new')
})

test('пустая запись прячет человека: он выключил поиск по нику', () => {
  const visible = directoryEvent({ nick: 'anya_99', name: 'Аня' }, anya, 1000)
  const hidden = directoryEvent(null, anya, 2000)
  assert.deepEqual(parseDirectory([visible, hidden]), [])
})

test('подделка и мусор отбрасываются', () => {
  const real = directoryEvent({ nick: 'borya_1', name: 'Боря' }, borya)
  const forged = { ...real, content: JSON.stringify({ nick: 'borya_1', name: 'Самозванец' }) }
  const junk = finalizeEvent({ kind: DIRECTORY_KIND, created_at: 5, tags: [['d', 'nocta-profile'], ['t', 'nocta-player']], content: 'не json' }, anya)
  const wrongTag = finalizeEvent({ kind: DIRECTORY_KIND, created_at: 5, tags: [['d', 'другое']], content: JSON.stringify({ name: 'x' }) }, anya)
  assert.deepEqual(parseDirectory([forged, junk, wrongTag]).map((e) => e.card.name), [])
})

test('поиск: по части ника и имени, без учёта регистра, без себя', () => {
  const list = parseDirectory([
    directoryEvent({ nick: 'anya_99', name: 'Аня Петрова' }, anya),
    directoryEvent({ nick: 'borya_1', name: 'Боря' }, borya)
  ])
  assert.deepEqual(matchDirectory(list, 'ANYA', null).map((e) => e.card.nick), ['anya_99'])
  assert.deepEqual(matchDirectory(list, 'петр', null).map((e) => e.card.nick), ['anya_99'])
  assert.deepEqual(matchDirectory(list, 'ya', getPublicKey(anya)).map((e) => e.card.nick), ['borya_1'])
  assert.deepEqual(matchDirectory(list, ' ', null), [])
})
