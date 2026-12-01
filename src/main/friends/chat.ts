import type { ChatMessage, ChatStatus } from '../../shared/types.ts'

export type { ChatMessage, ChatStatus }

/** История переписки живёт только на своём компьютере. Больше этого на одного друга старые сообщения уходят. */
export const THREAD_MAX = 1000

export interface ChatThread {
  messages: ChatMessage[]
  readAt: number
}

export function addMessage(thread: ChatThread | undefined, message: ChatMessage): ChatThread {
  const base = thread ?? { messages: [], readAt: 0 }
  if (base.messages.some((m) => m.id === message.id)) return base
  const messages = [...base.messages, message].sort((a, b) => a.at - b.at).slice(-THREAD_MAX)
  return { ...base, messages }
}

const RANK: Record<ChatStatus, number> = { failed: 0, sending: 1, sent: 2, delivered: 3 }

/** Статус только растёт: позднее «отправлено» от повтора не перебивает пришедшее «доставлено». Сбой ставится всегда. */
export function setStatus(thread: ChatThread, id: string, status: ChatStatus): ChatThread {
  return {
    ...thread,
    messages: thread.messages.map((m) => {
      if (m.id !== id || !m.mine) return m
      const keep = status !== 'failed' && m.status && RANK[m.status] > RANK[status]
      return keep ? m : { ...m, status }
    })
  }
}

export function markDelivered(thread: ChatThread, ids: string[]): ChatThread {
  const set = new Set(ids)
  return { ...thread, messages: thread.messages.map((m) => (m.mine && set.has(m.id) ? { ...m, status: 'delivered' } : m)) }
}

export function unread(thread: ChatThread | undefined): number {
  return thread ? thread.messages.filter((m) => !m.mine && m.got > thread.readAt).length : 0
}
