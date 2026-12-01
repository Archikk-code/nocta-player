import { finalizeEvent, verifyEvent, type Event } from 'nostr-tools/pure'
import { parseCard, type FriendCard } from '../../shared/friends.ts'

/**
 * Каталог для поиска по нику. Каждый, кто не скрыл себя, публикует открытую запись: ник, имя, цвет и аватар 64 px.
 * Запись заменяемая (NIP-78): ретранслятор хранит только последнюю на каждый ключ. Ник не уникален, проверять некому,
 * поэтому человека отличает ключ, а дружба всё равно требует принятой заявки.
 */
export const DIRECTORY_KIND = 30078
const D_TAG = 'nocta-profile'
export const DIRECTORY_TAG = 'nocta-player'
const QUERY_MIN = 1

export interface DirectoryEntry {
  pubkey: string
  card: FriendCard
  at: number
}

/** null: пустая запись, она заменяет прежнюю и прячет человека из поиска. */
export function directoryEvent(card: FriendCard | null, sk: Uint8Array, createdAt = Math.floor(Date.now() / 1000)): Event {
  return finalizeEvent(
    { kind: DIRECTORY_KIND, created_at: createdAt, tags: [['d', D_TAG], ['t', DIRECTORY_TAG]], content: card ? JSON.stringify(card) : '' },
    sk
  )
}

const hasTag = (event: Event, name: string, value: string) => event.tags.some((t) => t[0] === name && t[1] === value)

/**
 * verifyEvent запоминает результат в скрытом поле события, а копия события это поле наследует: подделка из настоящей
 * записи прошла бы проверку. Поэтому подпись проверяется на чистой копии полей.
 */
function signed(event: Event): boolean {
  const { id, pubkey, created_at, kind, tags, content, sig } = event
  return verifyEvent({ id, pubkey, created_at, kind, tags, content, sig })
}

/** Записи с ретрансляторов чужие: подпись проверяется, у каждого ключа берётся самая новая. */
export function parseDirectory(events: Event[]): DirectoryEntry[] {
  const newest = new Map<string, Event>()
  for (const event of events) {
    if (event.kind !== DIRECTORY_KIND || !hasTag(event, 'd', D_TAG) || !signed(event)) continue
    const known = newest.get(event.pubkey)
    if (!known || event.created_at > known.created_at) newest.set(event.pubkey, event)
  }
  const out: DirectoryEntry[] = []
  for (const event of newest.values()) {
    if (!event.content) continue
    try {
      const card = parseCard(JSON.parse(event.content))
      if (card && (card.nick || card.name)) out.push({ pubkey: event.pubkey, card, at: event.created_at * 1000 })
    } catch {
      // Мусор в записи: человека просто нет в результатах.
    }
  }
  return out
}

export function matchDirectory(entries: DirectoryEntry[], query: string, me: string | null): DirectoryEntry[] {
  const q = query.trim().toLowerCase()
  if (q.length < QUERY_MIN) return []
  return entries
    .filter((e) => e.pubkey !== me)
    .filter((e) => (e.card.nick ?? '').toLowerCase().includes(q) || e.card.name.toLowerCase().includes(q))
    .sort((a, b) => Number((b.card.nick ?? '').toLowerCase().startsWith(q)) - Number((a.card.nick ?? '').toLowerCase().startsWith(q)) || b.at - a.at)
}
