import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { CENSUS_EVERY_MS, censusDue, censusSignature, mergeCensus, parseCensusNote, type CensusNote } from '../src/shared/census.ts'
import { censusEvent, openCensus } from '../src/main/friends/censusWire.ts'
import { STORED, wrap } from '../src/main/friends/wire.ts'

const NOTE: CensusNote = { device: '0123456789abcdef', nick: 'archik', name: 'Арчи', version: '0.16.0', platform: 'win32', account: true, at: 1_800_000_000_000 }

test('отметку открывает только адресат, автор виден только с аккаунтом', () => {
  const dev = generateSecretKey()
  const me = generateSecretKey()
  const withAccount = censusEvent(NOTE, me, getPublicKey(dev))
  const anonymous = censusEvent({ ...NOTE, device: 'fedcba9876543210', account: false, nick: '', name: '' }, null, getPublicKey(dev))
  assert.equal(withAccount.kind, STORED)
  // Снаружи нет ни ключа отправителя, ни текста.
  assert.notEqual(withAccount.pubkey, getPublicKey(me))
  assert.ok(!withAccount.content.includes('archik'))

  const users = openCensus([withAccount, anonymous], dev)
  assert.equal(users.length, 2)
  assert.equal(users.find((u) => u.device === NOTE.device)?.pubkey, getPublicKey(me))
  assert.equal(users.find((u) => u.device === 'fedcba9876543210')?.pubkey, null)

  // Чужой ключ не читает ничего.
  assert.deepEqual(openCensus([withAccount, anonymous], generateSecretKey()), [])
})

test('сообщения друзей и мусор в список не попадают', () => {
  const dev = generateSecretKey()
  const friendMessage = wrap({ v: 1, id: 'x', t: 'hello', card: { name: 'A' } } as never, generateSecretKey(), getPublicKey(dev), STORED)
  const broken = { ...censusEvent(NOTE, null, getPublicKey(dev)), content: 'abc' }
  assert.deepEqual(openCensus([friendMessage, broken], dev), [])
})

test('parseCensusNote отбрасывает чужие и слишком длинные поля', () => {
  assert.deepEqual(parseCensusNote(NOTE), NOTE)
  assert.equal(parseCensusNote({ ...NOTE, device: '../../etc' }), null)
  assert.equal(parseCensusNote({ ...NOTE, nick: 'x'.repeat(65) }), null)
  assert.equal(parseCensusNote({ ...NOTE, at: -1 }), null)
  assert.equal(parseCensusNote({ ...NOTE, account: 'yes' })?.account, false)
  assert.equal(parseCensusNote(null), null)
})

test('mergeCensus: одна строка на устройство, самая свежая, свежие сверху', () => {
  const a = { ...NOTE, pubkey: null }
  const merged = mergeCensus([a, { ...a, at: a.at + 1000, nick: 'new' }, { ...a, device: 'aaaaaaaaaaaaaaaa', at: a.at + 5 }])
  assert.deepEqual(
    merged.map((u) => [u.device, u.nick]),
    [
      [NOTE.device, 'new'],
      ['aaaaaaaaaaaaaaaa', NOTE.nick]
    ]
  )
})

test('отметка: аккаунт или ник появились, уходит сразу, без изменений раз в сутки', () => {
  const now = 1_800_000_000_000
  const anon = { ...NOTE, account: false, nick: '', name: '' }
  assert.equal(censusDue(null, anon, now), true)
  const sent = { at: now - 60_000, sig: censusSignature(anon) }
  assert.equal(censusDue(sent, anon, now), false)
  // Зарегистрировался через пять минут после запуска: прежде ждал бы 20 часов.
  assert.equal(censusDue(sent, NOTE, now), true)
  assert.equal(censusDue({ at: now - 60_000, sig: censusSignature(NOTE) }, { ...NOTE, nick: 'new_nick' }, now), true)
  assert.equal(censusDue({ at: now - CENSUS_EVERY_MS, sig: censusSignature(NOTE) }, NOTE, now), true)
  // Файл старых версий без подписи: отправить, иначе прежняя «без аккаунта» висела бы сутки.
  assert.equal(censusDue({ at: now - 60_000 }, NOTE, now), true)
})
