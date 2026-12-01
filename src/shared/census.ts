/**
 * Отметки для списка пользователей у разработчика. Каждая копия Nocta раз в сутки шлёт разработчику
 * подарочную обёртку NIP-59: снаружи видны только случайный ключ и адресат, прочитать её может только ключ
 * разработчика. Отправку выключает настройка «Отметка для разработчика» в Приватности.
 */

import { BUILD_DEVELOPER_PUBKEY } from './build.ts'

/** Открытый ключ разработчика: и адресат отметок, и карточка в «О программе». Подставляет сборка. */
export const DEVELOPER_PUBKEY = BUILD_DEVELOPER_PUBKEY
/** Вид сообщения внутри печати: отличает отметку от сообщений друзей (у них 4242). */
export const CENSUS_KIND = 4243
/** Как часто копия отмечается. Чаще не нужно: в списке видно, кто заходил в последние дни. */
export const CENSUS_EVERY_MS = 20 * 3_600_000
/** Сколько назад читать отметки. NIP-59 к тому же сдвигает время обёртки до двух суток назад. */
export const CENSUS_LOOKBACK_SEC = 120 * 86_400

const TEXT_MAX = 64

export interface CensusNote {
  /** Случайный номер устройства из device.json: одна строка на устройство. */
  device: string
  nick: string
  name: string
  version: string
  platform: string
  /** Печать подписана ключом аккаунта. Без аккаунта ключ случайный и ничего не значит. */
  account: boolean
  /** Когда отправлено, мс. Время обёртки нарочно неточное, поэтому своё. */
  at: number
}

export interface CensusUser extends CensusNote {
  /** Ключ аккаунта, если печать подписана им. null: человек без аккаунта, печать случайным ключом. */
  pubkey: string | null
}

const text = (v: unknown, max = TEXT_MAX): string | null => (typeof v === 'string' && v.length <= max ? v : null)

/** Чужое содержимое: всё проверяется, лишнее отбрасывается. */
export function parseCensusNote(raw: unknown): CensusNote | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const device = text(o.device, 32)
  const nick = text(o.nick)
  const name = text(o.name)
  const version = text(o.version, 32)
  const platform = text(o.platform, 16)
  const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at > 0 ? o.at : null
  if (!device || !/^[0-9a-f]{8,32}$/.test(device) || nick === null || name === null || !version || !platform || !at) return null
  return { device, nick, name, version, platform, account: o.account === true, at }
}

/** Что в отметке важно для списка. Изменилось (появился аккаунт, новый ник, версия): отметка уходит сразу. */
export const censusSignature = (n: CensusNote): string => JSON.stringify([n.account, n.nick, n.name, n.version, n.platform])

/**
 * Пора ли отправлять. Раньше отметка уходила раз в CENSUS_EVERY_MS вслепую: кто зарегистрировался позже
 * первой минуты после запуска, сутки, а то и навсегда оставался в списке «без аккаунта».
 */
export function censusDue(last: { at?: unknown; sig?: unknown } | null | undefined, note: CensusNote, now = Date.now()): boolean {
  if (!last || typeof last.at !== 'number') return true
  if (last.sig !== censusSignature(note)) return true
  return now - last.at >= CENSUS_EVERY_MS
}

/** Одна строка на устройство, самая свежая отметка. Свежие сверху. */
export function mergeCensus(users: CensusUser[]): CensusUser[] {
  const latest = new Map<string, CensusUser>()
  for (const user of users) {
    const known = latest.get(user.device)
    if (!known || user.at > known.at) latest.set(user.device, user)
  }
  return [...latest.values()].sort((a, b) => b.at - a.at)
}
