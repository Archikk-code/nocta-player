import { finalizeEvent, generateSecretKey, type Event } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import * as nip59 from 'nostr-tools/nip59'
import { MESSAGE_MAX, parseFriendMessage, type FriendMessage } from '../../shared/friends.ts'

/** Хранимая подарочная обёртка NIP-59: ретранслятор держит её, пока адресат не заберёт. */
export const STORED = 1059
/** Тот же формат в эфемерном диапазоне: ретранслятор пересылает, но не хранит. Для установки связи и статуса. */
export const EPHEMERAL = 21059
/** Вид сообщения внутри печати. Снаружи его не видно, он отличает сообщения Nocta от чужих личных сообщений. */
export const RUMOR_KIND = 4242
/** Шифрование раздувает текст примерно в 1,4 раза, дважды (печать и обёртка). Больше этого заведомо не наше. */
const WRAP_MAX = MESSAGE_MAX * 3

/**
 * Снаружи видны только случайный ключ обёртки и адресат: ни отправителя, ни содержимого ретранслятор не знает.
 * Подпись печати и совпадение её ключа с автором проверяет получатель.
 */
export function wrap(message: FriendMessage, sk: Uint8Array, to: string, kind: typeof STORED | typeof EPHEMERAL): Event {
  const rumor = { kind: RUMOR_KIND, content: JSON.stringify(message), tags: [] }
  if (kind === STORED) return nip59.wrapEvent(rumor, sk, to)
  const seal = nip59.createSeal(nip59.createRumor(rumor, sk), sk, to)
  const key = generateSecretKey()
  const content = nip44.encrypt(JSON.stringify(seal), nip44.getConversationKey(key, to))
  return finalizeEvent({ kind: EPHEMERAL, content, created_at: Math.floor(Date.now() / 1000), tags: [['p', to]] }, key)
}

/** null для всего, что не является подлинным сообщением Nocta этому получателю. */
export function openWrap(event: Event, sk: Uint8Array): { from: string; message: FriendMessage } | null {
  if ((event.kind !== STORED && event.kind !== EPHEMERAL) || typeof event.content !== 'string') return null
  if (event.content.length > WRAP_MAX) return null
  try {
    // unwrapEvent проверяет подпись печати и то, что автор внутри совпадает с её ключом, но знает только kind 1059.
    const rumor = nip59.unwrapEvent(event.kind === STORED ? event : { ...event, kind: STORED }, sk)
    if (rumor.kind !== RUMOR_KIND) return null
    const message = parseFriendMessage(JSON.parse(rumor.content))
    return message ? { from: rumor.pubkey, message } : null
  } catch {
    return null
  }
}

/** Последние идентификаторы: повтор того же сообщения по каналу и через ретранслятор обрабатывается один раз. */
export class SeenIds {
  private readonly ids: Set<string>
  private readonly limit: number

  constructor(saved: string[], limit = 5000) {
    this.limit = limit
    this.ids = new Set(saved.slice(-limit))
  }

  add(id: string): boolean {
    if (this.ids.has(id)) return false
    this.ids.add(id)
    if (this.ids.size > this.limit) this.ids.delete(this.ids.values().next().value!)
    return true
  }

  has(id: string): boolean {
    return this.ids.has(id)
  }

  forget(id: string): void {
    this.ids.delete(id)
  }

  list(): string[] {
    return [...this.ids]
  }
}
