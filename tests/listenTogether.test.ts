import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DRIFT_SEC, follow, hostPosition, LATENCY_SEC, type Received } from '../src/shared/listenTogether.ts'

const got = (extra: Partial<Received> = {}): Received => ({ trackId: 't1', position: 30, playing: true, receivedAt: 1000, via: 'direct', ...extra })
const local = (extra = {}) => ({ trackId: 't1', position: 30, playing: true, loading: false, ...extra })

test('позиция ведущего: на паузе ровно та, что пришла', () => {
  assert.equal(hostPosition(got({ playing: false }), 99_999), 30)
})

test('позиция ведущего: при игре прибавляются задержка пути и время с получения', () => {
  assert.equal(hostPosition(got(), 3000), 30 + LATENCY_SEC.direct + 2)
  assert.equal(hostPosition(got({ via: 'relay' }), 1000), 30 + LATENCY_SEC.relay)
})

test('малое расхождение не правится: перемотка слышна, а полторы секунды нет', () => {
  assert.deepEqual(follow(local({ position: 31 }), got(), 1000), {})
})

test('большое расхождение правится перемоткой на позицию ведущего', () => {
  const action = follow(local({ position: 10 }), got(), 1000)
  assert.ok(action.seek !== undefined && Math.abs(action.seek - (30 + LATENCY_SEC.direct)) < 0.001)
  assert.ok(Math.abs(10 - (30 + LATENCY_SEC.direct)) > DRIFT_SEC)
})

test('ведущий поставил паузу или снял её: ведомый повторяет', () => {
  assert.deepEqual(follow(local(), got({ playing: false }), 1000), { play: false })
  assert.deepEqual(follow(local({ playing: false }), got({ playing: true }), 1000), { play: true })
})

test('другой трек: загрузить его с позиции ведущего и в его состоянии', () => {
  const action = follow(local({ trackId: 'old' }), got({ trackId: 't2' }), 1000)
  assert.equal(action.load, true)
  assert.equal(action.play, true)
  assert.ok(Math.abs((action.seek ?? 0) - (30 + LATENCY_SEC.direct)) < 0.001)
})

test('у ведущего ничего не играет: ведомый ставит паузу', () => {
  assert.deepEqual(follow(local(), got({ trackId: null, playing: false }), 1000), { play: false })
})

test('пока трек грузится, ведомый не дёргает плеер', () => {
  assert.deepEqual(follow(local({ loading: true, position: 0 }), got(), 1000), {})
})
