import {
  answeredRequest,
  CHANNEL_BODY_MAX,
  fitToSize,
  inviteCode,
  profileLink,
  newMessageId,
  parseFriendMessage,
  parseInvite,
  PLAYLIST_TRACKS_MAX,
  RELAY_BODY_MAX,
  SHELF_LIKES_MAX,
  SHELF_PLAYLISTS_MAX,
  type FriendCard,
  type ShareImages,
  type FriendMessage,
  type FriendMessageBody,
  type SharedPlaylistInfo
} from '../../shared/friends'
import { ONLINE_WINDOW_MS, publicTrack, type ImageKind, type Listening, type SharedTrack } from '../../../server/protocol'
import type { ChatSummary, FriendEntry, FriendRequestEntry, FriendShelf, FriendsState, FriendView, LocalProfile, PeopleResult, PlaybackState, Playlist, Track } from '../../shared/types'
import { addMessage, markDelivered, setStatus, unread, type ChatMessage, type ChatThread } from './chat'
import { DIRECTORY_KIND, DIRECTORY_TAG, directoryEvent, matchDirectory, parseDirectory, type DirectoryEntry } from './directory'
import { SourceError } from '../net'
import { JsonFile } from '../store'
import { currentPubkey, deviceId, ensureIdentity, identityPersistent, secretKey } from './identity'
import { blockHidden, cardThumb, imagesKey, ownProfile, setOwnImage, setShareImages, shareProfile, updateOwnProfile } from './profile'
import { publishPublic, queryPublic, relaysOnline, sendViaRelays, startMailbox, type Delivery } from './relay'
import { SeenIds } from './wire'

interface Saved {
  friends: FriendEntry[]
  incoming: FriendRequestEntry[]
  outgoing: FriendRequestEntry[]
  /** Обработанные сообщения: хранимое ретранслятор отдаёт снова после каждого перезапуска. */
  seen: string[]
  /**
   * 2: отброшенное от «не друга» больше не помечается обработанным. В файлах без версии там могут лежать
   * сообщения друга, принявшего заявку, которое потерялось, поэтому при первом запуске список сбрасывается.
   */
  v?: number
}

const SAVED_VERSION = 2

const RELAY_CHECK_MS = 10_000
/** Статус уходит не чаще: быстрое листание треков не должно превращаться в поток сообщений. */
const PRESENCE_GAP_MS = 5000
/** «Я в сети» повторяется, пока программа открыта. Друг без вестей ONLINE_WINDOW_MS считается вышедшим. */
const HEARTBEAT_MS = 30_000
/** Запись каталога обновляется и без правок профиля: ретрансляторы со временем чистят старое. */
const DIRECTORY_REFRESH_MS = 24 * 3_600_000
/** Каталог в поиске живёт 15 секунд: человек печатает ник по буквам, а ретрансляторы опрашивать каждый раз незачем. */
const DIRECTORY_CACHE_MS = 15_000
const SEARCH_LIMIT = 30
/** Подтверждения копятся немного и уходят пачкой: пришедшая разом история не превращается в поток ответов. */
const ACK_DELAY_MS = 1500
/** Проверка запасного пути: прямые каналы не открываются, всё идёт через ретрансляторы. */
const RELAY_ONLY = process.env.NOCTA_FRIENDS_RELAY_ONLY === '1'

const file = new JsonFile<Saved>('friends.json')
let data: Saved = { friends: [], incoming: [], outgoing: [], seen: [] }
let seen = new SeenIds([])
let started = false
let lastRelays = ''
/** С кем открыт прямой канал: окно сообщает о каждом открытии и закрытии. */
const channels = new Set<string>()
/** К какому устройству друга открыт канал: «я в сети» другого его устройства канал не рвёт. */
const channelDevice = new Map<string, string>()
/** Устройства друга, подававшие голос недавно: если их несколько, эфемерное идёт и через ретрансляторы. */
const devicesSeen = new Map<string, Map<string, number>>()
/** Участники своей комнаты, в том числе не друзья: им можно слать сообщения комнаты. */
let roomPeers = new Set<string>()
/** Что известно о друзьях прямо сейчас. На диск не пишется: после перезапуска все сначала «не в сети». */
const live = new Map<string, { at: number; online: boolean; listening: Listening | null; via: 'direct' | 'relay'; room?: string }>()
/** Своя комната совместного прослушивания: её id уходит в статусе, по нему друзья присоединяются. */
let myRoom: string | null = null
let playback: PlaybackState = { playing: false }
let lastPresence = 0
let presenceTimer: NodeJS.Timeout | null = null
let lastOnlineSignature = ''
let directory: { at: number; entries: DirectoryEntry[] } | null = null
/** Переписка только на этом компьютере. */
const chatFile = new JsonFile<Record<string, ChatThread>>('friends-chat.json')
let chats: Record<string, ChatThread> = {}
const chatStamps = new Map<string, number>()
const pendingAcks = new Map<string, Set<string>>()
let ackTimer: NodeJS.Timeout | null = null

interface Hooks {
  notify(state: FriendsState): void
  /** Событие в окно: сигналы WebRTC и сообщения для прямого канала. */
  toWindow(channel: string, payload: unknown): void
  /** Настройка приватности «Принимать заявки в друзья». */
  acceptRequests(): boolean
  /** Приватный режим или скрытый статус: ни «я в сети», ни статуса никому не уходит. */
  hidden(): boolean
  /** Показывать ли друзьям, что играет. */
  shareListening(): boolean
  /** Публиковать запись каталога для поиска по нику. */
  searchable(): boolean
  /** Своё «любимое» с учётом приватности: null значит, что блок скрыт. */
  shelf(): { likes: Track[] | null; playlists: Playlist[] | null }
  /** Пришло новое сообщение: уведомление, если окно не на виду. */
  incoming(pubkey: string, name: string, text: string): void
  /** Списки друзей или заявок сохранены: синхронизация проверит, не изменились ли они. */
  changed?(): void
}
let hooks: Hooks = {
  notify: () => {},
  toWindow: () => {},
  acceptRequests: () => true,
  hidden: () => false,
  shareListening: () => true,
  searchable: () => true,
  shelf: () => ({ likes: null, playlists: null }),
  incoming: () => {}
}

/** «Любимое» друзей держится только в памяти: оно меняется, а ответ приходит за секунды. */
const shelves = new Map<string, FriendShelf>()
const PLAYLIST_WAIT_MS = 15_000
const playlistWaits = new Map<string, (value: { name: string; tracks: SharedTrack[] | null }) => void>()

function view(f: FriendEntry): FriendView {
  const now = live.get(f.pubkey)
  const online = Boolean(now?.online && Date.now() - now.at < ONLINE_WINDOW_MS)
  return { ...f, online, listening: online ? (now?.listening ?? null) : null, via: now?.via, room: online ? now?.room : undefined }
}

export function friendsState(): FriendsState {
  const pubkey = currentPubkey()
  const card = myCard()
  return {
    enabled: Boolean(pubkey),
    me: pubkey,
    direct: !RELAY_ONLY,
    connected: [...channels],
    persistent: pubkey ? identityPersistent() : true,
    code: pubkey ? inviteCode(pubkey, card.name || card.nick || '') : null,
    link: pubkey ? profileLink(pubkey, card.name || card.nick || '') : null,
    imagesKey: imagesKey(),
    friends: data.friends.map(view),
    chats: chatSummaries(),
    incoming: data.incoming,
    outgoing: data.outgoing,
    relays: relaysOnline()
  }
}

function persist(): void {
  data.seen = seen.list()
  data.v = SAVED_VERSION
  void file.write(data)
  hooks.notify(friendsState())
  hooks.changed?.()
}

let cardCache: { source: LocalProfile; thumb?: string; card: FriendCard } | null = null

/** То, что друг увидит в заявке, до прямой связи. Аватар уменьшается до 64×64: заявка идёт через ретрансляторы. */
function myCard(): FriendCard {
  const profile = ownProfile()
  const avatar = cardThumb()
  if (cardCache?.source === profile && cardCache.thumb === avatar) return cardCache.card
  const card: FriendCard = { name: profile.name }
  if (profile.nick) card.nick = profile.nick
  if (profile.accent) card.accent = profile.accent
  if (avatar) card.avatar = avatar
  cardCache = { source: profile, thumb: avatar, card }
  return card
}

function message(body: FriendMessageBody): FriendMessage {
  return { id: newMessageId(), at: Date.now(), ...body } as FriendMessage
}

function chatSummaries(): Record<string, ChatSummary> {
  return Object.fromEntries(
    Object.entries(chats).map(([pubkey, thread]) => {
      const last = thread.messages.at(-1)
      const text = last ? last.text || (last.track ? `♪ ${last.track.artist ? `${last.track.artist} — ` : ''}${last.track.title}` : '') : ''
      return [pubkey, { unread: unread(thread), stamp: chatStamps.get(pubkey) ?? 0, last: last && { mine: last.mine, at: last.at, text } }]
    })
  )
}

function chatChanged(pubkey: string): void {
  chatStamps.set(pubkey, (chatStamps.get(pubkey) ?? 0) + 1)
  void chatFile.write(chats)
  hooks.notify(friendsState())
}

function queueAck(to: string, id: string): void {
  const set = pendingAcks.get(to) ?? new Set<string>()
  set.add(id)
  pendingAcks.set(to, set)
  ackTimer ??= setTimeout(() => {
    ackTimer = null
    for (const [pubkey, ids] of pendingAcks) void sendToFriend(pubkey, { t: 'ack', ids: [...ids] }, 'stored').catch(() => {})
    pendingAcks.clear()
  }, ACK_DELAY_MS)
}

/**
 * По прямому каналу, если он открыт. Хранимое уходит на ретрансляторы всегда: канал может закрыться
 * в момент отправки, а получатель отсечёт повтор по id. Эфемерное без канала идёт через ретрансляторы.
 */
async function sendToFriend(to: string, body: FriendMessageBody, delivery: Delivery): Promise<boolean> {
  return sendMessage(to, message(body), delivery)
}

/** Готовое сообщение с постоянным id: повтор переписки уходит с тем же id, и друг не получит его дважды. */
async function sendMessage(to: string, m: FriendMessage, delivery: Delivery): Promise<boolean> {
  const direct = channels.has(to)
  if (direct) hooks.toWindow('friends-send', { to, data: JSON.stringify(m) })
  // Канал ведёт к одному устройству друга. Если их в сети несколько, остальные получат через ретрансляторы.
  if (delivery === 'stored' || !direct || deviceCount(to) > 1) return sendViaRelays(to, m, delivery)
  return true
}

function deviceCount(pubkey: string): number {
  const seen = devicesSeen.get(pubkey)
  if (!seen) return 1
  const now = Date.now()
  let count = 0
  for (const [dev, at] of seen) {
    if (now - at < ONLINE_WINDOW_MS) count++
    else seen.delete(dev)
  }
  return Math.max(1, count)
}

function sawDevice(pubkey: string, dev: string | undefined): void {
  if (!dev) return
  const seen = devicesSeen.get(pubkey) ?? new Map<string, number>()
  seen.set(dev, Date.now())
  devicesSeen.set(pubkey, seen)
}

async function deliver(to: string, body: FriendMessageBody, delivery: Delivery = 'stored'): Promise<void> {
  if (!(await sendToFriend(to, body, delivery))) {
    throw new SourceError('Нет связи с ретрансляторами. Проверьте интернет и попробуйте ещё раз.')
  }
}

/** Полный профиль только по открытому каналу, иначе облегчённый хранимой обёрткой: друг получит его и позже. */
function sendProfile(to: string): void {
  if (channels.has(to)) {
    const m = message({ t: 'profile', profile: shareProfile(true) })
    hooks.toWindow('friends-send', { to, data: JSON.stringify(m) })
  } else {
    void sendViaRelays(to, message({ t: 'profile', profile: shareProfile(false) }), 'stored').catch(() => {})
  }
}

/** Открытая запись для поиска по нику. Скрытый человек публикует пустую: она заменяет прежнюю. */
function publishDirectory(): void {
  if (!started) return
  void publishPublic(directoryEvent(hooks.searchable() ? myCard() : null, secretKey())).catch(() => {})
}

function hello(to: string): void {
  if (hooks.hidden()) return
  void sendToFriend(to, { t: 'hello', dev: deviceId() }, 'ephemeral').catch(() => {})
}

function myListening(): Listening | null {
  if (!hooks.shareListening() || !playback.track) return null
  return { track: publicTrack(playback.track), playing: playback.playing }
}

/** online: false уходит и в скрытом режиме: это последнее, что друзья должны узнать, прежде чем мы исчезнем. */
function broadcastPresence(online = true, to = data.friends.map((f) => f.pubkey)): void {
  if (online && hooks.hidden()) return
  lastPresence = Date.now()
  const body = { t: 'presence' as const, online, listening: online ? myListening() : null, ...(online && myRoom ? { room: myRoom } : {}) }
  for (const pubkey of to) void sendToFriend(pubkey, body, 'ephemeral').catch(() => {})
}

/** Друг подал весть: он в сети. Статус обновляет и трек, «я в сети» только время. */
function heard(from: string, via: 'direct' | 'relay', presence?: { online: boolean; listening: Listening | null; room?: string }): void {
  const before = live.get(from)
  live.set(from, {
    at: Date.now(),
    online: presence ? presence.online : true,
    listening: presence ? presence.listening : (before?.listening ?? null),
    via,
    room: presence ? presence.room : before?.room
  })
  const entry = data.friends.find((f) => f.pubkey === from)
  if (entry) entry.lastSeen = Date.now()
}

const isFriend = (pubkey: string) => data.friends.some((f) => f.pubkey === pubkey)
const without = <T extends { pubkey: string }>(list: T[], pubkey: string) => list.filter((x) => x.pubkey !== pubkey)

function becomeFriends(pubkey: string, card: FriendCard): void {
  const existing = data.friends.find((f) => f.pubkey === pubkey)
  // Новому другу сразу «я в сети» и профиль: звонящий из двоих откроет прямой канал, не дожидаясь перезапуска.
  if (!existing) {
    setTimeout(() => {
      hello(pubkey)
      sendProfile(pubkey)
    }, 0)
  }
  data.friends = [...without(data.friends, pubkey), { pubkey, card, since: existing?.since ?? Date.now() }]
  data.incoming = without(data.incoming, pubkey)
  data.outgoing = without(data.outgoing, pubkey)
}

function onRequest(from: string, card: FriendCard): void {
  // Друг мог переустановить Nocta и прислать заявку заново: ответ «принято» возвращает связь без вопросов.
  if (isFriend(from) || data.outgoing.some((r) => r.pubkey === from)) {
    becomeFriends(from, card)
    void deliver(from, { t: 'accept', card: myCard() }).catch(() => {})
    return
  }
  if (!hooks.acceptRequests()) return
  data.incoming = [...without(data.incoming, from), { pubkey: from, card, at: Date.now() }]
}

/** «Принято» без нашей заявки ничего не делает: иначе любой мог бы записаться в друзья сам. */
function onAccept(from: string, card: FriendCard): void {
  if (isFriend(from) || data.outgoing.some((r) => r.pubkey === from)) becomeFriends(from, card)
}

/** Большой ответ: по каналу целиком, без канала через ретрансляторы, урезанный под их предел. */
function sendBig(to: string, body: FriendMessageBody & { likes?: unknown[] | null; playlists?: SharedPlaylistInfo[] | null; tracks?: unknown[] | null }): void {
  const fitted = fitToSize(body, channels.has(to) ? CHANNEL_BODY_MAX : RELAY_BODY_MAX)
  void sendToFriend(to, fitted as FriendMessageBody, 'ephemeral').catch(() => {})
}

const coversOf = (tracks: Track[]) => [...new Set(tracks.map((t) => t.cover).filter((c): c is string => Boolean(c?.startsWith('https://'))))].slice(0, 4)

function replyShelf(to: string): void {
  const own = hooks.shelf()
  const likes = own.likes && !blockHidden('likes') ? own.likes.slice(0, SHELF_LIKES_MAX).flatMap((t) => publicTrack(t) ?? []) : null
  const playlists =
    own.playlists && !blockHidden('playlists')
      ? own.playlists.slice(0, SHELF_PLAYLISTS_MAX).map((p) => ({ id: p.id, name: p.name, count: p.tracks.length, covers: coversOf(p.tracks) }))
      : null
  sendBig(to, { t: 'shelf', likes, playlists })
}

function replyPlaylist(to: string, pid: string): void {
  const playlist = blockHidden('playlists') ? undefined : hooks.shelf().playlists?.find((p) => p.id === pid)
  const tracks = playlist ? playlist.tracks.slice(0, PLAYLIST_TRACKS_MAX).flatMap((t) => publicTrack(t) ?? []) : null
  sendBig(to, { t: 'playlist', pid, name: playlist?.name ?? 'Плейлист', tracks })
}

function shelfOf(pubkey: string): FriendShelf {
  return shelves.get(pubkey) ?? { likes: null, playlists: null, at: 0 }
}

function receive(from: string, m: FriendMessage, via: 'direct' | 'relay' = 'relay'): void {
  if (!seen.add(m.id)) return
  // Друг принял нашу заявку, пока она ещё уходила на ретрансляторы, или его «принято» потерялось.
  // Он уже пишет нам как другу: это и есть ответ.
  const asked = !isFriend(from) && answeredRequest(m.t) ? data.outgoing.find((r) => r.pubkey === from) : undefined
  if (asked) {
    becomeFriends(from, m.t === 'accept' ? m.card : asked.card)
    persist()
  }
  // Отброшенное от «не друга» не помечается обработанным: если дружба появится позже,
  // сохранённое на ретрансляторах сообщение примется при следующем чтении ящика.
  const ignore = () => seen.forget(m.id)
  if (m.t === 'account') return
  if (m.t === 'room') {
    // Комната живёт в окне, рядом с плеером. Войти по коду может и не друг: окно пускает только к своей комнате
    // и только того, кто знает её id. Приглашение принимается лишь от друга.
    if (m.op === 'invite' ? isFriend(from) : true) hooks.toWindow('friends-room', { from, via, message: m })
    return
  }
  if (m.t === 'chat') {
    if (!isFriend(from)) return ignore()
    const fresh = !chats[from]?.messages.some((x) => x.id === m.id)
    chats[from] = addMessage(chats[from], { id: m.id, mine: false, at: m.at, got: Date.now(), text: m.text, track: m.track })
    queueAck(from, m.id)
    chatChanged(from)
    // Старое из ящика после перезапуска не повод для уведомления: только свежее, не старше 10 минут.
    if (fresh && Date.now() - m.at < 10 * 60_000) {
      const card = data.friends.find((f) => f.pubkey === from)?.card
      const text = m.text || (m.track ? `♪ ${m.track.artist ? `${m.track.artist} — ` : ''}${m.track.title}` : '')
      hooks.incoming(from, card?.name || card?.nick || 'Друг', text)
    }
    return
  }
  if (m.t === 'shelf-get' || m.t === 'shelf' || m.t === 'playlist-get' || m.t === 'playlist') {
    if (!isFriend(from)) return ignore()
    if (m.t === 'shelf-get') replyShelf(from)
    else if (m.t === 'playlist-get') replyPlaylist(from, m.pid)
    else if (m.t === 'playlist') playlistWaits.get(`${from}:${m.pid}`)?.({ name: m.name, tracks: m.tracks })
    else {
      shelves.set(from, { ...shelfOf(from), likes: m.likes, playlists: m.playlists, at: Date.now() })
      hooks.toWindow('friends-shelf', from)
    }
    return
  }
  if (m.t === 'ack') {
    if (!chats[from]) return
    chats[from] = markDelivered(chats[from], m.ids)
    chatChanged(from)
    return
  }
  if (m.t === 'profile') {
    const entry = data.friends.find((f) => f.pubkey === from)
    if (!entry) return ignore()
    const { bio, banner, avatar, status, pinned, layout, ...card } = m.profile
    // Облегчённый профиль не стирает баннер и большой аватар, пришедшие раньше по каналу.
    const full = Boolean(banner) || via === 'direct'
    entry.card = { ...card, ...(avatar ? { avatar } : {}) }
    const extra = { status, pinned, layout }
    entry.profile = full ? { bio, avatar, banner, ...extra } : { ...entry.profile, bio, ...extra }
    persist()
    return
  }
  if (m.t === 'presence') {
    if (!isFriend(from)) return ignore()
    heard(from, via, m)
    persist()
    return
  }
  // Связь и «я в сети» только от друзей: посторонний не должен заставлять окно звонить ему.
  if (m.t === 'signal' || m.t === 'hello') {
    if (!isFriend(from)) return ignore()
    if (m.t === 'hello') {
      sawDevice(from, m.dev)
      // Другое устройство того же друга: живой канал к первому не трогаем, второе получит всё через ретрансляторы.
      const otherDevice = Boolean(m.dev && channels.has(from) && channelDevice.has(from) && channelDevice.get(from) !== m.dev)
      if (otherDevice) {
        heard(from, via)
        persist()
        return
      }
      // «Я в сети» шлют при запуске и после потери канала. Если у нас канал с ним ещё числится открытым, он мёртв:
      // друг перезапустился, а наш конец этого не заметил. Окно закроет его и соединится заново.
      channels.delete(from)
      channelDevice.delete(from)
      hooks.toWindow('friends-hello', from)
      // Друг только что включился: свой статус ему сразу, не дожидаясь очередного повтора.
      const known = live.get(from)
      heard(from, via)
      if (!known || Date.now() - known.at > HEARTBEAT_MS) broadcastPresence(true, [from])
      persist()
      // Звонит тот, у кого ключ меньше. Если звонящий друг, ему в ответ «я в сети»: он мог включиться раньше нас.
      // Звонящий на «я в сети» не отвечает, а звонит, поэтому перекличка не зацикливается.
      const me = currentPubkey()
      if (me && from < me && !channels.has(from)) hello(from)
    }
    else if (m.kind !== 'candidate') {
      sawDevice(from, m.dev)
      // Ответ другому устройству того же аккаунта: звонило не это.
      if (m.kind === 'answer' && m.to && m.to !== deviceId()) return
      // Звонок с другого устройства друга, пока канал к первому жив: не отвечаем, иначе два устройства перебивали бы друг друга.
      if (m.kind === 'offer' && m.dev && channels.has(from) && channelDevice.get(from) && channelDevice.get(from) !== m.dev) return
      hooks.toWindow('friends-signal', { from, kind: m.kind, sdp: m.sdp, dev: m.dev })
    }
    return
  }
  if (m.t === 'request') onRequest(from, m.card)
  else if (m.t === 'accept') onAccept(from, m.card)
  else if (m.t === 'remove') {
    data.friends = without(data.friends, from)
    data.incoming = without(data.incoming, from)
    data.outgoing = without(data.outgoing, from)
  }
  persist()
}

function start(): void {
  if (started || !currentPubkey()) return
  started = true
  startMailbox(secretKey(), receive)
  // Ящик подключается к ретрансляторам не мгновенно: «я в сети» без связи потерялось бы.
  setTimeout(() => {
    data.friends.forEach((f) => hello(f.pubkey))
    broadcastPresence()
  }, 3000)
  setInterval(() => {
    if (Date.now() - lastPresence >= HEARTBEAT_MS - 1000) broadcastPresence()
  }, HEARTBEAT_MS)
  // Пул подключается к ретрансляторам сам, публикация дождётся связи: запись в каталоге нужна сразу.
  publishDirectory()
  setInterval(publishDirectory, DIRECTORY_REFRESH_MS)
  // Связь с ретрансляторами меняется сама: интерфейс должен видеть, если их не осталось.
  setInterval(() => {
    const now = JSON.stringify(relaysOnline())
    // Друг без вестей уходит из сети сам по себе: интерфейс должен это увидеть без нового сообщения.
    const online = data.friends.map((f) => (view(f).online ? f.pubkey : '')).join()
    if (now !== lastRelays || online !== lastOnlineSignature) {
      lastRelays = now
      lastOnlineSignature = online
      hooks.notify(friendsState())
    }
  }, RELAY_CHECK_MS)
}

export function initFriends(next: Hooks): void {
  hooks = next
  chats = chatFile.read() ?? {}
  // Программу закрыли посреди отправки: такое сообщение ждёт повтора, а не висит «отправляется» вечно.
  for (const [pubkey, thread] of Object.entries(chats)) {
    for (const m of thread.messages) if (m.mine && m.status === 'sending') chats[pubkey] = setStatus(chats[pubkey], m.id, 'failed')
  }
  const saved = file.read()
  if (saved) {
    const fresh = (saved.v ?? 1) >= SAVED_VERSION
    data = { friends: saved.friends ?? [], incoming: saved.incoming ?? [], outgoing: saved.outgoing ?? [], seen: fresh ? (saved.seen ?? []) : [], v: SAVED_VERSION }
  }
  seen = new SeenIds(data.seen)
  start()
}

/** Сигнал WebRTC от окна другу: только эфемерно, хранить его незачем. Ответ адресован устройству звонившего. */
export function sendSignal(to: string, kind: 'offer' | 'answer', sdp: string, toDevice?: string): void {
  if (RELAY_ONLY || !isFriend(to)) return
  const target = typeof toDevice === 'string' && /^[0-9a-f]{16}$/.test(toDevice) ? { to: toDevice } : {}
  void sendToFriend(to, { t: 'signal', kind, sdp, dev: deviceId(), ...target }, 'ephemeral').catch(() => {})
}

export function setChannel(pubkey: string, open: boolean, dev?: string): void {
  const had = channels.has(pubkey)
  if (open && isFriend(pubkey)) {
    channels.add(pubkey)
    if (typeof dev === 'string' && /^[0-9a-f]{16}$/.test(dev)) channelDevice.set(pubkey, dev)
  } else {
    channels.delete(pubkey)
    channelDevice.delete(pubkey)
  }
  if (had !== channels.has(pubkey)) hooks.notify(friendsState())
  // Канал открылся: полный профиль с баннером, по ретрансляторам он не проходит.
  if (!had && channels.has(pubkey)) sendProfile(pubkey)
  // Канал закрылся, а дружба осталась: «я в сети» через ретрансляторы, чтобы звонящий открыл его заново.
  if (had && !open && isFriend(pubkey)) hello(pubkey)
}

/** Сообщение по прямому каналу: от кого оно, известно по каналу, содержимое проверяется как обычно. */
export function channelMessage(pubkey: string, data: string): void {
  if (!isFriend(pubkey) || data.length > 300_000) return
  try {
    const m = parseFriendMessage(JSON.parse(data))
    if (m) receive(pubkey, m, 'direct')
  } catch {
    // Мусор в канале ничего не ломает.
  }
}

/** Сменился трек или пауза. Статус уходит не чаще раза в PRESENCE_GAP_MS. */
export function updateFriendsPlayback(state: PlaybackState): void {
  playback = state
  if (!started || presenceTimer) return
  const wait = lastPresence + PRESENCE_GAP_MS - Date.now()
  if (wait <= 0) return broadcastPresence()
  presenceTimer = setTimeout(() => {
    presenceTimer = null
    broadcastPresence()
  }, wait)
  presenceTimer.unref()
}

/** Приватный режим включили: друзья сразу видят «не в сети». Выключили: снова в сети, каналы откроются. */
export function friendsPrivacyChanged(): void {
  if (!started) return
  publishDirectory()
  if (hooks.hidden()) broadcastPresence(false)
  else {
    // Только тем, с кем канала нет: «я в сети» по живому каналу заставил бы друга пересоединяться зря.
    data.friends.filter((f) => !channels.has(f.pubkey)).forEach((f) => hello(f.pubkey))
    broadcastPresence()
  }
}

/** При выходе: друзья увидят «не в сети» сразу, а не через полторы минуты. Без ожидания: программа закрывается. */
export function friendsGoodbye(): void {
  if (started && !hooks.hidden()) broadcastPresence(false)
}

/** Ник и имя для отметки разработчику. null: аккаунта нет. */
export function censusNames(): { nick: string; name: string } | null {
  if (!currentPubkey()) return null
  const profile = ownProfile()
  return { nick: profile.nick ?? '', name: profile.name ?? '' }
}

export const friendsProfile = async (): Promise<LocalProfile> => ownProfile()

/** Профиль изменился: карточка и код с именем обновляются, друзья получают новый профиль. */
function profileChanged(): LocalProfile {
  if (started) data.friends.forEach((f) => sendProfile(f.pubkey))
  publishDirectory()
  hooks.notify(friendsState())
  return ownProfile()
}

/** Профиль пришёл с другого устройства того же аккаунта: друзьям новый, окну новое состояние. */
export function announceProfile(): void {
  profileChanged()
  hooks.toWindow('friends-profile', ownProfile())
}

export async function saveProfile(patch: Partial<LocalProfile>): Promise<LocalProfile> {
  await updateOwnProfile(patch)
  return profileChanged()
}

export async function saveProfileImage(kind: ImageKind, bytes: Uint8Array | null): Promise<LocalProfile> {
  await setOwnImage(kind, bytes)
  // Друзьям профиль уйдёт, когда окно пересчитает копии картинок по новому отпечатку.
  hooks.notify(friendsState())
  return ownProfile()
}

/** Что известно о «любимом» друга, и просьба прислать свежее: ответ придёт событием friends-shelf. */
export async function friendShelf(pubkey: string, ask = true): Promise<FriendShelf | null> {
  if (!isFriend(pubkey)) throw new SourceError('Этого человека нет в друзьях.')
  if (ask) void sendToFriend(pubkey, { t: 'shelf-get' }, 'ephemeral').catch(() => {})
  return shelves.get(pubkey) ?? null
}

/** Треки плейлиста друга: спрашиваем и ждём ответа. */
export async function friendPlaylist(pubkey: string, pid: string): Promise<{ name: string; tracks: SharedTrack[] | null }> {
  if (!isFriend(pubkey)) throw new SourceError('Этого человека нет в друзьях.')
  const key = `${pubkey}:${pid}`
  const answer = new Promise<{ name: string; tracks: SharedTrack[] | null } | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), PLAYLIST_WAIT_MS)
    playlistWaits.set(key, (value) => {
      clearTimeout(timer)
      resolve(value)
    })
  })
  const sent = await sendToFriend(pubkey, { t: 'playlist-get', pid }, 'ephemeral').catch(() => false)
  const result = sent ? await answer : null
  playlistWaits.delete(key)
  if (!result) throw new SourceError('Друг не ответил. Плейлисты видны, когда он в сети.')
  return result
}

export async function saveShareImages(images: ShareImages): Promise<void> {
  if (await setShareImages(images)) profileChanged()
}

export const chatHistory = async (pubkey: string): Promise<ChatMessage[]> => chats[pubkey]?.messages ?? []

async function deliverChat(pubkey: string, m: FriendMessage): Promise<void> {
  const sent = await sendMessage(pubkey, m, 'stored').catch(() => false)
  chats[pubkey] = setStatus(chats[pubkey], m.id, sent ? 'sent' : 'failed')
  chatChanged(pubkey)
}

/** Текст, пересланный трек или оба. Сообщение сначала встаёт в переписку как «отправляется». */
export async function sendChat(pubkey: string, text: unknown, track: unknown): Promise<void> {
  if (!isFriend(pubkey)) throw new SourceError('Писать можно только друзьям.')
  const m = parseFriendMessage({ id: newMessageId(), at: Date.now(), t: 'chat', text, track: track ?? undefined })
  if (!m || m.t !== 'chat') throw new SourceError('Сообщение пустое или длиннее 2000 символов.')
  chats[pubkey] = addMessage(chats[pubkey], { id: m.id, mine: true, at: m.at, got: m.at, text: m.text, track: m.track, status: 'sending' })
  chatChanged(pubkey)
  await deliverChat(pubkey, m)
}

export async function retryChat(pubkey: string, id: string): Promise<void> {
  const old = chats[pubkey]?.messages.find((m) => m.id === id && m.mine)
  if (!old) return
  chats[pubkey] = setStatus(chats[pubkey], id, 'sending')
  chatChanged(pubkey)
  await deliverChat(pubkey, { id, at: old.at, t: 'chat', ...(old.text ? { text: old.text } : {}), ...(old.track ? { track: old.track } : {}) })
}

export async function readChat(pubkey: string): Promise<void> {
  const thread = chats[pubkey]
  if (!thread || !unread(thread)) return
  chats[pubkey] = { ...thread, readAt: Date.now() }
  chatChanged(pubkey)
}

/**
 * Сообщение комнаты от окна: та же проверка, что у входящих, уходит эфемерно. Не другу можно писать,
 * только если он в комнате: так окно не превратится в рассылку по любым ключам.
 */
export async function roomSend(to: string, body: unknown): Promise<boolean> {
  if (!started || typeof to !== 'string' || !/^[0-9a-f]{64}$/.test(to)) return false
  if (!isFriend(to) && !roomPeers.has(to)) return false
  const m = parseFriendMessage({ ...(body as object), id: newMessageId(), at: Date.now(), t: 'room' })
  if (!m || m.t !== 'room') return false
  return sendMessage(to, m, 'ephemeral').catch(() => false)
}

/** Своя комната: id для статуса (если её видят друзья) и участники, которым можно писать. */
export function setRoom(room: unknown, peers?: unknown, announce = true): void {
  roomPeers = new Set(Array.isArray(peers) ? peers.filter((p): p is string => typeof p === 'string' && /^[0-9a-f]{64}$/.test(p)) : [])
  const next = announce && typeof room === 'string' && /^[0-9a-f]{16,64}$/.test(room) ? room : null
  if (next === myRoom) return
  myRoom = next
  broadcastPresence()
}

/** Для синхронизации устройств: друзья и заявки без того, что у каждого устройства своё (последний заход, профиль). */
export function friendsSyncItems(): Record<string, [string, unknown][]> {
  const card = (c: FriendCard): FriendCard => {
    const { avatar: _avatar, ...rest } = c
    return rest
  }
  return {
    friends: data.friends.map((f) => [f.pubkey, { pubkey: f.pubkey, card: card(f.card), since: f.since }]),
    incoming: data.incoming.map((r) => [r.pubkey, { ...r, card: card(r.card) }]),
    outgoing: data.outgoing.map((r) => [r.pubkey, { ...r, card: card(r.card) }])
  }
}

/** Пришло с другого устройства: списки заменяются, своё (аватары, последний заход, профиль) сохраняется. */
export function applyFriendsSync(lists: { friends: FriendEntry[]; incoming: FriendRequestEntry[]; outgoing: FriendRequestEntry[] }): void {
  const keep = <T extends { pubkey: string; card: FriendCard }>(next: T[], old: T[]) =>
    next.map((x) => {
      const before = old.find((o) => o.pubkey === x.pubkey)
      return before ? { ...before, ...x, card: { ...before.card, ...x.card, ...(before.card.avatar ? { avatar: before.card.avatar } : {}) } } : x
    })
  const fresh = lists.friends.filter((f) => !isFriend(f.pubkey))
  data.friends = keep(lists.friends, data.friends)
  data.incoming = keep(lists.incoming, data.incoming).filter((r) => !isFriend(r.pubkey))
  data.outgoing = keep(lists.outgoing, data.outgoing).filter((r) => !isFriend(r.pubkey))
  persist()
  // Друг, добавленный на другом устройстве: сразу «я в сети», он пришлёт профиль и откроет канал.
  if (started) fresh.forEach((f) => hello(f.pubkey))
}

export function enableFriends(): FriendsState {
  ensureIdentity()
  start()
  return friendsState()
}

function relation(pubkey: string): PeopleResult['relation'] {
  if (isFriend(pubkey)) return 'friend'
  if (data.outgoing.some((r) => r.pubkey === pubkey)) return 'outgoing'
  return data.incoming.some((r) => r.pubkey === pubkey) ? 'incoming' : null
}

export async function searchPeople(query: string): Promise<PeopleResult[]> {
  if (!started) throw new SourceError('Сначала включите режим друзей.')
  if (!directory || Date.now() - directory.at > DIRECTORY_CACHE_MS) {
    const events = await queryPublic({ kinds: [DIRECTORY_KIND], '#t': [DIRECTORY_TAG], limit: 500 })
    directory = { at: Date.now(), entries: parseDirectory(events) }
  }
  return matchDirectory(directory.entries, query, currentPubkey())
    .slice(0, SEARCH_LIMIT)
    .map((e) => ({ pubkey: e.pubkey, card: e.card, relation: relation(e.pubkey) }))
}

/** Заявка человеку, найденному по нику: тот же путь, что и по коду. */
export async function addFriendByKey(pubkey: string, name: string): Promise<FriendsState> {
  if (typeof pubkey !== 'string' || !/^[0-9a-f]{64}$/.test(pubkey)) throw new SourceError('Не удалось отправить заявку.')
  return requestFriend({ pubkey, name: typeof name === 'string' ? name.slice(0, 40) : '' })
}

export async function addFriend(code: string): Promise<FriendsState> {
  const me = currentPubkey()
  if (!me) throw new SourceError('Сначала включите режим друзей.')
  try {
    return await requestFriend(parseInvite(code, me))
  } catch (e) {
    throw e instanceof SourceError ? e : new SourceError((e as Error).message)
  }
}

async function requestFriend(invite: { pubkey: string; name: string }): Promise<FriendsState> {
  if (!currentPubkey()) throw new SourceError('Сначала включите режим друзей.')
  if (invite.pubkey === currentPubkey()) throw new SourceError('Это вы.')
  if (isFriend(invite.pubkey)) throw new SourceError('Вы уже друзья.')
  if (data.incoming.some((r) => r.pubkey === invite.pubkey)) return answerRequest(invite.pubkey, true)
  // Заявка записывается до отправки: ретрансляторы отвечают за секунды, и друг успевает принять её раньше,
  // чем отправка закончится. Без записи его «принято» отбросилось бы как ответ на чужую заявку.
  const before = data.outgoing
  data.outgoing = [...without(data.outgoing, invite.pubkey), { pubkey: invite.pubkey, card: { name: invite.name }, at: Date.now() }]
  try {
    await deliver(invite.pubkey, { t: 'request', card: myCard() })
  } catch (e) {
    if (!isFriend(invite.pubkey)) data.outgoing = before
    throw e
  }
  persist()
  return friendsState()
}

export async function answerRequest(pubkey: string, accept: boolean): Promise<FriendsState> {
  const request = data.incoming.find((r) => r.pubkey === pubkey)
  if (!request) return friendsState()
  if (accept) {
    await deliver(pubkey, { t: 'accept', card: myCard() })
    becomeFriends(pubkey, request.card)
  } else {
    // Отказ молчаливый: человек не узнаёт, что заявку отклонили, а не просто не увидели.
    data.incoming = without(data.incoming, pubkey)
  }
  persist()
  return friendsState()
}

export async function removeFriend(pubkey: string): Promise<FriendsState> {
  data.friends = without(data.friends, pubkey)
  data.outgoing = without(data.outgoing, pubkey)
  persist()
  await deliver(pubkey, { t: 'remove' }).catch(() => {})
  return friendsState()
}
