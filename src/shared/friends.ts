/**
 * Режим «Друзья» без сервера. Списки выбраны замером 02.11.2026 (таблица в docs/superpowers/plans/2026-11-02-friends-p2p.md).
 * Замер шёл не из России: работу оттуда проверит пользователь.
 */
import { decode, npubEncode } from 'nostr-tools/nip19'
import { BIO_MAX, NAME_MAX, NICK_RULE, publicTrack, type Listening, type SharedTrack } from '../../server/protocol.ts'

/** Сообщение друга больше этого не разбирается: ретрансляторы и так режут события около 64 КБ. */
export const MESSAGE_MAX = 64 * 1024
/** Аватар в заявке и каталоге: картинка 64×64, а не исходник. */
const AVATAR_THUMB_MAX = 24 * 1024
/**
 * Полный профиль идёт только по прямому каналу: канал Chromium принимает сообщение до 256 КБ, ретрансляторы около 64 КБ.
 * Аватар 256 px и баннер 960 px в JPEG укладываются с запасом.
 */
export const PROFILE_MAX = 240 * 1024
const AVATAR_MAX = 80 * 1024
const BANNER_MAX = 200 * 1024
const SDP_MAX = 20_000
export const CHAT_TEXT_MAX = 2000
const ACK_MAX = 200
const ROOM_MEMBERS_MAX = 20
/** Позиция больше суток это не трек, а ошибка или подделка. */
const POSITION_MAX = 86_400
const KEY = /^[0-9a-f]{64}$/
const CANDIDATE_MAX = 1000
/** Время из будущего дальше суток это сбитые часы или подделка. */
const FUTURE_SLACK_MS = 86_400_000

/** Код друга nocta-friend:npub…:Имя или ссылка на профиль nocta://u/npub…/Имя: разбираются одинаково. */
const INVITE = /(?:nocta-friend:|nocta:\/\/u\/)([a-z0-9]+)(?::(\S*)|\/([^\s/?#]*))?/i
const ID = /^[0-9a-f]{16,64}$/
/** Номер устройства: 16 шестнадцатеричных знаков. */
const DEV = /^[0-9a-f]{16}$/
const ACCENT = /^#[0-9a-f]{6}$/i
const THUMB = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/
/** Картинку профиля друг прислал сам: только растровые data: известных форматов, без SVG и ссылок наружу. */
const image = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max && THUMB.test(v) ? v : undefined)

export interface Invite {
  pubkey: string
  name: string
}

/** Что друг знает о человеке до прямой связи: передаётся в заявке и в каталоге. */
export interface FriendCard {
  nick?: string
  name: string
  accent?: string
  /** Уменьшенный аватар `data:` до 24 КБ. */
  avatar?: string
}

/** Копии картинок профиля для друзей, JPEG. key: отпечаток исходных картинок, по которому видно устаревание. */
export interface ShareImages {
  key?: string
  thumb?: string
  avatar?: string
  banner?: string
}

/** Пределы длины data: для копий: миниатюра уходит через ретрансляторы, остальное по прямому каналу. */
export const SHARE_IMAGE_LIMITS = { thumb: 24 * 1024, avatar: 80 * 1024, banner: 200 * 1024 }

/**
 * Блоки страницы профиля. Порядок и скрытие выбирает владелец, скрытое друг не получает вовсе.
 * Галерея удалена 18.11.2026: её имя в раскладке от старых версий parseLayout отбрасывает как неизвестное.
 */
export type ProfileBlock = 'pinned' | 'likes' | 'playlists'
export const PROFILE_BLOCKS: ProfileBlock[] = ['pinned', 'likes', 'playlists']
export interface ProfileLayout {
  order: ProfileBlock[]
  hidden: ProfileBlock[]
}
export const STATUS_MAX = 80
export const PINNED_MAX = 5
export const SHELF_LIKES_MAX = 100
export const SHELF_PLAYLISTS_MAX = 30
export const PLAYLIST_TRACKS_MAX = 300
/** Ответ без прямого канала идёт через ретрансляторы: обёртка и шифрование добавляют своё, поэтому с запасом от 64 КБ. */
export const RELAY_BODY_MAX = 40 * 1024
/** Ответ по прямому каналу: предел Chromium около 256 КБ. */
export const CHANNEL_BODY_MAX = 200 * 1024

/** Плейлист в «любимом» друга: без треков, они приходят отдельным запросом. */
export interface SharedPlaylistInfo {
  id: string
  name: string
  count: number
  covers: string[]
}

/** Профиль, который друг видит на своей странице. */
export interface SharedProfile extends FriendCard {
  bio?: string
  banner?: string
  status?: string
  pinned?: SharedTrack[]
  layout?: ProfileLayout
}

/**
 * join, leave и add шлёт участник ведущему; state, end, kick, deny и host ведущий участникам;
 * invite друг другу: «заходи в комнату», с кодом.
 */
export type RoomOp = 'join' | 'leave' | 'state' | 'end' | 'host' | 'add' | 'kick' | 'deny' | 'invite'
const ROOM_OPS: RoomOp[] = ['join', 'leave', 'state', 'end', 'host', 'add', 'kick', 'deny', 'invite']
export const ROOM_QUEUE_MAX = 10
export const ROOM_NAME_MAX = 40

export interface RoomState {
  track: SharedTrack | null
  position: number
  playing: boolean
  /** Следующие треки очереди ведущего: участники видят, что будет дальше. */
  queue?: SharedTrack[]
}

/** Участник комнаты для списка: только имя и цвет, аватар не влезает в сообщение ретранслятора на 20 человек. */
export interface RoomMember {
  pubkey: string
  name: string
  accent?: string
}

/** Правила комнаты: их меняет ведущий, участники видят. */
export interface RoomOptions {
  name: string
  /** Участники могут ставить треки в очередь. */
  allowAdd: boolean
  /** Новых не пускать. */
  locked: boolean
}

export interface IceCandidate {
  candidate: string
  sdpMid?: string | null
  sdpMLineIndex?: number | null
}

interface Envelope {
  /** Повтор того же сообщения (по каналу и через ретранслятор) отсекается по нему. */
  id: string
  at: number
}

export type FriendMessage = Envelope &
  (
    | { t: 'request'; card: FriendCard }
    | { t: 'accept'; card: FriendCard }
    | { t: 'remove' }
    /** «Я в сети»: звонящий по нему сразу открывает прямой канал. dev: какое устройство человека это сказало. */
    | { t: 'hello'; dev?: string }
    /** Полный профиль по прямому каналу или облегчённый (без баннера, с маленьким аватаром) через ретрансляторы. */
    | { t: 'profile'; profile: SharedProfile }
    /** Сообщение в переписке: текст, пересланный трек или оба. */
    | { t: 'chat'; text?: string; track?: SharedTrack }
    /** Подтверждение: эти сообщения дошли. */
    | { t: 'ack'; ids: string[] }
    /** Что слушает друг. listening: null, если он не играет или скрыл трек. room: он ведёт совместное прослушивание. */
    | { t: 'presence'; online: boolean; listening: Listening | null; room?: string }
    /**
     * Совместное прослушивание. join и leave шлёт участник ведущему, state и end ведущий участникам,
     * host передаёт ведущего вместе со списком участников.
     */
    | {
        t: 'room'
        op: RoomOp
        room: string
        state?: RoomState
        members?: RoomMember[]
        /** join: кто входит. */
        card?: RoomMember
        /** add: трек в очередь комнаты. */
        track?: SharedTrack
        options?: RoomOptions
        /** invite: код комнаты. */
        code?: string
        /** deny и kick: почему. */
        reason?: 'locked' | 'banned' | 'full' | 'kicked'
      }
    /** dev: устройство звонящего, to: устройство, которому ответ. Остальные устройства того же человека его не берут. */
    | { t: 'signal'; kind: 'offer' | 'answer'; sdp: string; dev?: string; to?: string }
    | { t: 'signal'; kind: 'candidate'; candidate: IceCandidate }
    /** Просьба прислать «любимое». null в ответе значит, что владелец его скрыл. */
    | { t: 'shelf-get' }
    | { t: 'shelf'; likes: SharedTrack[] | null; playlists: SharedPlaylistInfo[] | null }
    | { t: 'playlist-get'; pid: string }
    | { t: 'playlist'; pid: string; name: string; tracks: SharedTrack[] | null }
    /** Ключ аккаунта новому устройству: уходит только временному ключу, который оно показало кодом. */
    | { t: 'account'; key: string; name: string }
  )

/**
 * Человек, которому ушла наша заявка, пишет нам только если уже считает нас другом. Поэтому любое его сообщение,
 * кроме встречной заявки и удаления, значит «принято», даже если само «принято» потерялось или пришло раньше,
 * чем заявка записалась у нас.
 */
export const answeredRequest = (t: FriendMessage['t']): boolean => t !== 'request' && t !== 'remove'

/** Сообщение без конверта: id и время ставит отправка. Omit над объединением нужно распределять по вариантам. */
export type FriendMessageBody = FriendMessage extends infer M ? (M extends unknown ? Omit<M, 'id' | 'at'> : never) : never

const clip = (value: string, max: number) => [...value.trim()].slice(0, max).join('')

/** Имя в коде остаётся читаемым: код пересылают в мессенджерах. Пробел разорвал бы код, поэтому он подчёркивание. */
export function inviteCode(pubkey: string, name: string): string {
  return `nocta-friend:${npubEncode(pubkey)}:${clip(name, NAME_MAX).replace(/\s+/g, '_')}`
}

/** Ссылка на профиль: по щелчку открывает Nocta и предлагает добавить в друзья. Имя в процентах, чтобы ссылка не рвалась. */
export function profileLink(pubkey: string, name: string): string {
  const tail = clip(name, NAME_MAX).replace(/\s+/g, '_')
  return `nocta://u/${npubEncode(pubkey)}${tail ? `/${encodeURIComponent(tail)}` : ''}`
}

/** Ссылка ли это на профиль Nocta: такие приходят из системы, когда по ним щёлкают. */
export const isProfileLink = (text: string): boolean => /^nocta:\/\/u\/npub1[a-z0-9]+/i.test(text.trim())

function decodeName(raw: string): string {
  let name = raw
  // Первые коды записывали имя через проценты.
  if (/%[0-9a-f]{2}/i.test(name)) {
    try {
      name = decodeURIComponent(name)
    } catch {
      return ''
    }
  }
  return clip(name.replace(/_/g, ' '), NAME_MAX)
}

/** Код ищется во всём вставленном тексте: его часто пересылают вместе с подписью. */
export function parseInvite(text: string, own?: string): Invite {
  const match = text.match(INVITE)
  if (!match) throw new Error('Код друга не найден. Он начинается с nocta-friend:')
  // Закрытый ключ не повторяется в ошибке: сообщение могут переслать или показать на экране.
  if (match[1].toLowerCase().startsWith('nsec')) throw new Error('Это закрытый ключ, а не код друга. Никому его не отправляйте.')
  let pubkey: string
  try {
    const decoded = decode(match[1].toLowerCase())
    if (decoded.type !== 'npub') throw new Error()
    pubkey = decoded.data
  } catch {
    throw new Error('Код друга повреждён. Попросите друга скопировать его заново.')
  }
  if (own && pubkey === own) throw new Error('Это ваш собственный код. Отправьте его другу, а сюда вставьте его код.')
  return { pubkey, name: decodeName(match[2] ?? match[3] ?? '') }
}

export function newMessageId(): string {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null)

export function parseCard(raw: unknown): FriendCard | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  if (typeof c.name !== 'string') return null
  const card: FriendCard = { name: clip(c.name, NAME_MAX) }
  if (typeof c.nick === 'string' && NICK_RULE.test(c.nick)) card.nick = c.nick
  if (typeof c.accent === 'string' && ACCENT.test(c.accent)) card.accent = c.accent
  if (typeof c.avatar === 'string' && c.avatar.length <= AVATAR_THUMB_MAX && THUMB.test(c.avatar)) card.avatar = c.avatar
  return card
}

const PLAYLIST_ID = /^[\w-]{1,64}$/
const BIG_MESSAGES = new Set(['profile', 'shelf', 'playlist'])

function tracks(raw: unknown, max: number): SharedTrack[] {
  if (!Array.isArray(raw)) return []
  const out: SharedTrack[] = []
  for (const item of raw.slice(0, max * 2)) {
    const track = publicTrack(item)
    if (track) out.push(track)
    if (out.length >= max) break
  }
  return out
}

export function parseLayout(raw: unknown): ProfileLayout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const known = (list: unknown) => [...new Set(Array.isArray(list) ? list : [])].filter((x): x is ProfileBlock => PROFILE_BLOCKS.includes(x as ProfileBlock))
  const order = known(r.order)
  return { order: [...order, ...PROFILE_BLOCKS.filter((b) => !order.includes(b))], hidden: known(r.hidden) }
}

function parsePlaylistInfo(raw: unknown): SharedPlaylistInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  if (typeof p.id !== 'string' || !PLAYLIST_ID.test(p.id) || typeof p.name !== 'string') return null
  const count = Number.isInteger(p.count) && (p.count as number) >= 0 ? (p.count as number) : 0
  const covers = (Array.isArray(p.covers) ? p.covers : []).filter((c): c is string => typeof c === 'string' && c.length <= 500 && c.startsWith('https://')).slice(0, 4)
  return { id: p.id, name: clip(p.name, 100) || 'Плейлист', count, covers }
}

/**
 * Сообщение укорачивается, пока не влезет в предел: сначала обложки плейлистов, потом списки вдвое.
 * Нужно для ответа через ретрансляторы, когда прямого канала нет.
 */
export function fitToSize<T extends { likes?: unknown[] | null; playlists?: SharedPlaylistInfo[] | null; tracks?: unknown[] | null }>(body: T, max: number): T {
  let out = body
  const fits = () => JSON.stringify(out).length <= max
  if (!fits() && out.playlists?.some((p) => p.covers.length)) out = { ...out, playlists: out.playlists.map((p) => ({ ...p, covers: [] })) }
  while (!fits()) {
    const lists = (['likes', 'tracks', 'playlists'] as const).filter((k) => (out[k]?.length ?? 0) > 0)
    if (!lists.length) break
    const longest = lists.reduce((a, b) => (out[a]!.length >= out[b]!.length ? a : b))
    out = { ...out, [longest]: out[longest]!.slice(0, Math.floor(out[longest]!.length / 2)) }
  }
  return out
}

function parseProfile(raw: unknown): SharedProfile | null {
  const card = parseCard(raw)
  if (!card) return null
  const p = raw as Record<string, unknown>
  const profile: SharedProfile = { ...card }
  delete profile.avatar
  const avatar = image(p.avatar, AVATAR_MAX)
  if (avatar) profile.avatar = avatar
  if (typeof p.bio === 'string' && p.bio.trim()) profile.bio = clip(p.bio, BIO_MAX)
  const banner = image(p.banner, BANNER_MAX)
  if (banner) profile.banner = banner
  if (typeof p.status === 'string' && p.status.trim()) profile.status = clip(p.status, STATUS_MAX)
  const pinned = tracks(p.pinned, PINNED_MAX)
  if (pinned.length) profile.pinned = pinned
  if (p.layout !== undefined) profile.layout = parseLayout(p.layout)
  return profile
}

function parseMember(raw: unknown): RoomMember | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.pubkey !== 'string' || !KEY.test(r.pubkey)) return null
  const member: RoomMember = { pubkey: r.pubkey, name: typeof r.name === 'string' ? clip(r.name, NAME_MAX) : '' }
  if (typeof r.accent === 'string' && ACCENT.test(r.accent)) member.accent = r.accent
  return member
}

function parseCandidate(raw: unknown): IceCandidate | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  const candidate = text(c.candidate, CANDIDATE_MAX)
  if (candidate === null) return null
  const out: IceCandidate = { candidate }
  if (c.sdpMid === null || typeof c.sdpMid === 'string') out.sdpMid = c.sdpMid as string | null
  if (c.sdpMLineIndex === null || Number.isInteger(c.sdpMLineIndex)) out.sdpMLineIndex = c.sdpMLineIndex as number | null
  return out
}

function size(raw: unknown): number {
  try {
    return JSON.stringify(raw)?.length ?? Infinity
  } catch {
    return Infinity
  }
}

/** Сообщение пришло от другого человека или через чужой ретранслятор: дальше идут только известные поля. */
export function parseFriendMessage(raw: unknown): FriendMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  if (size(raw) > (BIG_MESSAGES.has(String(m.t)) ? PROFILE_MAX : MESSAGE_MAX)) return null
  if (typeof m.id !== 'string' || !ID.test(m.id)) return null
  if (typeof m.at !== 'number' || !Number.isFinite(m.at) || m.at <= 0 || m.at > Date.now() + FUTURE_SLACK_MS) return null
  const env: Envelope = { id: m.id, at: m.at }
  switch (m.t) {
    case 'request':
    case 'accept': {
      const card = parseCard(m.card)
      return card ? { ...env, t: m.t, card } : null
    }
    case 'remove':
      return { ...env, t: m.t }
    case 'hello':
      return { ...env, t: 'hello', ...(typeof m.dev === 'string' && DEV.test(m.dev) ? { dev: m.dev } : {}) }
    case 'account':
      if (typeof m.key !== 'string' || !KEY.test(m.key)) return null
      return { ...env, t: 'account', key: m.key, name: typeof m.name === 'string' ? clip(m.name, NAME_MAX) : '' }
    case 'chat': {
      const body = typeof m.text === 'string' ? m.text.trim() : ''
      if ([...body].length > CHAT_TEXT_MAX) return null
      const track = m.track === undefined ? null : publicTrack(m.track)
      if (!body && !track) return null
      return { ...env, t: 'chat', ...(body ? { text: body } : {}), ...(track ? { track } : {}) }
    }
    case 'ack': {
      const ids = Array.isArray(m.ids) ? m.ids.slice(0, ACK_MAX).filter((x): x is string => typeof x === 'string' && ID.test(x)) : []
      return ids.length ? { ...env, t: 'ack', ids } : null
    }
    case 'profile': {
      const profile = parseProfile(m.profile)
      return profile ? { ...env, t: 'profile', profile } : null
    }
    case 'presence': {
      if (typeof m.online !== 'boolean') return null
      const raw = m.listening as Record<string, unknown> | null | undefined
      // publicTrack отбрасывает путь к файлу и проверяет идентификаторы: трек приходит от другого человека.
      const listening = raw && typeof raw === 'object' ? { track: publicTrack(raw.track), playing: raw.playing === true } : null
      const room = typeof m.room === 'string' && ID.test(m.room) ? m.room : undefined
      return { ...env, t: 'presence', online: m.online, listening, ...(room ? { room } : {}) }
    }
    case 'room': {
      if (!ROOM_OPS.includes(m.op as RoomOp) || typeof m.room !== 'string' || !ID.test(m.room)) return null
      const out: Extract<FriendMessage, { t: 'room' }> = { ...env, t: 'room', op: m.op as RoomOp, room: m.room }
      if (m.state !== undefined) {
        const st = m.state as Record<string, unknown> | null
        const position = st?.position
        if (!st || typeof position !== 'number' || !Number.isFinite(position) || position < 0 || position > POSITION_MAX) return null
        out.state = { track: st.track === null ? null : publicTrack(st.track), position, playing: st.playing === true }
        const queue = tracks(st.queue, ROOM_QUEUE_MAX)
        if (queue.length) out.state.queue = queue
      }
      if (Array.isArray(m.members)) out.members = m.members.flatMap((x) => parseMember(x) ?? []).slice(0, ROOM_MEMBERS_MAX)
      const card = parseMember(m.card)
      if (card) out.card = card
      if (m.track !== undefined) {
        const track = publicTrack(m.track)
        if (track) out.track = track
      }
      const o = m.options as Record<string, unknown> | undefined
      if (o && typeof o === 'object') {
        out.options = { name: typeof o.name === 'string' ? clip(o.name, ROOM_NAME_MAX) : '', allowAdd: o.allowAdd === true, locked: o.locked === true }
      }
      if (typeof m.code === 'string' && /^[0-9A-Z]{10}$/.test(m.code)) out.code = m.code
      if (m.reason === 'locked' || m.reason === 'banned' || m.reason === 'full' || m.reason === 'kicked') out.reason = m.reason
      return out
    }
    case 'signal': {
      if (m.kind === 'offer' || m.kind === 'answer') {
        const sdp = text(m.sdp, SDP_MAX)
        if (!sdp) return null
        const dev = typeof m.dev === 'string' && DEV.test(m.dev) ? { dev: m.dev } : {}
        const to = typeof m.to === 'string' && DEV.test(m.to) ? { to: m.to } : {}
        return { ...env, t: 'signal', kind: m.kind, sdp, ...dev, ...to }
      }
      if (m.kind === 'candidate') {
        const candidate = parseCandidate(m.candidate)
        return candidate ? { ...env, t: 'signal', kind: 'candidate', candidate } : null
      }
      return null
    }
    case 'shelf-get':
      return { ...env, t: 'shelf-get' }
    case 'shelf': {
      const likes = m.likes === null ? null : tracks(m.likes, SHELF_LIKES_MAX)
      const playlists = m.playlists === null ? null : (Array.isArray(m.playlists) ? m.playlists : []).slice(0, SHELF_PLAYLISTS_MAX).flatMap((p) => parsePlaylistInfo(p) ?? [])
      return { ...env, t: 'shelf', likes, playlists }
    }
    case 'playlist-get':
      return typeof m.pid === 'string' && PLAYLIST_ID.test(m.pid) ? { ...env, t: 'playlist-get', pid: m.pid } : null
    case 'playlist': {
      if (typeof m.pid !== 'string' || !PLAYLIST_ID.test(m.pid)) return null
      const name = typeof m.name === 'string' ? clip(m.name, 100) : ''
      return { ...env, t: 'playlist', pid: m.pid, name: name || 'Плейлист', tracks: m.tracks === null ? null : tracks(m.tracks, PLAYLIST_TRACKS_MAX) }
    }
    default:
      return null
  }
}

/**
 * Принимают и пересылают эфемерные (21059) и хранимые (1059) обёртки и запись каталога (30078), отдают хранимое
 * подключившимся позже. Хостинги разные, чтобы блокировка одного не отрезала всех. Подключаться сразу к десяткам
 * нельзя: при одновременных подключениях к 20 ретрансляторам через VPN отвалились все.
 */
export const RELAYS = [
  'wss://nostr-pub.wellorder.net',
  'wss://offchain.pub',
  'wss://nostr.bitcoiner.social',
  'wss://nostr.oxtr.dev',
  'wss://nostr.sathoarder.com',
  'wss://relay.primal.net'
]

/** Хранимое не держит, но эфемерные обёртки и каталог пересылает: годится для статуса и поиска. */
export const EPHEMERAL_RELAYS = [...RELAYS, 'wss://relay.damus.io']

/** Отвечают из Chromium. Российские первыми: внутри страны путь короче и не зависит от зарубежных хостингов. */
export const STUN_SERVERS = [
  'stun:stun.sipnet.ru:3478',
  'stun:stun.zadarma.com:3478',
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
  'stun:stun.cloudflare.com:3478'
]
