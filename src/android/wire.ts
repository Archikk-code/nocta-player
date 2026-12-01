/**
 * Мост Capacitor и nodejs-mobile передаёт только JSON. Байты и undefined в нём теряются,
 * а обработчики главного процесса их ждут: Uint8Array картинок профиля, пропущенные необязательные аргументы.
 */
const BYTES = '__nocta_bytes'
const UNDEF = '__nocta_undefined'

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function fromBase64(text: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'))
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export function encodeWire(value: unknown): unknown {
  if (value === undefined) return { [UNDEF]: 1 }
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Uint8Array) return { [BYTES]: toBase64(value) }
  if (value instanceof ArrayBuffer) return { [BYTES]: toBase64(new Uint8Array(value)) }
  if (Array.isArray(value)) return value.map(encodeWire)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = encodeWire(v)
  return out
}

export function decodeWire(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(decodeWire)
  const r = value as Record<string, unknown>
  if (UNDEF in r) return undefined
  if (typeof r[BYTES] === 'string') return fromBase64(r[BYTES] as string)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(r)) out[k] = decodeWire(v)
  return out
}
