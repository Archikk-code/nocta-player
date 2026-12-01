import { SimplePool } from 'nostr-tools/pool'
import { getPublicKey } from 'nostr-tools/pure'
import { CENSUS_LOOKBACK_SEC, censusDue, censusSignature, DEVELOPER_PUBKEY, type CensusNote, type CensusUser } from '../../shared/census.ts'
import { RELAYS } from '../../shared/friends.ts'
import { JsonFile } from '../store'
import { censusEvent, openCensus } from './censusWire.ts'
// Подключает безопасный WebSocket для nostr-tools, см. relay.ts.
import './relay'
import { STORED } from './wire.ts'

const sentFile = new JsonFile<{ at: number; sig?: string }>('census.json')
let sending = false

/** Раз в CENSUS_EVERY_MS или сразу, если отметка изменилась. Ошибка сети не страшна: попробуем в следующий раз. */
export async function sendCensus(note: CensusNote, sk: Uint8Array | null): Promise<boolean> {
  if (!DEVELOPER_PUBKEY || sending || !censusDue(sentFile.read(), note)) return false
  sending = true
  const pool = new SimplePool()
  try {
    const results = await Promise.allSettled(pool.publish(RELAYS, censusEvent(note, sk)))
    const ok = results.some((r) => r.status === 'fulfilled')
    if (ok) await sentFile.write({ at: Date.now(), sig: censusSignature(note) })
    return ok
  } finally {
    sending = false
    pool.destroy()
  }
}

/** Список читает только ключ разработчика: для любого другого ключа обёртки нечитаемы. */
export async function readCensus(sk: Uint8Array): Promise<CensusUser[]> {
  if (getPublicKey(sk) !== DEVELOPER_PUBKEY) throw new Error('Список доступен только разработчику.')
  const pool = new SimplePool()
  try {
    const since = Math.floor(Date.now() / 1000) - CENSUS_LOOKBACK_SEC
    const events = await pool.querySync(RELAYS, { kinds: [STORED], '#p': [DEVELOPER_PUBKEY], since, limit: 5000 }, { maxWait: 8000 })
    return openCensus(events, sk)
  } finally {
    pool.destroy()
  }
}
