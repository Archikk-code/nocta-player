import { test } from 'node:test'
import assert from 'node:assert/strict'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import * as nip59 from 'nostr-tools/nip59'
import { newMessageId, type FriendMessage } from '../src/shared/friends.ts'
import { EPHEMERAL, openWrap, RUMOR_KIND, SeenIds, STORED, wrap } from '../src/main/friends/wire.ts'

const a = generateSecretKey()
const b = generateSecretKey()
const c = generateSecretKey()
const msg = (): FriendMessage => ({ id: newMessageId(), at: Date.now(), t: 'request', card: { name: 'Аня' } })

test('хранимая обёртка: доходит до адресата, отправитель известен', () => {
  const m = msg()
  const event = wrap(m, a, getPublicKey(b), STORED)
  assert.equal(event.kind, STORED)
  assert.deepEqual(openWrap(event, b), { from: getPublicKey(a), message: m })
})

test('эфемерная обёртка: тот же формат, время текущее', () => {
  const m = msg()
  const event = wrap(m, a, getPublicKey(b), EPHEMERAL)
  assert.equal(event.kind, EPHEMERAL)
  assert.ok(Math.abs(event.created_at - Date.now() / 1000) < 5)
  assert.deepEqual(openWrap(event, b)?.message, m)
})

test('ретранслятор и посторонний не видят отправителя и не могут открыть', () => {
  const event = wrap(msg(), a, getPublicKey(b), STORED)
  assert.notEqual(event.pubkey, getPublicKey(a))
  assert.equal(openWrap(event, c), null)
})

test('подделка: печать от одного, а внутри выдают себя за другого', () => {
  const rumor = nip59.createRumor({ kind: RUMOR_KIND, content: JSON.stringify(msg()) }, c)
  rumor.pubkey = getPublicKey(a)
  const seal = nip59.createSeal(rumor, c, getPublicKey(b))
  const forged = nip59.createWrap(seal, getPublicKey(b))
  assert.equal(openWrap(forged, b), null)
})

test('мусор внутри обёртки и чужой вид события отбрасываются', () => {
  const junk = nip59.wrapEvent({ kind: RUMOR_KIND, content: 'не json' }, a, getPublicKey(b))
  assert.equal(openWrap(junk, b), null)
  const other = nip59.wrapEvent({ kind: 14, content: JSON.stringify(msg()) }, a, getPublicKey(b))
  assert.equal(openWrap(other, b), null)
  const plain = finalizeEvent({ kind: 1, content: 'hi', created_at: 1, tags: [] }, a)
  assert.equal(openWrap(plain, b), null)
})

test('огромная обёртка не расшифровывается', () => {
  const key = generateSecretKey()
  const big = finalizeEvent(
    { kind: STORED, created_at: 1, tags: [['p', getPublicKey(b)]], content: nip44.encrypt('x'.repeat(65000), nip44.getConversationKey(key, getPublicKey(b))) },
    key
  )
  assert.equal(openWrap({ ...big, content: big.content + big.content + big.content }, b), null)
})

test('повторы отсекаются, список не растёт бесконечно и переживает перезапуск', () => {
  const seen = new SeenIds([], 3)
  assert.equal(seen.add('1'), true)
  assert.equal(seen.add('1'), false)
  seen.add('2')
  seen.add('3')
  seen.add('4')
  assert.deepEqual(seen.list(), ['2', '3', '4'])
  const again = new SeenIds(seen.list(), 3)
  assert.equal(again.add('3'), false)
  assert.equal(again.add('1'), true)
})

test('отброшенное сообщение можно забыть: после дружбы его повтор с ретранслятора примут', () => {
  const seen = new SeenIds([])
  seen.add('a')
  assert.equal(seen.has('a'), true)
  seen.forget('a')
  assert.equal(seen.has('a'), false)
  assert.equal(seen.add('a'), true)
})
