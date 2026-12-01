import { test } from 'node:test'
import assert from 'node:assert/strict'
import { continuation, needsContinuation } from '../src/renderer/src/lib/continue.ts'
import type { Track } from '../src/shared/types.ts'

const t = (id: string, title = id, artist = 'A'): Track => ({ id, title, artist, source: 'soundcloud', sourceId: id }) as Track

test('продолжение: без того, что уже в очереди или недавно играло, и без перезаливов того же трека', () => {
  const queue = [t('1'), t('2')]
  const history = [t('3')]
  const similar = [t('1'), t('3'), t('4'), t('5', 'Song 2'), t('6', 'song 2'), t('7')]
  assert.deepEqual(continuation(similar, queue, history, 10).map((x) => x.id), ['4', '5', '7'])
})

test('продолжение: не больше лимита', () => {
  assert.equal(continuation([t('a'), t('b'), t('c')], [], [], 2).length, 2)
})

test('лента дополняется, когда впереди осталось мало, и не трогается при повторе', () => {
  assert.equal(needsContinuation({ length: 10, index: 2, repeat: 'off' }), false)
  assert.equal(needsContinuation({ length: 10, index: 7, repeat: 'off' }), true)
  assert.equal(needsContinuation({ length: 1, index: 0, repeat: 'off' }), true)
  assert.equal(needsContinuation({ length: 10, index: 9, repeat: 'all' }), false)
  assert.equal(needsContinuation({ length: 0, index: 0, repeat: 'off' }), false)
})
