import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeWire, encodeWire } from '../src/android/wire.ts'

const roundTrip = (v: unknown) => decodeWire(JSON.parse(JSON.stringify(encodeWire(v))))

test('мост Android: байты картинок доходят как Uint8Array', () => {
  const bytes = new Uint8Array([0, 1, 254, 255, 128])
  const out = roundTrip(['avatar', bytes]) as [string, Uint8Array]
  assert.equal(out[0], 'avatar')
  assert.ok(out[1] instanceof Uint8Array)
  assert.deepEqual([...out[1]], [...bytes])
})

test('мост Android: пропущенный аргумент остаётся undefined, а не null', () => {
  const out = roundTrip(['pubkey', undefined, { title: 'x' }]) as unknown[]
  assert.equal(out.length, 3)
  assert.equal(out[1], undefined)
  assert.deepEqual(out[2], { title: 'x' })
})

test('мост Android: null и вложенные объекты не меняются', () => {
  const value = { a: null, b: [1, 'два', { c: true }], d: { e: undefined } }
  assert.deepEqual(roundTrip(value), { a: null, b: [1, 'два', { c: true }], d: {} })
})
