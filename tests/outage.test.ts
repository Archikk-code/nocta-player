import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failureText, hasDownSources, isDown, reportDown, reportUp, resetOutage } from '../src/main/outage.ts'

test('причина отказа сети: имя ошибки, код и вложенная причина', () => {
  const dns = Object.assign(new Error('getaddrinfo ENOTFOUND soundcloud.com'), { code: 'ENOTFOUND' })
  assert.equal(
    failureText(new TypeError('fetch failed', { cause: dns })),
    'TypeError: fetch failed | ENOTFOUND | Error: getaddrinfo ENOTFOUND soundcloud.com'
  )
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  assert.equal(failureText(timeout), 'TimeoutError: The operation was aborted due to timeout')
  assert.equal(failureText('строка'), 'строка')
})

test('причина отказа сети не длиннее 300 знаков', () => {
  assert.ok(failureText(new Error('x'.repeat(5000))).length <= 300)
})

test('адаптивный backoff и ручной сброс блокировки источников', () => {
  resetOutage()
  const t0 = 1_000_000
  reportDown('SoundCloud', t0)
  assert.equal(isDown('SoundCloud', t0 + 5_000), true)
  assert.equal(isDown('SoundCloud', t0 + 10_001), false)
  assert.equal(hasDownSources(t0 + 5_000), true)

  // Второй подряд сбой даёт 20 с, а не 2 минуты
  reportDown('SoundCloud', t0 + 11_000)
  assert.equal(isDown('SoundCloud', t0 + 25_000), true)
  assert.equal(isDown('SoundCloud', t0 + 31_001), false)

  // Сброс мгновенно возвращает источник
  resetOutage('SoundCloud')
  assert.equal(isDown('SoundCloud', t0 + 15_000), false)
  assert.equal(hasDownSources(t0 + 15_000), false)

  reportDown('SoundCloud', t0)
  reportUp('SoundCloud')
  assert.equal(isDown('SoundCloud', t0 + 1000), false)
})
