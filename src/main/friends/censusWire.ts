import { generateSecretKey, type Event } from 'nostr-tools/pure'
import * as nip59 from 'nostr-tools/nip59'
import { CENSUS_KIND, DEVELOPER_PUBKEY, mergeCensus, parseCensusNote, type CensusNote, type CensusUser } from '../../shared/census.ts'
import { STORED } from './wire.ts'

/** Обёртка с отметкой для разработчика. Без аккаунта печать подписывается одноразовым ключом. */
export function censusEvent(note: CensusNote, sk: Uint8Array | null, to = DEVELOPER_PUBKEY): Event {
  const key = note.account && sk ? sk : generateSecretKey()
  return nip59.wrapEvent({ kind: CENSUS_KIND, content: JSON.stringify(note), tags: [] }, key, to)
}

/** Только подлинные отметки: подпись печати проверяет unwrapEvent, остальное parseCensusNote. */
export function openCensus(events: Event[], sk: Uint8Array): CensusUser[] {
  const users: CensusUser[] = []
  for (const event of events) {
    if (event.kind !== STORED || typeof event.content !== 'string' || event.content.length > 8000) continue
    try {
      const rumor = nip59.unwrapEvent(event, sk)
      if (rumor.kind !== CENSUS_KIND) continue
      const note = parseCensusNote(JSON.parse(rumor.content))
      if (note) users.push({ ...note, pubkey: note.account ? rumor.pubkey : null })
    } catch {
      // Чужое или испорченное: пропускаем.
    }
  }
  return mergeCensus(users)
}
