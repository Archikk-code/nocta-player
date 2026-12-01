import { safeStorage } from 'electron'
import { randomBytes } from 'node:crypto'
import { decode, nsecEncode } from 'nostr-tools/nip19'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { JsonFile } from '../store'

/**
 * Закрытый ключ это и есть «аккаунт» в режиме друзей: по открытому друзья узнают человека, а закрытым он
 * подписывает и расшифровывает сообщения. На диске лежит только зашифрованным средствами Windows, в окно не попадает.
 */
const keyFile = new JsonFile<{ key: string } | null>('friends-key.json')

let secret: Uint8Array | null = null
/** Без шифрования Windows ключ живёт до закрытия программы, как раньше пароль: открытому ключу на диске делать нечего. */
let persistent = false

const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

function restore(): Uint8Array | null {
  const saved = keyFile.read()
  if (!saved?.key || !safeStorage.isEncryptionAvailable()) return null
  try {
    const hex = safeStorage.decryptString(Buffer.from(saved.key, 'base64'))
    return /^[0-9a-f]{64}$/.test(hex) ? Uint8Array.from(Buffer.from(hex, 'hex')) : null
  } catch {
    return null
  }
}

function keep(key: Uint8Array): void {
  secret = key
  persistent = safeStorage.isEncryptionAvailable()
  if (persistent) void keyFile.write({ key: safeStorage.encryptString(toHex(key)).toString('base64') })
}

/** Открытый ключ, если человек уже включал режим друзей. */
export function currentPubkey(): string | null {
  if (!secret) {
    secret = restore()
    // Только ключ, прочитанный с диска, сохранён. Созданный без шифрования Windows живёт в памяти.
    if (secret) persistent = true
  }
  return secret ? getPublicKey(secret) : null
}

/** false: ключ живёт только в памяти и пропадёт после закрытия программы. */
export function identityPersistent(): boolean {
  return persistent
}

/** Создаёт ключ при первом включении режима друзей. */
export function ensureIdentity(): { pubkey: string; persistent: boolean } {
  const existing = currentPubkey()
  if (existing) return { pubkey: existing, persistent }
  keep(generateSecretKey())
  return { pubkey: getPublicKey(secret!), persistent }
}

/** Только для главного процесса: подпись и расшифровка. */
export function secretKey(): Uint8Array {
  if (!secret && !currentPubkey()) throw new Error('Режим друзей ещё не включён.')
  return secret!
}

/** Для резервной копии: без ключа после переустановки друзья увидят нового человека. */
export function exportSecret(): string | null {
  return currentPubkey() ? toHex(secret!) : null
}

export function importSecret(hex: unknown): boolean {
  if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/.test(hex)) return false
  keep(Uint8Array.from(Buffer.from(hex, 'hex')))
  return true
}

/** Ключ восстановления для человека: nsec1…, им можно войти на другом устройстве без второго устройства. */
export function recoveryKey(): string | null {
  return currentPubkey() ? nsecEncode(secret!) : null
}

/** Ключ восстановления в виде nsec1… или 64 шестнадцатеричных знака. null, если это не ключ. */
export function parseRecoveryKey(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const text = input.trim()
  if (/^[0-9a-f]{64}$/i.test(text)) return text.toLowerCase()
  const match = text.match(/nsec1[02-9ac-hj-np-z]+/i)
  if (!match) return null
  try {
    const decoded = decode(match[0].toLowerCase())
    return decoded.type === 'nsec' ? toHex(decoded.data) : null
  } catch {
    return null
  }
}

/** Выход из аккаунта: ключ стирается с диска и из памяти. */
export async function forgetIdentity(): Promise<void> {
  secret = null
  persistent = false
  await keyFile.write(null)
}

/**
 * Номер устройства. Остаётся и после выхода из аккаунта: по нему другие устройства того же аккаунта
 * отличают свои публикации от чужих, а друзья понимают, к какому устройству открыт прямой канал.
 */
const deviceFile = new JsonFile<{ id: string; name?: string }>('device.json')
let device: string | null = null

export function deviceId(): string {
  if (device) return device
  const saved = deviceFile.read()?.id
  device = typeof saved === 'string' && /^[0-9a-f]{16}$/.test(saved) ? saved : randomBytes(8).toString('hex')
  if (device !== saved) void deviceFile.write({ id: device })
  return device
}
