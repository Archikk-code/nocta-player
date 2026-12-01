import { deflateRawSync, inflateRawSync } from 'node:zlib'
import * as nip44 from 'nostr-tools/nip44'
import { finalizeEvent, type Event } from 'nostr-tools/pure'
import type { FriendEntry, FriendRequestEntry, LibraryData, LibraryPatch, LocalProfile, SyncStatus } from '../shared/types'
import {
  docHash,
  emptyPatch,
  listPatch,
  liveValues,
  mergeDocs,
  observeDoc,
  splitChunks,
  type SyncDoc
} from '../shared/sync'
import { activityLog, mergeActivity } from './activity'
import { applyFriendsSync, friendsSyncItems } from './friends'
import { currentPubkey, deviceId, secretKey } from './friends/identity'
import { ownProfile, replaceOwnProfile } from './friends/profile'
import { publishOwn, queryOwn, watchOwn } from './friends/relay'
import { JsonFile } from './store'

/**
 * Синхронизация устройств одного аккаунта через те же ретрансляторы, что у друзей. Каждый документ лежит
 * адресуемыми событиями 30078: оглавление и части, всё зашифровано NIP-44 самому себе. Прочитать может только
 * владелец ключа, ретранслятор видит лишь, что у ключа есть документы Nocta.
 */
const KIND = 30078
/** Документ галереи (до 18.11.2026) больше не читается и не пишется: галерею удалили. */
const DOCS = ['library', 'friends', 'profile', 'activity'] as const
type DocName = (typeof DOCS)[number]
const PREFIX = 'nocta-sync'
/** После правки: дать человеку доделать и отправить одним разом. */
const LOCAL_DELAY_MS = 8000
/** Другое устройство опубликовало: прочитать почти сразу. */
const REMOTE_DELAY_MS = 1500
/** На случай, если подписка пропустила событие. */
const PERIOD_MS = 10 * 60_000
const FIRST_DELAY_MS = 4000
/** Предел картинок в одном документе, знаков data: около 1,5 МБ, это примерно 50 частей. */
const IMAGES_MAX = 2_000_000

interface Saved {
  v: 1
  /** Номер последней правки, отправленной окну: пока окно её не сохранило, медиатека не сверяется. */
  rev: number
  docs: Partial<Record<DocName, SyncDoc>>
  /** Отпечаток документа на ретрансляторах, который уже учтён. */
  remote: Partial<Record<DocName, string>>
}

interface Hooks {
  /** Медиатека, как её последний раз сохранило окно. null: окно ещё не готово. */
  library(): LibraryData | null
  sendLibrary(patch: LibraryPatch): void
  status(status: SyncStatus): void
  /** Профиль заменён пришедшим: друзьям новый профиль, окну новое состояние. */
  profileReplaced(profile: LocalProfile): void
}

const file = new JsonFile<Saved>('sync.json')
let saved: Saved = { v: 1, rev: 0, docs: {}, remote: {} }
let hooks: Hooks | null = null
let status: SyncStatus = { on: false, state: 'idle' }
let timer: NodeJS.Timeout | null = null
let period: NodeJS.Timeout | null = null
let running: Promise<void> | null = null
let again = false
let watching: { close(): void } | null = null
let lastCreated = 0
/** Правка медиатеки, уже отправленная окну в этом запуске. */
let sentRev = 0
/** Изменения друзей приходят часто (статус пишет файл): синхронизация только если сами списки другие. */
let friendsSignature = ''

const nowSec = () => {
  // Адресуемое событие с тем же временем ретранслятор может не принять: время только растёт.
  lastCreated = Math.max(Math.floor(Date.now() / 1000), lastCreated + 1)
  return lastCreated
}

function setStatus(next: Partial<SyncStatus>): void {
  status = { ...status, ...next }
  hooks?.status(status)
}

export const syncStatus = (): SyncStatus => status

function conversation(): Uint8Array {
  return nip44.getConversationKey(secretKey(), currentPubkey()!)
}

const seal = (payload: unknown) => nip44.encrypt(JSON.stringify(payload), conversation())

function open<T>(event: Event): T | null {
  try {
    return JSON.parse(nip44.decrypt(event.content, conversation())) as T
  } catch {
    return null
  }
}

const dTag = (event: Event) => event.tags.find((t) => t[0] === 'd')?.[1] ?? ''

interface Manifest {
  h: string
  n: number
  dev: string
  at: number
}

function newestBy(events: Event[]): Map<string, Event> {
  const out = new Map<string, Event>()
  for (const e of events) {
    const d = dTag(e)
    const old = out.get(d)
    if (!old || e.created_at > old.created_at || (e.created_at === old.created_at && e.id < old.id)) out.set(d, e)
  }
  return out
}

/** Документ с ретрансляторов. doc нет, если этот отпечаток уже учтён. null: документа ещё нет нигде. */
async function fetchDoc(name: DocName): Promise<{ hash: string; doc?: SyncDoc } | null> {
  const me = currentPubkey()!
  const heads = await queryOwn({ kinds: [KIND], authors: [me], '#d': [`${PREFIX}/${name}`] })
  const head = newestBy(heads).get(`${PREFIX}/${name}`)
  const manifest = head ? open<Manifest>(head) : null
  if (!manifest || typeof manifest.h !== 'string' || !Number.isInteger(manifest.n) || manifest.n < 1 || manifest.n > 400) return null
  if (manifest.h === saved.remote[name]) return { hash: manifest.h }
  const tags = Array.from({ length: manifest.n }, (_, i) => `${PREFIX}/${name}/${i}`)
  const parts = await queryOwn({ kinds: [KIND], authors: [me], '#d': tags }, 8000)
  const pieces: string[] = []
  for (const event of parts) {
    const part = open<{ h: string; i: number; p: string }>(event)
    if (part?.h === manifest.h && Number.isInteger(part.i) && part.i >= 0 && part.i < manifest.n) pieces[part.i] = part.p
  }
  // Части приходят не одновременно: другое устройство могло ещё публиковать. Попробуем в следующий раз.
  if (pieces.filter((p) => typeof p === 'string').length !== manifest.n) throw new Error('документ на ретрансляторах ещё не целый')
  const doc = JSON.parse(inflateRawSync(Buffer.from(pieces.join(''), 'base64')).toString('utf8')) as SyncDoc
  return { hash: manifest.h, doc }
}

async function publishDoc(name: DocName, doc: SyncDoc, hash: string): Promise<void> {
  const sk = secretKey()
  const packed = deflateRawSync(Buffer.from(JSON.stringify(doc), 'utf8')).toString('base64')
  const pieces = splitChunks(packed)
  const sign = (d: string, content: string) => finalizeEvent({ kind: KIND, created_at: nowSec(), tags: [['d', d]], content }, sk)
  // Сначала части, потом оглавление: читающий не увидит оглавление без частей.
  for (const [i, p] of pieces.entries()) {
    const accepted = await publishOwn(sign(`${PREFIX}/${name}/${i}`, seal({ h: hash, i, p })))
    if (!accepted) throw new Error('ретрансляторы не приняли')
  }
  const manifest: Manifest = { h: hash, n: pieces.length, dev: deviceId(), at: Date.now() }
  if (!(await publishOwn(sign(`${PREFIX}/${name}`, seal(manifest))))) throw new Error('ретрансляторы не приняли')
}

type Items = Record<string, [string, unknown][]>

/** Что лежит на устройстве сейчас. null: сверять пока нельзя. */
function localItems(name: DocName): Items | null {
  if (name === 'library') {
    const lib = hooks?.library()
    if (!lib) return null
    const items: Items = {
      likes: lib.liked.map((t) => [t.id, t]),
      playlists: lib.playlists.map((p) => [p.id, p]),
      followed: (lib.followed ?? []).map((a) => [a.key, a]),
      disliked: (lib.disliked ?? []).map((t) => [t.id, t])
    }
    // Окно ещё не сохранило нашу прошлую правку: его данные устарели, сверка приняла бы пришедшее за удалённое.
    if ((lib.syncRev ?? 0) < saved.rev) {
      // Правку отправили в прошлом запуске, а окно закрылось раньше, чем сохранило её: отправляем заново.
      if (sentRev !== saved.rev && saved.docs.library) void sendLibraryPatch(saved.docs.library, items, saved.rev)
      return null
    }
    return items
  }
  if (name === 'friends') return friendsSyncItems()
  if (name === 'activity') {
    const days = Object.entries(activityLog().days)
    return { days }
  }
  const full = ownProfile()
  // Огромные аватар и баннер не синхронизируются: сотни событий подряд ретрансляторы не примут.
  const heavy = (full.avatar?.length ?? 0) + (full.banner?.length ?? 0) > IMAGES_MAX
  const profile = heavy ? { ...full, avatar: undefined, banner: undefined } : full
  // Пустой профиль нового устройства не должен затереть настоящий.
  const blank = !profile.name && !profile.nick && !profile.avatar && !profile.bio
  return { me: blank ? [] : [['me', profile]] }
}

/** false, если менять в окне нечего. */
function sendLibraryPatch(doc: SyncDoc, items: Items, rev: number): boolean {
  const patch = {
    liked: listPatch(doc.likes ?? {}, items.likes),
    playlists: listPatch(doc.playlists ?? {}, items.playlists),
    followed: listPatch(doc.followed ?? {}, items.followed),
    disliked: listPatch(doc.disliked ?? {}, items.disliked)
  }
  if (Object.values(patch).every(emptyPatch)) return false
  sentRev = rev
  hooks?.sendLibrary({ rev, ...patch } as LibraryPatch)
  return true
}

async function applyLocal(name: DocName, doc: SyncDoc, items: Items): Promise<void> {
  if (name === 'library') {
    if (sendLibraryPatch(doc, items, saved.rev + 1)) saved.rev++
    return
  }
  if (name === 'friends') {
    const changed = ['friends', 'incoming', 'outgoing'].some((list) => !emptyPatch(listPatch(doc[list] ?? {}, items[list] ?? [])))
    if (!changed) return
    applyFriendsSync({
      friends: liveValues(doc.friends ?? {}) as FriendEntry[],
      incoming: liveValues(doc.incoming ?? {}) as FriendRequestEntry[],
      outgoing: liveValues(doc.outgoing ?? {}) as FriendRequestEntry[]
    })
    friendsSignature = JSON.stringify(friendsSyncItems())
    return
  }
  if (name === 'activity') {
    const days: Record<string, unknown> = {}
    for (const [date, entry] of Object.entries(doc.days ?? {})) {
      if (!entry.del && entry.v) days[date] = entry.v
    }
    if (Object.keys(days).length) await mergeActivity({ days })
    return
  }
  const patch = listPatch(doc.me ?? {}, items.me ?? [])
  // Удаление профиля с другого устройства не применяется: стереть себя синхронизацией нельзя.
  if (!patch.put.length) return
  const value = patch.put[0]
  const next = await replaceOwnProfile(value as Partial<LocalProfile>)
  hooks?.profileReplaced(next)
}

async function cycle(): Promise<void> {
  if (!currentPubkey()) return
  setStatus({ state: 'busy' })
  const failed: string[] = []
  for (const name of DOCS) {
    try {
      const items = localItems(name)
      if (!items) continue
      const now = Date.now()
      let doc = observeDoc(saved.docs[name] ?? {}, items, now)
      const remote = await fetchDoc(name)
      if (remote?.doc) doc = mergeDocs(doc, remote.doc, now)
      await applyLocal(name, doc, items)
      saved.docs[name] = doc
      const hash = docHash(doc)
      if (remote?.hash !== hash) await publishDoc(name, doc, hash)
      saved.remote[name] = hash
    } catch (e) {
      failed.push(`${name}: ${(e as Error).message}`)
    }
  }
  await file.write(saved)
  setStatus(failed.length ? { state: 'error', error: failed.join('; ') } : { state: 'idle', at: Date.now(), error: undefined })
}

function run(): void {
  if (running) {
    again = true
    return
  }
  running = cycle()
    .catch(() => {})
    .finally(() => {
      running = null
      if (again) {
        again = false
        schedule(LOCAL_DELAY_MS)
      }
    })
}

function schedule(delay = LOCAL_DELAY_MS): void {
  if (!status.on) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    run()
  }, delay)
}

export function initSync(next: Hooks): void {
  hooks = next
  const stored = file.read()
  if (stored?.v === 1) saved = { ...saved, ...stored }
}

/** Аккаунт есть и ретрансляторы подключены: начать. Повторный вызов ничего не делает. */
export function startSync(): void {
  const me = currentPubkey()
  if (!me || status.on) return
  setStatus({ on: true, state: 'idle' })
  schedule(FIRST_DELAY_MS)
  period = setInterval(() => schedule(0), PERIOD_MS)
  const startedAt = Math.floor(Date.now() / 1000)
  watching = watchOwn({ kinds: [KIND], authors: [me], '#d': DOCS.map((d) => `${PREFIX}/${d}`), since: startedAt }, (event) => {
    const manifest = open<Manifest>(event)
    if (manifest && manifest.dev !== deviceId()) schedule(REMOTE_DELAY_MS)
  })
  friendsSignature = JSON.stringify(friendsSyncItems())
}

export function stopSync(): void {
  if (timer) clearTimeout(timer)
  if (period) clearInterval(period)
  timer = period = null
  watching?.close()
  watching = null
  setStatus({ on: false, state: 'idle' })
}

/** «Синхронизировать сейчас» в настройках. */
export function syncNow(): void {
  schedule(0)
}

export function libraryChanged(): void {
  schedule()
}

export function friendsChanged(): void {
  if (!status.on) return
  const signature = JSON.stringify(friendsSyncItems())
  if (signature === friendsSignature) return
  friendsSignature = signature
  schedule()
}

export const profileChanged = (): void => schedule()

/** Выход из аккаунта: журнал стирается, на новом аккаунте он был бы чужим. */
export async function forgetSync(): Promise<void> {
  stopSync()
  saved = { v: 1, rev: 0, docs: {}, remote: {} }
  await file.write(saved)
}
