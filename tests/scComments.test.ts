import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseScComments, COMMENT_TEXT_MAX } from '../src/main/scComments.ts'

const raw = (extra: Record<string, unknown> = {}) => ({
  id: 101,
  body: '  Лучший момент  ',
  timestamp: 10928,
  created_at: '2026-11-02T01:56:55Z',
  user: { username: 'listener', avatar_url: 'https://a1.sndcdn.com/images/avatar-large.jpg' },
  ...extra
})

test('комментарий SoundCloud: текст, автор, аватар, момент трека и дата', () => {
  const [c] = parseScComments({ collection: [raw()] })
  assert.deepEqual(c, {
    id: '101',
    text: 'Лучший момент',
    author: 'listener',
    avatar: 'https://a1.sndcdn.com/images/avatar-large.jpg',
    atSec: 10.928,
    createdAt: Date.parse('2026-11-02T01:56:55Z')
  })
})

test('без момента трека комментарий остаётся, просто без перехода', () => {
  const [c] = parseScComments({ collection: [raw({ timestamp: null })] })
  assert.equal(c.atSec, undefined)
})

test('чужие данные: пустой текст, не строки и мусор отбрасываются', () => {
  const list = parseScComments({
    collection: [raw({ body: '   ' }), raw({ body: 42 }), null, 'строка', raw({ id: undefined }), raw()]
  })
  assert.equal(list.length, 1)
})

test('аватар только https, иначе без аватара', () => {
  const [c] = parseScComments({ collection: [raw({ user: { username: 'x', avatar_url: 'javascript:alert(1)' } })] })
  assert.equal(c.avatar, undefined)
  assert.equal(c.author, 'x')
})

test('слишком длинный текст обрезается, без автора пишется «Слушатель SoundCloud»', () => {
  const [c] = parseScComments({ collection: [raw({ body: 'я'.repeat(COMMENT_TEXT_MAX + 50), user: null })] })
  assert.equal([...c.text].length, COMMENT_TEXT_MAX)
  assert.equal(c.author, 'Слушатель SoundCloud')
})

test('ответ без списка не роняет панель', () => {
  assert.deepEqual(parseScComments(null), [])
  assert.deepEqual(parseScComments({ collection: 'нет' }), [])
})

test('отрицательный или нечисловой момент трека не превращается в перемотку', () => {
  assert.equal(parseScComments({ collection: [raw({ timestamp: -5 })] })[0].atSec, undefined)
  assert.equal(parseScComments({ collection: [raw({ timestamp: '10' })] })[0].atSec, undefined)
})
