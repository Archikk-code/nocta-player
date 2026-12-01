import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { EPHEMERAL_RELAYS, newMessageId, RELAYS } from '../../shared/friends'
import { loginCode, parseLoginCode } from '../../shared/sync'
import { SourceError } from '../net'
import { exportSecret, importSecret } from './identity'
import { queryOwn, publishOwn, sendViaRelays } from './relay'
import { EPHEMERAL, openWrap, STORED } from './wire'

/**
 * Вход на новом устройстве. Новое устройство создаёт временный ключ и показывает код: первые 50 бит его открытого
 * ключа. Объявление с этим ключом лежит на ретрансляторах 10 минут. Устройство с аккаунтом вводит код, находит
 * объявление и отправляет ключ аккаунта обёрткой NIP-59 временному ключу: прочитать её может только новое устройство.
 * Подобрать ключ под 50 бит, пока код действует, нельзя.
 */
const KIND = 30078
const LOGIN_TAG = 'nocta-login'
const LOGIN_TTL_SEC = 600
const ANNOUNCE_MS = 30_000
const relays = () => [...new Set([...RELAYS, ...EPHEMERAL_RELAYS])]
const nowSec = () => Math.floor(Date.now() / 1000)

interface Pending {
  sk: Uint8Array
  code: string
  expires: number
  pool: SimplePool
  sub: { close(): void }
  timer: NodeJS.Timeout
  stop: NodeJS.Timeout
}

let pending: Pending | null = null

export type LoginEvent = { state: 'done'; name: string } | { state: 'expired' }

function announce(p: Pending, device: string): void {
  const event = finalizeEvent(
    {
      kind: KIND,
      created_at: nowSec(),
      tags: [
        ['d', LOGIN_TAG],
        ['t', LOGIN_TAG],
        ['expiration', String(Math.floor(p.expires / 1000))]
      ],
      content: JSON.stringify({ device: device.slice(0, 60) })
    },
    p.sk
  )
  for (const r of p.pool.publish(relays(), event)) r.catch(() => {})
}

export function cancelLogin(): void {
  if (!pending) return
  clearInterval(pending.timer)
  clearTimeout(pending.stop)
  pending.sub.close()
  pending.pool.destroy()
  pending = null
}

/** Новое устройство: показать код и ждать ключа. onEvent получит «вошли» или «код истёк». */
export function startLogin(device: string, onEvent: (event: LoginEvent) => void): { code: string; expires: number } {
  cancelLogin()
  const sk = generateSecretKey()
  const pubkey = getPublicKey(sk)
  const pool = new SimplePool({ enablePing: true, enableReconnect: true })
  const expires = Date.now() + LOGIN_TTL_SEC * 1000
  const p: Pending = {
    sk,
    code: loginCode(pubkey),
    expires,
    pool,
    sub: { close() {} },
    timer: setInterval(() => announce(p, device), ANNOUNCE_MS),
    stop: setTimeout(() => {
      cancelLogin()
      onEvent({ state: 'expired' })
    }, LOGIN_TTL_SEC * 1000)
  }
  // Хранимая обёртка сдвигает время назад до двух суток.
  p.sub = pool.subscribe(relays(), { kinds: [STORED, EPHEMERAL], '#p': [pubkey], since: nowSec() - 2 * 86_400 - 600 }, {
    onevent: (event: Event) => {
      const opened = openWrap(event, sk)
      if (!opened || opened.message.t !== 'account') return
      // Ключ прислал сам аккаунт: подпись печати от того же ключа, что внутри. Чужой ключ так не подсунуть.
      let owner = ''
      try {
        owner = getPublicKey(Uint8Array.from(Buffer.from(opened.message.key, 'hex')))
      } catch {
        return
      }
      if (owner !== opened.from || !importSecret(opened.message.key)) return
      const name = opened.message.name
      cancelLogin()
      onEvent({ state: 'done', name })
    }
  })
  pending = p
  announce(p, device)
  return { code: p.code, expires }
}

/** Устройство с аккаунтом: найти новое устройство по коду. */
export async function findDevice(input: string): Promise<{ pubkey: string; device: string }> {
  const code = parseLoginCode(input)
  if (!code) throw new SourceError('Код из 10 знаков: буквы и цифры с экрана нового устройства.')
  const events = await queryOwn({ kinds: [KIND], '#t': [LOGIN_TAG], since: nowSec() - LOGIN_TTL_SEC - 120 })
  const found = events
    .filter((e) => loginCode(e.pubkey) === code)
    .filter((e) => Number(e.tags.find((t) => t[0] === 'expiration')?.[1] ?? 0) > nowSec())
    .sort((a, b) => b.created_at - a.created_at)[0]
  if (!found) throw new SourceError('Устройство с таким кодом не найдено. Проверьте код или откройте вход на новом устройстве заново.')
  let device = 'Новое устройство'
  try {
    const parsed = JSON.parse(found.content) as { device?: unknown }
    if (typeof parsed.device === 'string' && parsed.device.trim()) device = parsed.device.trim().slice(0, 60)
  } catch {
    // Имя устройства не обязательно.
  }
  return { pubkey: found.pubkey, device }
}

/** Отправить ключ аккаунта новому устройству, найденному по коду. */
export async function approveDevice(pubkey: string, name: string): Promise<void> {
  const key = exportSecret()
  if (!key) throw new SourceError('На этом устройстве нет аккаунта.')
  if (!/^[0-9a-f]{64}$/.test(pubkey)) throw new SourceError('Устройство не найдено.')
  const sent = await sendViaRelays(pubkey, { id: newMessageId(), at: Date.now(), t: 'account', key, name }, 'stored')
  if (!sent) throw new SourceError('Нет связи с ретрансляторами. Проверьте интернет и попробуйте ещё раз.')
}

/**
 * Комнаты по коду. Объявление ищется по хешу кода, содержимое зашифровано ключом из кода: кто не знает код,
 * не узнает ни ведущего, ни комнату. Подпись объявления ключом ведущего, поэтому подделать ведущего нельзя.
 */
const ROOM_TAG = 'nocta-room'
const ROOM_TTL_SEC = 24 * 3600

const roomTag = (code: string) => createHash('sha256').update(`nocta-room:${code}`).digest('hex').slice(0, 40)
const roomKey = (code: string) => createHash('sha256').update(`nocta-room-key:${code}`).digest()

function seal(code: string, payload: object): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', roomKey(code), iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}

function unseal(code: string, content: string): Record<string, unknown> | null {
  try {
    const raw = Buffer.from(content, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', roomKey(code), raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'))
  } catch {
    return null
  }
}

export function newRoomCode(): string {
  return loginCode(randomBytes(8).toString('hex'))
}

/** Объявить свою комнату (или снять объявление: room null). */
export async function announceRoom(sk: Uint8Array, code: string, room: string | null, name: string): Promise<void> {
  const event = finalizeEvent(
    {
      kind: KIND,
      created_at: nowSec(),
      tags: [
        ['d', ROOM_TAG],
        ['t', roomTag(code)],
        ['expiration', String(nowSec() + (room ? ROOM_TTL_SEC : 60))]
      ],
      content: seal(code, room ? { host: getPublicKey(sk), room, name } : { closed: true })
    },
    sk
  )
  await publishOwn(event)
}

export async function findRoom(input: string): Promise<{ host: string; room: string; name: string }> {
  const code = parseLoginCode(input)
  if (!code) throw new SourceError('Код комнаты из 10 знаков.')
  const events = await queryOwn({ kinds: [KIND], '#t': [roomTag(code)] })
  const newest = events.sort((a, b) => b.created_at - a.created_at)[0]
  const data = newest ? unseal(code, newest.content) : null
  if (!newest || !data || data.closed || data.host !== newest.pubkey || typeof data.room !== 'string' || !/^[0-9a-f]{16,64}$/.test(data.room)) {
    throw new SourceError('Комната не найдена: проверьте код или попросите ведущего прислать новый.')
  }
  return { host: newest.pubkey, room: data.room, name: typeof data.name === 'string' ? data.name.slice(0, 40) : '' }
}
