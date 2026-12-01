import { test } from 'node:test'
import assert from 'node:assert/strict'
import { restoredSession, unshuffledQueue } from '../src/renderer/src/lib/queue.ts'
import type { Track } from '../src/shared/types.ts'

const t = (id: string): Track => ({ id, title: id, artist: 'A', source: 'soundcloud', sourceId: id }) as Track
const ids = (list: Track[]) => list.map((x) => x.id).join('')

test('выключение перемешивания возвращает исходный порядок', () => {
  const original = [t('a'), t('b'), t('c'), t('d')]
  const shuffled = [original[2], original[0], original[3], original[1]]
  assert.equal(ids(unshuffledQueue(original, shuffled)), 'abcd')
})

test('треки, добавленные после перемешивания, не пропадают и встают в конец в своём порядке', () => {
  const original = [t('a'), t('b'), t('c')]
  const queue = [original[1], t('x'), original[2], original[0], t('y')]
  assert.equal(ids(unshuffledQueue(original, queue)), 'abcxy')
})

test('треки, убранные из очереди после перемешивания, не возвращаются', () => {
  const original = [t('a'), t('b'), t('c'), t('d')]
  const queue = [original[3], original[0]]
  assert.equal(ids(unshuffledQueue(original, queue)), 'ad')
})

test('один и тот же трек дважды: остаётся столько раз, сколько сейчас в очереди', () => {
  const a = t('a')
  const original = [a, t('b'), a]
  assert.equal(ids(unshuffledQueue(original, [a, original[1], a])), 'aba')
  assert.equal(ids(unshuffledQueue(original, [original[1], a])), 'ab')
})

test('записи берутся из нынешней очереди: дописанная обложка не теряется', () => {
  const original = [t('a'), t('b')]
  const patched = { ...original[0], cover: 'https://example.com/a.jpg' }
  const result = unshuffledQueue(original, [original[1], patched])
  assert.equal(ids(result), 'ab')
  assert.equal(result[0], patched)
})

test('сохранённая очередь: номер трека и позиция приводятся к допустимым', () => {
  const queue = [t('a'), t('b')]
  assert.deepEqual(restoredSession({ queue, index: 1, positionSec: 42 }), { queue, index: 1, positionSec: 42 })
  assert.equal(restoredSession({ queue, index: 9, positionSec: 1 })?.index, 1)
  assert.equal(restoredSession({ queue, index: -3, positionSec: 1 })?.index, 0)
  assert.equal(restoredSession({ queue, index: 'x', positionSec: 'y' })?.index, 0)
  assert.equal(restoredSession({ queue, index: 0, positionSec: Number.NaN })?.positionSec, 0)
  assert.equal(restoredSession({ queue, index: 0, positionSec: -5 })?.positionSec, 0)
})

test('сохранённая очередь: пустая или испорченная не восстанавливается', () => {
  assert.equal(restoredSession(undefined), null)
  assert.equal(restoredSession({ queue: [], index: 0, positionSec: 0 }), null)
  assert.equal(restoredSession({ queue: 'abc', index: 0, positionSec: 0 }), null)
  // Запись без названия или id не трек: такую очередь плеер не смог бы показать.
  assert.equal(restoredSession({ queue: [{ id: 'a' }, null], index: 0, positionSec: 0 }), null)
})
