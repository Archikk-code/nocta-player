import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMessage, markDelivered, setStatus, THREAD_MAX, unread, type ChatMessage } from '../src/main/friends/chat.ts'

const mine = (id: string, at: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, mine: true, at, got: at, text: id, status: 'sent', ...extra })
const theirs = (id: string, at: number, got = at): ChatMessage => ({ id, mine: false, at, got, text: id })

test('сообщения идут по времени, повтор того же id не добавляется', () => {
  let thread = addMessage(undefined, theirs('b', 20))
  thread = addMessage(thread, mine('a', 10))
  thread = addMessage(thread, theirs('b', 20))
  assert.deepEqual(thread.messages.map((m) => m.id), ['a', 'b'])
})

test('непрочитанные считаются по времени получения, а не по часам друга', () => {
  let thread = addMessage(undefined, theirs('x', 100, 100))
  thread = { ...thread, readAt: 150 }
  // Часы друга отстают: отправлено «в 50», а получено в 200, после прочтения в 150.
  thread = addMessage(thread, theirs('y', 50, 200))
  thread = addMessage(thread, mine('z', 300))
  assert.equal(unread(thread), 1)
})

test('подтверждение отмечает доставленными только свои сообщения из списка', () => {
  let thread = addMessage(undefined, mine('a', 1))
  thread = addMessage(thread, mine('b', 2))
  thread = addMessage(thread, theirs('c', 3))
  thread = markDelivered(thread, ['a', 'c', 'нет'])
  assert.deepEqual(thread.messages.map((m) => m.status), ['delivered', 'sent', undefined])
})

test('«доставлено» не откатывается в «отправлено» при повторной отправке', () => {
  let thread = markDelivered(addMessage(undefined, mine('a', 1)), ['a'])
  thread = setStatus(thread, 'a', 'sent')
  assert.equal(thread.messages[0].status, 'delivered')
  thread = setStatus(addMessage(undefined, mine('b', 1, { status: 'sending' })), 'b', 'failed')
  assert.equal(thread.messages[0].status, 'failed')
})

test('переписка не растёт бесконечно: старые сообщения уходят', () => {
  let thread = addMessage(undefined, mine('0', 0))
  for (let i = 1; i <= THREAD_MAX + 5; i++) thread = addMessage(thread, mine(String(i), i))
  assert.equal(thread.messages.length, THREAD_MAX)
  assert.equal(thread.messages[0].id, '6')
})
