import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  BIO_MAX,
  COMMENT_MAX,
  COMMENTS_PER_MINUTE,
  COMMENTS_SHOWN,
  DEFAULT_PRIVACY,
  IMAGE_LIMITS,
  MAX_OWN_PLAYLISTS,
  MAX_PLAYLIST_MEMBERS,
  MAX_PLAYLIST_TRACKS,
  NAME_MAX,
  NICK_RULE,
  ONLINE_WINDOW_MS,
  PASSWORD_MAX,
  PASSWORD_MIN,
  parseSnapshot,
  PEOPLE_PAGE,
  PLAYLIST_NAME_MAX,
  publicTrack,
  socialKey,
  TOP_LIMIT,
  type ActivitySnapshot,
  type Audience,
  type AuthResult,
  type Friend,
  type FriendsView,
  type ImageKind,
  type InviteMode,
  type Listening,
  type PeoplePage,
  type PlaylistInvite,
  type Privacy,
  type PublicPlaylist,
  type PublicPlaylistInfo,
  type PublicUser,
  type Relation,
  type SharedPlaylist,
  type SharedPlaylistInfo,
  type SharedTrack,
  type TopTrack,
  type TrackComment,
  type TrackSocial,
  type UserProfile
} from './protocol.ts'

const SESSION_TTL_MS = 90 * 86_400_000
const SESSION_TOUCH_MS = 3_600_000
const PRESENCE_TTL_MS = 86_400_000
const ACTIVITY_TTL_MS = 7 * 86_400_000
const ACTIVITY_QUIET_MS = 86_400_000
const LAST_SEEN_TTL_MS = 30 * 86_400_000
const CLEANUP_EVERY_MS = 3_600_000
const JSON_LIMIT = 1024 * 1024
const SEARCH_LIMIT = 20
const SEARCH_MIN = 2
const MAX_OUTGOING_REQUESTS = 50
/** Параметры scrypt из рекомендаций OWASP: 64 МБ памяти на проверку, столько же работы у перебора. */
const SCRYPT = { N: 2 ** 16, r: 8, p: 2 }
const WINDOW_LOGIN_MS = 15 * 60_000
const WINDOW_REGISTER_MS = 3_600_000
const WINDOW_REQUESTS_MS = 60_000
const WINDOW_COMMENTS_MS = 60_000
const KEY_MAX = 700
const DEFAULT_LIMITS = { loginPerNick: 10, loginPerIp: 50, registerPerIp: 10, requestsPerMinute: 600 }

const FILE_NAME = /^[0-9a-f-]{36}\.(png|jpg|webp)$/
const FILE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }
const MEMBERS_LIMIT_TEXT = `В плейлисте не больше ${MAX_PLAYLIST_MEMBERS} участников.`
const AUDIENCES: unknown[] = ['nobody', 'friends', 'everyone']
const INVITE_MODES: unknown[] = ['allow', 'ask', 'deny']
const AUDIENCE_RANK: Record<Audience, number> = { nobody: 0, friends: 1, everyone: 2 }

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    nick TEXT NOT NULL,
    nick_key TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    accent TEXT NOT NULL DEFAULT '',
    avatar TEXT,
    banner TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    seen_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS friend_requests (
    from_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (from_id, to_id)
  );
  CREATE TABLE IF NOT EXISTS friends (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, friend_id)
  );
  CREATE TABLE IF NOT EXISTS presence (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    track TEXT,
    playing INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS playlist_members (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (playlist_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS playlist_tracks (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    data TEXT NOT NULL,
    added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    PRIMARY KEY (playlist_id, track_id)
  );
  CREATE TABLE IF NOT EXISTS privacy (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    online INTEGER NOT NULL DEFAULT 1,
    last_seen TEXT NOT NULL DEFAULT 'friends',
    activity TEXT NOT NULL DEFAULT 'nobody',
    activity_screen INTEGER NOT NULL DEFAULT 1,
    activity_tracks INTEGER NOT NULL DEFAULT 1,
    searchable INTEGER NOT NULL DEFAULT 1,
    friend_requests INTEGER NOT NULL DEFAULT 1,
    playlist_invites TEXT NOT NULL DEFAULT 'allow',
    last_seen_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS activity (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS playlist_invites (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS track_meta (
    key TEXT PRIMARY KEY,
    track TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS track_likes (
    key TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (key, user_id)
  );
  CREATE TABLE IF NOT EXISTS track_comments (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS public_playlists (
    playlist_id TEXT PRIMARY KEY REFERENCES playlists(id) ON DELETE CASCADE,
    published_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS playlist_likes (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS track_likes_user ON track_likes(user_id);
  CREATE INDEX IF NOT EXISTS track_comments_key ON track_comments(key, created_at);
  CREATE INDEX IF NOT EXISTS friend_requests_to ON friend_requests(to_id);
  CREATE INDEX IF NOT EXISTS playlist_members_user ON playlist_members(user_id);
  CREATE INDEX IF NOT EXISTS playlist_invites_user ON playlist_invites(user_id);
`

class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

interface UserRow {
  id: string
  nick: string
  password: string
  name: string
  bio: string
  accent: string
  avatar: string | null
  banner: string | null
}

interface PlaylistRow {
  id: string
  name: string
  owner_id: string
  updated_at: number
}

interface PrivacyRow {
  online: number
  last_seen: Audience
  activity: Audience
  activity_screen: number
  activity_tracks: number
  searchable: number
  friend_requests: number
  playlist_invites: InviteMode
  last_seen_at: number | null
}

interface Ctx {
  req: IncomingMessage
  res: ServerResponse
  params: Record<string, string>
  query: URLSearchParams
  ip: string
  /** В защищённых маршрутах есть всегда: без входа обработчик не вызывается. */
  user: UserRow
  json(): Promise<Record<string, unknown>>
}

type Handler = (ctx: Ctx) => unknown

interface Route {
  method: string
  pattern: RegExp
  keys: string[]
  handler: Handler
  open: boolean
}

export interface AppOptions {
  dataDir: string
  /** За обратным прокси адрес клиента берётся из X-Forwarded-For, напрямую этому заголовку верить нельзя. */
  trustProxy?: boolean
  scryptCost?: number
  now?: () => number
  limits?: Partial<typeof DEFAULT_LIMITS>
}

export interface App {
  server: Server
  db: DatabaseSync
  close(): Promise<void>
  removeUser(id: string): void
  cleanup(): void
}

class Limiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>()
  private readonly now: () => number

  constructor(now: () => number) {
    this.now = now
  }

  /** Считает попытку и отвечает, укладывается ли она в предел. */
  allow(key: string, max: number, windowMs: number): boolean {
    const now = this.now()
    if (this.hits.size > 50_000) {
      for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k)
    }
    const hit = this.hits.get(key)
    if (!hit || hit.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + windowMs })
      return true
    }
    hit.count++
    return hit.count <= max
  }
}

function hashKey(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N, r, p, maxmem: 256 * N * r }, (error, key) => (error ? reject(error) : resolve(key)))
  })
}

async function hashPassword(password: string, N: number): Promise<string> {
  const salt = randomBytes(16)
  const key = await hashKey(password, salt, N, SCRYPT.r, SCRYPT.p)
  return ['scrypt', N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$')
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, N, r, p, salt, hash] = stored.split('$')
  const expected = Buffer.from(hash, 'base64')
  const actual = await hashKey(password, Buffer.from(salt, 'base64'), Number(N), Number(r), Number(p))
  return timingSafeEqual(actual, expected)
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Содержимое решает, а не заголовок: расширение и тип запроса подделать проще всего. */
function imageType(data: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg'
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'
  return null
}

function cleanText(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string') throw new ApiError(400, `${label}: нужен текст.`)
  // Управляющие символы незаметны и ломают вид чужого профиля.
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim()
  if ([...text].length > max) throw new ApiError(400, `${label}: не длиннее ${max} символов.`)
  return text
}

function checkNick(value: unknown): string {
  if (typeof value !== 'string' || !NICK_RULE.test(value)) {
    throw new ApiError(400, 'Никнейм: от 3 до 24 символов, латиница, цифры и подчёркивание.')
  }
  return value
}

function checkPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < PASSWORD_MIN || value.length > PASSWORD_MAX) {
    throw new ApiError(400, `Пароль: от ${PASSWORD_MIN} до ${PASSWORD_MAX} символов.`)
  }
  return value
}

/** Необязательные поля остаются прежними: плеер присылает только то, что человек поменял. */
function checkPrivacy(body: Record<string, unknown>, current: Privacy): Privacy {
  const pick = <K extends keyof Privacy>(key: K, allowed: (value: unknown) => boolean): Privacy[K] => {
    const value = body[key]
    if (value === undefined) return current[key]
    if (!allowed(value)) throw new ApiError(400, 'Настройка приватности указана неверно.')
    return value as Privacy[K]
  }
  const flag = (value: unknown) => typeof value === 'boolean'
  const audience = (value: unknown) => AUDIENCES.includes(value)
  return {
    online: pick('online', flag),
    lastSeen: pick('lastSeen', audience),
    activity: pick('activity', audience),
    activityScreen: pick('activityScreen', flag),
    activityTracks: pick('activityTracks', flag),
    searchable: pick('searchable', flag),
    friendRequests: pick('friendRequests', flag),
    playlistInvites: pick('playlistInvites', (value) => INVITE_MODES.includes(value))
  }
}

/** Рост цифр показывает, что человек сейчас в программе: если зрителю это скрыто, снимок обновляется раз в сутки. */
function revealsPresence(p: Privacy): boolean {
  return AUDIENCE_RANK[p.activity] > AUDIENCE_RANK[p.online ? p.lastSeen : 'nobody']
}

/** Скрытое на сервере не лежит: обратное включение настройки не должно вернуть старые данные. */
function trimSnapshot(data: ActivitySnapshot, p: Privacy): ActivitySnapshot {
  const days = p.activityScreen ? data.days : data.days.map(({ date, listenSec }) => ({ date, listenSec }))
  return p.activityTracks ? { ...data, days } : { days }
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size <= limit) chunks.push(chunk)
    })
    req.on('end', () => {
      if (size > limit) reject(new ApiError(413, 'Слишком большой запрос.'))
      else resolve(Buffer.concat(chunks))
    })
    req.on('error', reject)
  })
}

export function createApp(options: AppOptions): App {
  const now = options.now ?? Date.now
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const cost = options.scryptCost ?? SCRYPT.N
  const uploads = path.join(options.dataDir, 'uploads')
  fs.mkdirSync(uploads, { recursive: true })

  const db = new DatabaseSync(path.join(options.dataDir, 'nocta.db'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  db.exec(SCHEMA)

  const limiter = new Limiter(now)
  const routes: Route[] = []

  const route = (method: string, url: string, handler: Handler, open = false) => {
    const keys: string[] = []
    const pattern = new RegExp(
      `^${url.replace(/:(\w+)/g, (_, key: string) => {
        keys.push(key)
        return '([^/]+)'
      })}$`
    )
    routes.push({ method, pattern, keys, handler, open })
  }

  const publicUser = (u: UserRow): PublicUser => ({
    id: u.id,
    nick: u.nick,
    name: u.name,
    bio: u.bio,
    accent: u.accent,
    avatar: u.avatar,
    banner: u.banner
  })

  const userById = (id: string) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined
  const needUser = (id: string): UserRow => {
    const user = userById(id)
    if (!user) throw new ApiError(404, 'Пользователь не найден.')
    return user
  }

  const createSession = (userId: string): string => {
    const token = randomBytes(32).toString('base64url')
    db.prepare('INSERT INTO sessions (token, user_id, seen_at) VALUES (?, ?, ?)').run(tokenHash(token), userId, now())
    return token
  }

  const authenticate = (req: IncomingMessage): UserRow => {
    const header = req.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    const hash = tokenHash(token)
    const session = db.prepare('SELECT user_id, seen_at FROM sessions WHERE token = ?').get(hash) as
      | { user_id: string; seen_at: number }
      | undefined
    if (!session) throw new ApiError(401, 'Нужно войти заново.')
    const age = now() - session.seen_at
    if (age > SESSION_TTL_MS) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(hash)
      throw new ApiError(401, 'Нужно войти заново.')
    }
    if (age > SESSION_TOUCH_MS) db.prepare('UPDATE sessions SET seen_at = ? WHERE token = ?').run(now(), hash)
    return needUser(session.user_id)
  }

  const areFriends = (a: string, b: string) =>
    Boolean(db.prepare('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?').get(a, b))

  const relationOf = (me: string, other: string): Relation => {
    if (me === other) return 'self'
    if (areFriends(me, other)) return 'friend'
    const request = db.prepare('SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ?')
    if (request.get(me, other)) return 'outgoing'
    return request.get(other, me) ? 'incoming' : 'none'
  }

  /** Только для друзей и себя: остальным незачем знать, в сети ли человек и что он слушает. */
  const statusOf = (id: string): Pick<Friend, 'online' | 'listening'> => {
    const row = db.prepare('SELECT track, playing, updated_at FROM presence WHERE user_id = ?').get(id) as
      | { track: string | null; playing: number; updated_at: number }
      | undefined
    if (!row || now() - row.updated_at > ONLINE_WINDOW_MS) return { online: false, listening: null }
    const listening: Listening | null = row.track
      ? { track: JSON.parse(row.track) as SharedTrack, playing: Boolean(row.playing) }
      : null
    return { online: true, listening }
  }

  const privacyRow = (id: string) =>
    db.prepare('SELECT * FROM privacy WHERE user_id = ?').get(id) as PrivacyRow | undefined

  /** Строка появляется при первом изменении: у остальных людей значения по умолчанию. */
  const privacyOf = (id: string): Privacy => {
    const row = privacyRow(id)
    if (!row) return DEFAULT_PRIVACY
    return {
      online: Boolean(row.online),
      lastSeen: row.last_seen,
      activity: row.activity,
      activityScreen: Boolean(row.activity_screen),
      activityTracks: Boolean(row.activity_tracks),
      searchable: Boolean(row.searchable),
      friendRequests: Boolean(row.friend_requests),
      playlistInvites: row.playlist_invites
    }
  }

  const audienceAllows = (audience: Audience, relation: Relation) =>
    relation === 'self' || audience === 'everyone' || (audience === 'friends' && relation === 'friend')

  const lastSeenFor = (id: string, relation: Relation): number | null => {
    const row = privacyRow(id)
    return row && audienceAllows(row.last_seen, relation) ? row.last_seen_at : null
  }

  const activityRow = (id: string) =>
    db.prepare('SELECT data, updated_at FROM activity WHERE user_id = ?').get(id) as
      | { data: string; updated_at: number }
      | undefined

  /** Время обновления наружу не выходит: оно показывало бы, когда человек был в программе. */
  const activityFor = (id: string, relation: Relation): ActivitySnapshot | null => {
    if (!audienceAllows(privacyOf(id).activity, relation)) return null
    const row = activityRow(id)
    return row ? (JSON.parse(row.data) as ActivitySnapshot) : null
  }

  const deleteFile = (url: string | null) => {
    const name = url?.replace('/files/', '') ?? ''
    if (FILE_NAME.test(name)) fs.rmSync(path.join(uploads, name), { force: true })
  }

  const removeUser = (id: string) => {
    const user = needUser(id)
    deleteFile(user.avatar)
    deleteFile(user.banner)
    db.prepare('DELETE FROM users WHERE id = ?').run(id)
  }

  const membersOf = (playlistId: string): PublicUser[] =>
    (
      db
        .prepare('SELECT u.* FROM users u JOIN playlist_members m ON m.user_id = u.id WHERE m.playlist_id = ?')
        .all(playlistId) as unknown as UserRow[]
    ).map(publicUser)

  /** Чужой плейлист для постороннего не существует: ответ 403 подтвердил бы, что он есть. */
  const memberPlaylist = (id: string, userId: string): PlaylistRow => {
    const row = db
      .prepare(
        `SELECT p.* FROM playlists p JOIN playlist_members m ON m.playlist_id = p.id
         WHERE p.id = ? AND m.user_id = ?`
      )
      .get(id, userId) as PlaylistRow | undefined
    if (!row) throw new ApiError(404, 'Плейлист не найден.')
    return row
  }

  const ownerPlaylist = (id: string, userId: string): PlaylistRow => {
    const row = memberPlaylist(id, userId)
    if (row.owner_id !== userId) throw new ApiError(403, 'Это может только владелец плейлиста.')
    return row
  }

  const touchPlaylist = (id: string) => db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(now(), id)

  const trackRows = (id: string) =>
    db.prepare('SELECT data, added_by FROM playlist_tracks WHERE playlist_id = ? ORDER BY position').all(id) as unknown as {
      data: string
      added_by: string | null
    }[]

  const publishedAt = (id: string) =>
    (db.prepare('SELECT published_at FROM public_playlists WHERE playlist_id = ?').get(id) as { published_at: number } | undefined)
      ?.published_at

  const playlistInfo = (row: PlaylistRow): SharedPlaylistInfo => {
    const tracks = trackRows(row.id).map((t) => JSON.parse(t.data) as SharedTrack)
    return {
      id: row.id,
      name: row.name,
      ownerId: row.owner_id,
      members: membersOf(row.id),
      trackCount: tracks.length,
      covers: tracks.flatMap((t) => t.cover ?? []).slice(0, 4),
      updatedAt: row.updated_at,
      public: publishedAt(row.id) !== undefined
    }
  }

  const publicInfo = (row: PlaylistRow, viewer: string, published: number): PublicPlaylistInfo => {
    const { id, name, trackCount, covers } = playlistInfo(row)
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM playlist_likes WHERE playlist_id = ?').get(id) as { count: number }
    return {
      id,
      name,
      trackCount,
      covers,
      owner: publicUser(needUser(row.owner_id)),
      likes: count,
      liked: Boolean(db.prepare('SELECT 1 FROM playlist_likes WHERE playlist_id = ? AND user_id = ?').get(id, viewer)),
      publishedAt: published
    }
  }

  const publishedPlaylist = (id: string): { row: PlaylistRow; published: number } => {
    const row = db.prepare('SELECT * FROM playlists WHERE id = ?').get(id) as PlaylistRow | undefined
    const published = publishedAt(id)
    if (!row || published === undefined) throw new ApiError(404, 'Плейлист не найден.')
    return { row, published }
  }

  const needKey = (value: unknown): string => {
    if (typeof value !== 'string' || !value.includes('|') || value.length > KEY_MAX) throw new ApiError(400, 'Не указана песня.')
    return value
  }

  const needTrack = (value: unknown): SharedTrack => {
    const track = publicTrack(value)
    if (!track) throw new ApiError(400, 'Не указана песня.')
    return track
  }

  /** Лайк приходит от любого сервиса: название запоминается один раз, чтобы показать песню в топе. */
  const rememberTrack = (track: SharedTrack): string => {
    const key = socialKey(track)
    db.prepare('INSERT OR IGNORE INTO track_meta (key, track) VALUES (?, ?)').run(key, JSON.stringify(track))
    return key
  }

  const commentsOf = (key: string, viewer: string): TrackComment[] => {
    const rows = db
      .prepare(
        `SELECT c.id AS comment_id, c.text, c.created_at, u.* FROM track_comments c JOIN users u ON u.id = c.user_id
         WHERE c.key = ? ORDER BY c.created_at DESC LIMIT ?`
      )
      .all(key, COMMENTS_SHOWN) as unknown as (UserRow & { comment_id: string; text: string; created_at: number })[]
    return rows.map((r) => ({
      id: r.comment_id,
      user: publicUser(r),
      text: r.text,
      createdAt: r.created_at,
      mine: r.id === viewer
    }))
  }

  const addTracks = (playlistId: string, raw: unknown, userId: string): void => {
    if (!Array.isArray(raw)) throw new ApiError(400, 'Нужен список треков.')
    const clean = raw.flatMap((t) => publicTrack(t) ?? [])
    const { count, last } = db
      .prepare('SELECT COUNT(*) AS count, COALESCE(MAX(position), 0) AS last FROM playlist_tracks WHERE playlist_id = ?')
      .get(playlistId) as { count: number; last: number }
    if (count + clean.length > MAX_PLAYLIST_TRACKS) {
      throw new ApiError(400, `В плейлисте не больше ${MAX_PLAYLIST_TRACKS} треков.`)
    }
    const insert = db.prepare(
      `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, data, added_by) VALUES (?, ?, ?, ?, ?)`
    )
    clean.forEach((t, i) => insert.run(playlistId, t.id, last + i + 1, JSON.stringify(t), userId))
    touchPlaylist(playlistId)
  }

  route(
    'POST',
    '/api/register',
    async ({ json, ip }): Promise<AuthResult> => {
      const body = await json()
      const nick = checkNick(body.nick)
      const password = checkPassword(body.password)
      if (!limiter.allow(`register:${ip}`, limits.registerPerIp, WINDOW_REGISTER_MS)) {
        throw new ApiError(429, 'Слишком много регистраций, попробуйте позже.')
      }
      const key = nick.toLowerCase()
      if (db.prepare('SELECT 1 FROM users WHERE nick_key = ?').get(key)) throw new ApiError(409, 'Такой никнейм уже занят.')
      const id = randomUUID()
      const hash = await hashPassword(password, cost)
      try {
        db.prepare('INSERT INTO users (id, nick, nick_key, password, created_at) VALUES (?, ?, ?, ?, ?)').run(
          id,
          nick,
          key,
          hash,
          now()
        )
      } catch {
        // Два одновременных запроса с одним никнеймом: уникальность держит база.
        throw new ApiError(409, 'Такой никнейм уже занят.')
      }
      return { token: createSession(id), user: publicUser(needUser(id)) }
    },
    true
  )

  route(
    'POST',
    '/api/login',
    async ({ json, ip }): Promise<AuthResult> => {
      const body = await json()
      const nick = typeof body.nick === 'string' ? body.nick.toLowerCase() : ''
      const password = typeof body.password === 'string' ? body.password.slice(0, PASSWORD_MAX) : ''
      const allowed =
        limiter.allow(`login-ip:${ip}`, limits.loginPerIp, WINDOW_LOGIN_MS) &&
        limiter.allow(`login-nick:${nick}`, limits.loginPerNick, WINDOW_LOGIN_MS)
      if (!allowed) throw new ApiError(429, 'Слишком много попыток входа, подождите 15 минут.')
      const user = db.prepare('SELECT * FROM users WHERE nick_key = ?').get(nick) as UserRow | undefined
      if (user && (await verifyPassword(password, user.password))) {
        return { token: createSession(user.id), user: publicUser(user) }
      }
      // Для неизвестного никнейма тоже считаем хеш: по времени ответа не понять, есть ли такой человек.
      if (!user) await hashPassword(password, cost)
      throw new ApiError(401, 'Неверный никнейм или пароль.')
    },
    true
  )

  route('POST', '/api/logout', ({ req }) => {
    const token = (req.headers.authorization ?? '').slice(7)
    db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash(token))
    return { ok: true }
  })

  route('GET', '/api/me', ({ user }) => publicUser(user))

  route('PATCH', '/api/me', async ({ json, user }) => {
    const body = await json()
    const name = body.name === undefined ? user.name : cleanText(body.name, NAME_MAX, 'Имя')
    const bio = body.bio === undefined ? user.bio : cleanText(body.bio, BIO_MAX, 'О себе')
    const accent = body.accent === undefined ? user.accent : body.accent
    if (typeof accent !== 'string' || (accent && !/^#[0-9a-f]{6}$/i.test(accent))) {
      throw new ApiError(400, 'Цвет профиля указан неверно.')
    }
    const nick = body.nick === undefined ? user.nick : checkNick(body.nick)
    const key = nick.toLowerCase()
    if (db.prepare('SELECT 1 FROM users WHERE nick_key = ? AND id <> ?').get(key, user.id)) {
      throw new ApiError(409, 'Такой никнейм уже занят.')
    }
    db.prepare('UPDATE users SET name = ?, bio = ?, accent = ?, nick = ?, nick_key = ? WHERE id = ?').run(
      name,
      bio,
      accent,
      nick,
      key,
      user.id
    )
    return publicUser(needUser(user.id))
  })

  route('POST', '/api/me/password', async ({ json, user, req }) => {
    const body = await json()
    const next = checkPassword(body.next)
    if (!limiter.allow(`password:${user.id}`, limits.loginPerNick, WINDOW_LOGIN_MS)) {
      throw new ApiError(429, 'Слишком много попыток, подождите 15 минут.')
    }
    if (typeof body.current !== 'string' || !(await verifyPassword(body.current, user.password))) {
      throw new ApiError(403, 'Текущий пароль указан неверно.')
    }
    const token = tokenHash((req.headers.authorization ?? '').slice(7))
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await hashPassword(next, cost), user.id)
    // Если пароль меняют из-за утечки, все остальные устройства должны выйти.
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(user.id, token)
    return { ok: true }
  })

  route('POST', '/api/me/delete', async ({ json, user }) => {
    const body = await json()
    if (!limiter.allow(`password:${user.id}`, limits.loginPerNick, WINDOW_LOGIN_MS)) {
      throw new ApiError(429, 'Слишком много попыток, подождите 15 минут.')
    }
    if (typeof body.password !== 'string' || !(await verifyPassword(body.password, user.password))) {
      throw new ApiError(403, 'Пароль указан неверно.')
    }
    removeUser(user.id)
    return { ok: true }
  })

  route('GET', '/api/me/privacy', ({ user }) => privacyOf(user.id))

  route('PATCH', '/api/me/privacy', async ({ json, user }) => {
    const p = checkPrivacy(await json(), privacyOf(user.id))
    db.prepare(
      `INSERT INTO privacy
         (user_id, online, last_seen, activity, activity_screen, activity_tracks, searchable, friend_requests, playlist_invites)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         online = excluded.online,
         last_seen = excluded.last_seen,
         activity = excluded.activity,
         activity_screen = excluded.activity_screen,
         activity_tracks = excluded.activity_tracks,
         searchable = excluded.searchable,
         friend_requests = excluded.friend_requests,
         playlist_invites = excluded.playlist_invites`
    ).run(
      user.id,
      p.online ? 1 : 0,
      p.lastSeen,
      p.activity,
      p.activityScreen ? 1 : 0,
      p.activityTracks ? 1 : 0,
      p.searchable ? 1 : 0,
      p.friendRequests ? 1 : 0,
      p.playlistInvites
    )
    // Скрытое не должно лежать на сервере до следующей уборки.
    if (!p.online) db.prepare('DELETE FROM presence WHERE user_id = ?').run(user.id)
    if (!p.online || p.lastSeen === 'nobody') {
      db.prepare('UPDATE privacy SET last_seen_at = NULL WHERE user_id = ?').run(user.id)
    }
    const saved = activityRow(user.id)
    if (saved && p.activity === 'nobody') {
      db.prepare('DELETE FROM activity WHERE user_id = ?').run(user.id)
    } else if (saved) {
      const data = JSON.stringify(trimSnapshot(JSON.parse(saved.data) as ActivitySnapshot, p))
      db.prepare('UPDATE activity SET data = ? WHERE user_id = ?').run(data, user.id)
    }
    if (p.playlistInvites === 'deny') db.prepare('DELETE FROM playlist_invites WHERE user_id = ?').run(user.id)
    return p
  })

  for (const kind of Object.keys(IMAGE_LIMITS) as ImageKind[]) {
    route('PUT', `/api/me/${kind}`, async ({ req, user }) => {
      const data = await readBody(req, IMAGE_LIMITS[kind])
      const type = imageType(data)
      if (!type) throw new ApiError(415, 'Подойдёт картинка PNG, JPEG или WebP.')
      const name = `${randomUUID()}.${type}`
      fs.writeFileSync(path.join(uploads, name), data)
      deleteFile(user[kind])
      db.prepare(`UPDATE users SET ${kind} = ? WHERE id = ?`).run(`/files/${name}`, user.id)
      return publicUser(needUser(user.id))
    })
    route('DELETE', `/api/me/${kind}`, ({ user }) => {
      deleteFile(user[kind])
      db.prepare(`UPDATE users SET ${kind} = NULL WHERE id = ?`).run(user.id)
      return publicUser(needUser(user.id))
    })
  }

  route('GET', '/api/me/likes', ({ user }): string[] => {
    const rows = db.prepare('SELECT key FROM track_likes WHERE user_id = ?').all(user.id) as unknown as { key: string }[]
    return rows.map((r) => r.key)
  })

  route('POST', '/api/me/likes', async ({ json, user }) => {
    const { add = [], remove = [] } = await json()
    if (!Array.isArray(add) || !Array.isArray(remove)) throw new ApiError(400, 'Нужен список песен.')
    const insert = db.prepare('INSERT OR IGNORE INTO track_likes (key, user_id, created_at) VALUES (?, ?, ?)')
    for (const raw of add) insert.run(rememberTrack(needTrack(raw)), user.id, now())
    const drop = db.prepare('DELETE FROM track_likes WHERE key = ? AND user_id = ?')
    for (const key of remove) drop.run(needKey(key), user.id)
    return { ok: true }
  })

  route('GET', '/api/tracks/social', ({ query, user }): TrackSocial => {
    const key = needKey(query.get('key'))
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM track_likes WHERE key = ?').get(key) as { count: number }
    const liked = Boolean(db.prepare('SELECT 1 FROM track_likes WHERE key = ? AND user_id = ?').get(key, user.id))
    return { likes: count, liked, comments: commentsOf(key, user.id) }
  })

  route('POST', '/api/tracks/comments', async ({ json, user }): Promise<TrackComment> => {
    const body = await json()
    const track = needTrack(body.track)
    const text = cleanText(body.text, COMMENT_MAX, 'Комментарий')
    if (!text) throw new ApiError(400, 'Напишите текст комментария.')
    if (!limiter.allow(`comment:${user.id}`, COMMENTS_PER_MINUTE, WINDOW_COMMENTS_MS)) {
      throw new ApiError(429, 'Слишком много комментариев, подождите минуту.')
    }
    const id = randomUUID()
    const createdAt = now()
    db.prepare('INSERT INTO track_comments (id, key, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      rememberTrack(track),
      user.id,
      text,
      createdAt
    )
    return { id, user: publicUser(user), text, createdAt, mine: true }
  })

  route('DELETE', '/api/comments/:id', ({ params, user }) => {
    const row = db.prepare('SELECT user_id FROM track_comments WHERE id = ?').get(params.id) as { user_id: string } | undefined
    if (!row) throw new ApiError(404, 'Комментарий не найден.')
    if (row.user_id !== user.id) throw new ApiError(403, 'Удалить можно только свой комментарий.')
    db.prepare('DELETE FROM track_comments WHERE id = ?').run(params.id)
    return { ok: true }
  })

  route('GET', '/api/top/tracks', (): TopTrack[] => {
    const rows = db
      .prepare(
        `SELECT m.track, COUNT(*) AS likes FROM track_likes l JOIN track_meta m ON m.key = l.key
         GROUP BY l.key ORDER BY likes DESC, MAX(l.created_at) DESC LIMIT ?`
      )
      .all(TOP_LIMIT) as unknown as { track: string; likes: number }[]
    return rows.map((r) => ({ track: JSON.parse(r.track) as SharedTrack, likes: r.likes }))
  })

  route('GET', '/api/top/playlists', ({ user }): PublicPlaylistInfo[] => {
    const rows = db
      .prepare(
        `SELECT p.*, x.published_at FROM public_playlists x JOIN playlists p ON p.id = x.playlist_id
         ORDER BY (SELECT COUNT(*) FROM playlist_likes l WHERE l.playlist_id = p.id) DESC, x.published_at DESC LIMIT ?`
      )
      .all(TOP_LIMIT) as unknown as (PlaylistRow & { published_at: number })[]
    return rows.map((row) => publicInfo(row, user.id, row.published_at))
  })

  route('GET', '/api/public/playlists/:id', ({ params, user }): PublicPlaylist => {
    const { row, published } = publishedPlaylist(params.id)
    return { ...publicInfo(row, user.id, published), tracks: trackRows(row.id).map((t) => JSON.parse(t.data) as SharedTrack) }
  })

  route('PUT', '/api/public/playlists/:id/like', ({ params, user }) => {
    const { row } = publishedPlaylist(params.id)
    db.prepare('INSERT OR IGNORE INTO playlist_likes (playlist_id, user_id, created_at) VALUES (?, ?, ?)').run(row.id, user.id, now())
    return { ok: true }
  })

  route('DELETE', '/api/public/playlists/:id/like', ({ params, user }) => {
    db.prepare('DELETE FROM playlist_likes WHERE playlist_id = ? AND user_id = ?').run(params.id, user.id)
    return { ok: true }
  })

  route('PUT', '/api/playlists/:id/public', ({ params, user }) => {
    const row = ownerPlaylist(params.id, user.id)
    if (!trackRows(row.id).length) throw new ApiError(400, 'В пустом плейлисте нечего показывать.')
    db.prepare('INSERT OR IGNORE INTO public_playlists (playlist_id, published_at) VALUES (?, ?)').run(row.id, now())
    return { ok: true }
  })

  route('DELETE', '/api/playlists/:id/public', ({ params, user }) => {
    const row = ownerPlaylist(params.id, user.id)
    db.prepare('DELETE FROM public_playlists WHERE playlist_id = ?').run(row.id)
    db.prepare('DELETE FROM playlist_likes WHERE playlist_id = ?').run(row.id)
    return { ok: true }
  })

  route('GET', '/api/people', ({ query, user }): PeoplePage => {
    const offset = Math.max(0, Number.parseInt(query.get('offset') ?? '0', 10) || 0)
    const visible = `u.id <> ? AND NOT EXISTS (SELECT 1 FROM privacy p WHERE p.user_id = u.id AND p.searchable = 0)`
    const rows = db
      .prepare(`SELECT u.* FROM users u WHERE ${visible} ORDER BY u.nick_key LIMIT ? OFFSET ?`)
      .all(user.id, PEOPLE_PAGE, offset) as unknown as UserRow[]
    const { count } = db.prepare(`SELECT COUNT(*) AS count FROM users u WHERE ${visible}`).get(user.id) as { count: number }
    return { users: rows.map(publicUser), total: count }
  })

  route('GET', '/api/users', ({ query, user }) => {
    const q = (query.get('q') ?? '').trim().toLowerCase()
    if (q.length < SEARCH_MIN) return []
    const like = `${q.replace(/[\\%_]/g, '\\$&')}%`
    const rows = db
      .prepare(
        `SELECT * FROM users u WHERE u.nick_key LIKE ? ESCAPE '\\' AND u.id <> ?
           AND NOT EXISTS (SELECT 1 FROM privacy p WHERE p.user_id = u.id AND p.searchable = 0)
         ORDER BY u.nick_key LIMIT ?`
      )
      .all(like, user.id, SEARCH_LIMIT) as unknown as UserRow[]
    return rows.map(publicUser)
  })

  route('GET', '/api/users/:id', ({ params, user }): UserProfile => {
    const other = needUser(params.id)
    const relation = relationOf(user.id, other.id)
    const status = relation === 'friend' || relation === 'self' ? statusOf(other.id) : { online: false, listening: null }
    return {
      ...publicUser(other),
      relation,
      ...status,
      lastSeen: lastSeenFor(other.id, relation),
      activity: activityFor(other.id, relation),
      acceptsRequests: privacyOf(other.id).friendRequests
    }
  })

  route('GET', '/api/friends', ({ user }): FriendsView => {
    const list = (sql: string) => db.prepare(sql).all(user.id) as unknown as UserRow[]
    const friends = list('SELECT u.* FROM users u JOIN friends f ON f.friend_id = u.id WHERE f.user_id = ?')
    return {
      friends: friends.map((f) => ({ ...publicUser(f), ...statusOf(f.id), lastSeen: lastSeenFor(f.id, 'friend') })),
      incoming: list('SELECT u.* FROM users u JOIN friend_requests r ON r.from_id = u.id WHERE r.to_id = ?').map(publicUser),
      outgoing: list('SELECT u.* FROM users u JOIN friend_requests r ON r.to_id = u.id WHERE r.from_id = ?').map(publicUser)
    }
  })

  route('POST', '/api/friends/:id', ({ params, user }) => {
    const other = needUser(params.id)
    if (other.id === user.id) throw new ApiError(400, 'Себя в друзья добавить нельзя.')
    const relation = relationOf(user.id, other.id)
    if (relation === 'incoming') {
      db.prepare('DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?').run(other.id, user.id)
      const add = db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id) VALUES (?, ?)')
      add.run(user.id, other.id)
      add.run(other.id, user.id)
    } else if (relation === 'none') {
      if (!privacyOf(other.id).friendRequests) throw new ApiError(403, 'Этот человек не принимает заявки в друзья.')
      const { count } = db.prepare('SELECT COUNT(*) AS count FROM friend_requests WHERE from_id = ?').get(user.id) as {
        count: number
      }
      if (count >= MAX_OUTGOING_REQUESTS) throw new ApiError(429, 'Слишком много заявок без ответа.')
      db.prepare('INSERT INTO friend_requests (from_id, to_id, created_at) VALUES (?, ?, ?)').run(user.id, other.id, now())
    }
    return { relation: relationOf(user.id, other.id) }
  })

  route('DELETE', '/api/friends/:id', ({ params, user }) => {
    const removeRequest = db.prepare('DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?')
    const removeFriend = db.prepare('DELETE FROM friends WHERE user_id = ? AND friend_id = ?')
    const removeInvites = db.prepare('DELETE FROM playlist_invites WHERE invited_by = ? AND user_id = ?')
    for (const [a, b] of [
      [user.id, params.id],
      [params.id, user.id]
    ]) {
      removeRequest.run(a, b)
      removeFriend.run(a, b)
      removeInvites.run(a, b)
    }
    return { relation: relationOf(user.id, params.id) }
  })

  route('PUT', '/api/presence', async ({ json, user }) => {
    const body = await json()
    const privacy = privacyOf(user.id)
    // Плеер на другом компьютере мог не знать о новой настройке.
    if (!privacy.online) return { ok: true }
    const track = body.track ? publicTrack(body.track) : null
    db.prepare(
      `INSERT INTO presence (user_id, track, playing, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET track = excluded.track, playing = excluded.playing, updated_at = excluded.updated_at`
    ).run(user.id, track ? JSON.stringify(track) : null, body.playing === true ? 1 : 0, now())
    if (privacy.lastSeen !== 'nobody') {
      db.prepare(
        `INSERT INTO privacy (user_id, last_seen_at) VALUES (?, ?)
         ON CONFLICT(user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`
      ).run(user.id, now())
    }
    return { ok: true }
  })

  route('DELETE', '/api/presence', ({ user }) => {
    db.prepare('DELETE FROM presence WHERE user_id = ?').run(user.id)
    return { ok: true }
  })

  route('PUT', '/api/activity', async ({ json, user }) => {
    const snapshot = parseSnapshot(await json())
    if (!snapshot) throw new ApiError(400, 'Сводка активности указана неверно.')
    // Плеер на другом компьютере мог не знать, что показ уже выключен.
    const privacy = privacyOf(user.id)
    if (privacy.activity === 'nobody') return { ok: true }
    const saved = activityRow(user.id)
    if (saved && revealsPresence(privacy) && now() - saved.updated_at < ACTIVITY_QUIET_MS) return { ok: true }
    db.prepare(
      `INSERT INTO activity (user_id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).run(user.id, JSON.stringify(trimSnapshot(snapshot, privacy)), now())
    return { ok: true }
  })

  route('DELETE', '/api/activity', ({ user }) => {
    db.prepare('DELETE FROM activity WHERE user_id = ?').run(user.id)
    return { ok: true }
  })

  route('GET', '/api/playlists', ({ user }): SharedPlaylistInfo[] => {
    const rows = db
      .prepare(
        `SELECT p.* FROM playlists p JOIN playlist_members m ON m.playlist_id = p.id
         WHERE m.user_id = ? ORDER BY p.updated_at DESC`
      )
      .all(user.id) as unknown as PlaylistRow[]
    return rows.map(playlistInfo)
  })

  route('POST', '/api/playlists', async ({ json, user }) => {
    const body = await json()
    const name = cleanText(body.name, PLAYLIST_NAME_MAX, 'Название')
    if (!name) throw new ApiError(400, 'Укажите название плейлиста.')
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM playlists WHERE owner_id = ?').get(user.id) as { count: number }
    if (count >= MAX_OWN_PLAYLISTS) throw new ApiError(400, `Можно создать не больше ${MAX_OWN_PLAYLISTS} общих плейлистов.`)
    const id = randomUUID()
    db.prepare('INSERT INTO playlists (id, name, owner_id, updated_at) VALUES (?, ?, ?, ?)').run(id, name, user.id, now())
    db.prepare('INSERT INTO playlist_members (playlist_id, user_id) VALUES (?, ?)').run(id, user.id)
    if (body.tracks !== undefined) addTracks(id, body.tracks, user.id)
    return playlistInfo(memberPlaylist(id, user.id))
  })

  route('GET', '/api/playlists/:id', ({ params, user }): SharedPlaylist => {
    const row = memberPlaylist(params.id, user.id)
    return {
      ...playlistInfo(row),
      tracks: trackRows(row.id).map((t) => ({ ...(JSON.parse(t.data) as SharedTrack), addedBy: t.added_by }))
    }
  })

  route('PATCH', '/api/playlists/:id', async ({ params, json, user }) => {
    const row = ownerPlaylist(params.id, user.id)
    const name = cleanText((await json()).name, PLAYLIST_NAME_MAX, 'Название')
    if (!name) throw new ApiError(400, 'Укажите название плейлиста.')
    db.prepare('UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?').run(name, now(), row.id)
    return { ok: true }
  })

  route('DELETE', '/api/playlists/:id', ({ params, user }) => {
    const row = ownerPlaylist(params.id, user.id)
    db.prepare('DELETE FROM playlists WHERE id = ?').run(row.id)
    return { ok: true }
  })

  route('POST', '/api/playlists/:id/leave', ({ params, user }) => {
    const row = memberPlaylist(params.id, user.id)
    if (row.owner_id === user.id) throw new ApiError(400, 'Владелец не может выйти: плейлист можно только удалить.')
    db.prepare('DELETE FROM playlist_members WHERE playlist_id = ? AND user_id = ?').run(row.id, user.id)
    return { ok: true }
  })

  route('POST', '/api/playlists/:id/members', async ({ params, json, user }) => {
    const row = memberPlaylist(params.id, user.id)
    const { userId } = await json()
    if (typeof userId !== 'string' || !areFriends(user.id, userId)) {
      throw new ApiError(403, 'Пригласить можно только друга.')
    }
    const members = membersOf(row.id)
    if (members.some((m) => m.id === userId)) return { ...playlistInfo(row), invited: false }
    if (members.length >= MAX_PLAYLIST_MEMBERS) throw new ApiError(400, MEMBERS_LIMIT_TEXT)
    const mode = privacyOf(userId).playlistInvites
    if (mode === 'deny') throw new ApiError(403, 'Этот человек не принимает приглашения в плейлисты.')
    if (mode === 'ask') {
      db.prepare(
        'INSERT OR IGNORE INTO playlist_invites (playlist_id, user_id, invited_by, created_at) VALUES (?, ?, ?, ?)'
      ).run(row.id, userId, user.id, now())
      return { ...playlistInfo(row), invited: true }
    }
    db.prepare('INSERT OR IGNORE INTO playlist_members (playlist_id, user_id) VALUES (?, ?)').run(row.id, userId)
    touchPlaylist(row.id)
    return { ...playlistInfo(row), invited: false }
  })

  route('GET', '/api/invites', ({ user }): PlaylistInvite[] => {
    const rows = db
      .prepare(
        `SELECT p.*, i.invited_by, i.created_at FROM playlist_invites i JOIN playlists p ON p.id = i.playlist_id
         WHERE i.user_id = ? ORDER BY i.created_at DESC`
      )
      .all(user.id) as unknown as (PlaylistRow & { invited_by: string; created_at: number })[]
    return rows.map((row) => {
      const { id, name, trackCount, covers } = playlistInfo(row)
      return { playlist: { id, name, trackCount, covers }, from: publicUser(needUser(row.invited_by)), createdAt: row.created_at }
    })
  })

  route('POST', '/api/invites/:playlistId', ({ params, user }) => {
    const id = params.playlistId
    if (!db.prepare('SELECT 1 FROM playlist_invites WHERE playlist_id = ? AND user_id = ?').get(id, user.id)) {
      throw new ApiError(404, 'Приглашение не найдено.')
    }
    // Плейлист мог заполниться, пока приглашение ждало ответа.
    if (membersOf(id).length >= MAX_PLAYLIST_MEMBERS) throw new ApiError(400, MEMBERS_LIMIT_TEXT)
    db.prepare('INSERT OR IGNORE INTO playlist_members (playlist_id, user_id) VALUES (?, ?)').run(id, user.id)
    db.prepare('DELETE FROM playlist_invites WHERE playlist_id = ? AND user_id = ?').run(id, user.id)
    touchPlaylist(id)
    return { ok: true }
  })

  route('DELETE', '/api/invites/:playlistId', ({ params, user }) => {
    db.prepare('DELETE FROM playlist_invites WHERE playlist_id = ? AND user_id = ?').run(params.playlistId, user.id)
    return { ok: true }
  })

  route('POST', '/api/playlists/:id/tracks', async ({ params, json, user }) => {
    const row = memberPlaylist(params.id, user.id)
    addTracks(row.id, (await json()).tracks, user.id)
    return { ok: true }
  })

  route('POST', '/api/playlists/:id/tracks/remove', async ({ params, json, user }) => {
    const row = memberPlaylist(params.id, user.id)
    const { id } = await json()
    if (typeof id !== 'string') throw new ApiError(400, 'Не указан трек.')
    db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?').run(row.id, id)
    touchPlaylist(row.id)
    return { ok: true }
  })

  /** Срок хранения: что слушал человек и его старые входы незачем держать дольше, чем они нужны. */
  const cleanup = () => {
    db.prepare('DELETE FROM sessions WHERE seen_at < ?').run(now() - SESSION_TTL_MS)
    db.prepare('DELETE FROM presence WHERE updated_at < ?').run(now() - PRESENCE_TTL_MS)
    db.prepare('DELETE FROM activity WHERE updated_at < ?').run(now() - ACTIVITY_TTL_MS)
    db.prepare('UPDATE privacy SET last_seen_at = NULL WHERE last_seen_at < ?').run(now() - LAST_SEEN_TTL_MS)
    db.prepare(
      'DELETE FROM track_meta WHERE key NOT IN (SELECT key FROM track_likes) AND key NOT IN (SELECT key FROM track_comments)'
    ).run()
  }
  cleanup()
  const cleanupTimer = setInterval(cleanup, CLEANUP_EVERY_MS)
  cleanupTimer.unref()

  const headers = {
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'referrer-policy': 'no-referrer'
  }

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  const sendFile = (res: ServerResponse, name: string): boolean => {
    const match = name.match(FILE_NAME)
    const file = path.join(uploads, name)
    if (!match || !fs.existsSync(file)) return false
    res.writeHead(200, {
      ...headers,
      'content-type': FILE_TYPES[match[1]],
      'cache-control': 'public, max-age=31536000, immutable'
    })
    fs.createReadStream(file).pipe(res)
    return true
  }

  const clientIp = (req: IncomingMessage): string => {
    const forwarded = options.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : ''
    return forwarded || req.socket.remoteAddress || 'unknown'
  }

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://local')
    if (req.method === 'GET' && url.pathname.startsWith('/files/')) {
      if (sendFile(res, url.pathname.slice('/files/'.length))) return
      throw new ApiError(404, 'Файл не найден.')
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, name: 'nocta' })

    for (const r of routes) {
      if (r.method !== req.method) continue
      const match = url.pathname.match(r.pattern)
      if (!match) continue
      const ip = clientIp(req)
      if (!limiter.allow(`requests:${ip}`, limits.requestsPerMinute, WINDOW_REQUESTS_MS)) {
        throw new ApiError(429, 'Слишком много запросов, подождите минуту.')
      }
      const params = Object.fromEntries(r.keys.map((key, i) => [key, decodeURIComponent(match[i + 1])]))
      const ctx: Ctx = {
        req,
        res,
        params,
        query: url.searchParams,
        ip,
        user: r.open ? (undefined as unknown as UserRow) : authenticate(req),
        async json() {
          const raw = await readBody(req, JSON_LIMIT)
          try {
            const parsed: unknown = JSON.parse(raw.toString('utf8') || '{}')
            if (typeof parsed === 'object' && parsed !== null) return parsed as Record<string, unknown>
          } catch {
            // Ответ ниже общий для любого неправильного тела.
          }
          throw new ApiError(400, 'Запрос не удалось разобрать.')
        }
      }
      return send(res, 200, await r.handler(ctx))
    }
    throw new ApiError(404, 'Адрес не найден.')
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (res.headersSent) return res.destroy()
      if (e instanceof ApiError) return send(res, e.status, { error: e.message })
      if (e instanceof URIError) return send(res, 404, { error: 'Адрес не найден.' })
      // Подробности только в журнал сервера: клиенту незачем знать устройство программы.
      console.error(e)
      send(res, 500, { error: 'Внутренняя ошибка сервера.' })
    })
  })

  return {
    server,
    db,
    removeUser,
    cleanup,
    close: () =>
      new Promise((resolve) => {
        clearInterval(cleanupTimer)
        server.close(() => {
          db.close()
          resolve()
        })
        server.closeAllConnections()
      })
  }
}
