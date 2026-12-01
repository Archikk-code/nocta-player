import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createApp, type App } from '../server/app.ts'
import {
  COMMENT_MAX,
  COMMENTS_PER_MINUTE,
  DEFAULT_PRIVACY,
  draftProblem,
  profileProblem,
  PEOPLE_PAGE,
  publicTrack,
  serverOrigin,
  socialKey,
  IMAGE_LIMITS,
  MAX_PLAYLIST_MEMBERS,
  ONLINE_WINDOW_MS
} from '../server/protocol.ts'

const DATA = fs.mkdtempSync(path.join(tmpdir(), 'nocta-server-'))
let app: App
let base = ''
let clock = 1_800_000_000_000
let counter = 0

const options = {
  dataDir: DATA,
  scryptCost: 2 ** 10,
  now: () => clock,
  limits: { loginPerNick: 5, loginPerIp: 1000, registerPerIp: 1000, requestsPerMinute: 100000 }
}

async function start(): Promise<void> {
  app = createApp(options)
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
}

async function stop(): Promise<void> {
  await app.close()
}

before(start)
after(stop)

interface Reply {
  status: number
  body: any
  headers: Headers
}

async function api(method: string, url: string, body?: unknown, token?: string): Promise<Reply> {
  const raw = Buffer.isBuffer(body)
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {})
    },
    body: raw ? (body as BodyInit) : body !== undefined ? JSON.stringify(body) : undefined
  })
  const text = await res.text()
  let parsed: unknown = text
  try {
    parsed = JSON.parse(text)
  } catch {
    // Не JSON: файл или пустой ответ.
  }
  return { status: res.status, body: parsed, headers: res.headers }
}

const PASSWORD = 'correct horse battery'

async function user(prefix = 'user') {
  const nick = `${prefix}_${++counter}`
  const res = await api('POST', '/api/register', { nick, password: PASSWORD })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return { nick, token: res.body.token as string, id: res.body.user.id as string }
}

async function friends() {
  const a = await user()
  const b = await user()
  await api('POST', `/api/friends/${b.id}`, undefined, a.token)
  await api('POST', `/api/friends/${a.id}`, undefined, b.token)
  return { a, b }
}

const track = (n: number, extra = {}) => ({
  id: `deezer:${n}`,
  source: 'deezer',
  sourceId: String(n),
  title: `Трек ${n}`,
  artist: 'Исполнитель',
  ...extra
})

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)])

// Контракт

test('трек: путь к файлу никогда не уходит другим людям', () => {
  const shared = publicTrack({
    id: 'local:C:\\Users\\Имя\\Music\\a.mp3',
    source: 'local',
    sourceId: 'C:\\Users\\Имя\\Music\\a.mp3',
    filePath: 'C:\\Users\\Имя\\Music\\a.mp3',
    title: 'Песня',
    artist: 'Группа'
  })
  assert.equal(JSON.stringify(shared).includes('Users'), false)
  assert.equal(shared?.source, 'external')
  assert.equal(shared?.id, 'external:группа|песня')
})

test('черновик профиля: правила те же, что потом на сервере', () => {
  assert.match(draftProblem('ab', PASSWORD) ?? '', /Никнейм/)
  assert.match(draftProblem('имя', PASSWORD) ?? '', /Никнейм/)
  assert.match(draftProblem('good_nick', 'мало') ?? '', /Пароль/)
  assert.match(draftProblem('good_nick', 'x'.repeat(129)) ?? '', /Пароль/)
  assert.equal(draftProblem('good_nick', PASSWORD), null)
})

test('локальный профиль: те же ограничения, что на сервере', () => {
  assert.match(profileProblem({ nick: 'ab' }) ?? '', /Никнейм/)
  assert.match(profileProblem({ name: 'я'.repeat(41) }) ?? '', /Имя/)
  assert.match(profileProblem({ bio: 'я'.repeat(201) }) ?? '', /О себе/)
  assert.match(profileProblem({ accent: 'красный' }) ?? '', /Цвет/)
  assert.equal(profileProblem({ accent: '' }), null)
  assert.equal(profileProblem({ nick: 'good_nick', name: 'Анна', bio: 'Слушаю рэп', accent: '#ec4899' }), null)
  assert.equal(profileProblem({}), null)
})

test('трек: неизвестный источник и пустое название отклоняются', () => {
  assert.equal(publicTrack({ ...track(1), source: 'evil' }), null)
  assert.equal(publicTrack({ ...track(1), title: '   ' }), null)
  assert.equal(publicTrack(null), null)
  assert.equal(publicTrack('строка'), null)
})

test('трек: ссылки только https, лишние поля отбрасываются', () => {
  const shared = publicTrack({ ...track(1), cover: 'javascript:alert(1)', link: 'nocta://art/1', hacked: true })
  assert.equal(shared?.cover, undefined)
  assert.equal(shared?.link, undefined)
  assert.equal('hacked' in shared!, false)
})

test('трек: идентификатор от другого человека не может подменить адрес запроса', () => {
  for (const sourceId of ['../../me', '1/../../x', '1?client_id=x', '1#x', '1 2']) {
    assert.equal(publicTrack({ ...track(1), sourceId }), null, sourceId)
  }
  assert.equal(publicTrack({ ...track(1), source: 'audius', sourceId: 'D7KyD' })?.sourceId, 'D7KyD')
  assert.ok(publicTrack({ ...track(1), source: 'external', sourceId: 'группа|песня' }))
})

test('адрес сервера: пароль не уйдёт по открытому http', () => {
  assert.equal(serverOrigin('https://nocta.example.com/api'), 'https://nocta.example.com')
  assert.equal(serverOrigin('http://127.0.0.1:8787'), 'http://127.0.0.1:8787')
  assert.equal(serverOrigin('http://nocta.example.com'), null)
  assert.equal(serverOrigin('ftp://example.com'), null)
  assert.equal(serverOrigin('не адрес'), null)
})

// Регистрация и вход

test('регистрация: выдаёт токен и профиль без служебных полей', async () => {
  const res = await api('POST', '/api/register', { nick: `fresh_${++counter}`, password: PASSWORD })
  assert.equal(res.status, 200)
  assert.ok(res.body.token.length >= 40)
  assert.deepEqual(Object.keys(res.body.user).sort(), ['accent', 'avatar', 'banner', 'bio', 'id', 'name', 'nick'])
})

test('регистрация: неправильный никнейм отклоняется', async () => {
  for (const nick of ['ab', 'a'.repeat(25), 'с кириллицей', 'bad nick', 'a<b>c', '', 7, null]) {
    const res = await api('POST', '/api/register', { nick, password: PASSWORD })
    assert.equal(res.status, 400, String(nick))
  }
})

test('регистрация: слишком короткий и слишком длинный пароль отклоняются', async () => {
  assert.equal((await api('POST', '/api/register', { nick: `pw_${++counter}`, password: '1234567' })).status, 400)
  assert.equal((await api('POST', '/api/register', { nick: `pw_${++counter}`, password: 'a'.repeat(129) })).status, 400)
  assert.equal((await api('POST', '/api/register', { nick: `pw_${++counter}`, password: 12345678 })).status, 400)
})

test('регистрация: никнейм занят без учёта регистра', async () => {
  const nick = `Taken_${++counter}`
  await api('POST', '/api/register', { nick, password: PASSWORD })
  const res = await api('POST', '/api/register', { nick: nick.toLowerCase(), password: PASSWORD })
  assert.equal(res.status, 409)
})

test('пароли и токены в базе только в виде хешей', async () => {
  const secret = `уникальный-пароль-${++counter}`
  const res = await api('POST', '/api/register', { nick: `hash_${counter}`, password: secret })
  app.db.exec('PRAGMA wal_checkpoint(FULL)')
  const dump = fs.readdirSync(DATA).filter((f) => f.startsWith('nocta.db')).map((f) => fs.readFileSync(path.join(DATA, f)))
  const all = Buffer.concat(dump)
  assert.equal(all.includes(Buffer.from(secret)), false)
  assert.equal(all.includes(Buffer.from(res.body.token)), false)
  const row = app.db.prepare('SELECT password FROM users WHERE nick = ?').get(`hash_${counter}`) as { password: string }
  assert.match(row.password, /^scrypt\$/)
})

test('вход: верный пароль даёт новый рабочий токен, никнейм без учёта регистра', async () => {
  const u = await user('Login')
  const res = await api('POST', '/api/login', { nick: u.nick.toUpperCase(), password: PASSWORD })
  assert.equal(res.status, 200)
  assert.equal((await api('GET', '/api/me', undefined, res.body.token)).body.nick, u.nick)
})

test('вход: неверный пароль и неизвестный никнейм неотличимы', async () => {
  const u = await user()
  const wrong = await api('POST', '/api/login', { nick: u.nick, password: 'wrong-password' })
  const unknown = await api('POST', '/api/login', { nick: `nobody_${++counter}`, password: 'wrong-password' })
  assert.equal(wrong.status, 401)
  assert.equal(unknown.status, 401)
  assert.equal(wrong.body.error, unknown.body.error)
})

test('вход: перебор пароля останавливается, но других людей не затрагивает', async () => {
  const u = await user()
  const other = await user()
  for (let i = 0; i < 5; i++) await api('POST', '/api/login', { nick: u.nick, password: `guess-${i}-guess` })
  const blocked = await api('POST', '/api/login', { nick: u.nick, password: PASSWORD })
  assert.equal(blocked.status, 429)
  assert.equal((await api('POST', '/api/login', { nick: other.nick, password: PASSWORD })).status, 200)
  clock += 16 * 60_000
  assert.equal((await api('POST', '/api/login', { nick: u.nick, password: PASSWORD })).status, 200)
})

test('сессия: без токена и с поддельным токеном доступа нет', async () => {
  assert.equal((await api('GET', '/api/me')).status, 401)
  assert.equal((await api('GET', '/api/me', undefined, 'forged-token')).status, 401)
})

test('срок хранения: старые сессии и статусы стираются из базы', async () => {
  const u = await user()
  await api('PUT', '/api/presence', { playing: true, track: track(1) }, u.token)
  clock += 91 * 86_400_000
  app.cleanup()
  const count = (table: string) =>
    (app.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(u.id) as { n: number }).n
  assert.equal(count('sessions'), 0)
  assert.equal(count('presence'), 0)
})

test('сессия: выход отзывает токен', async () => {
  const u = await user()
  assert.equal((await api('POST', '/api/logout', undefined, u.token)).status, 200)
  assert.equal((await api('GET', '/api/me', undefined, u.token)).status, 401)
})

test('сессия: истекает после долгого простоя', async () => {
  const u = await user()
  clock += 91 * 86_400_000
  assert.equal((await api('GET', '/api/me', undefined, u.token)).status, 401)
})

test('смена пароля: нужен старый, другие устройства выходят', async () => {
  const u = await user()
  const second = await api('POST', '/api/login', { nick: u.nick, password: PASSWORD })
  const wrong = await api('POST', '/api/me/password', { current: 'не тот пароль', next: 'новый длинный пароль' }, u.token)
  assert.equal(wrong.status, 403)
  const ok = await api('POST', '/api/me/password', { current: PASSWORD, next: 'новый длинный пароль' }, u.token)
  assert.equal(ok.status, 200)
  assert.equal((await api('GET', '/api/me', undefined, second.body.token)).status, 401)
  assert.equal((await api('GET', '/api/me', undefined, u.token)).status, 200)
  assert.equal((await api('POST', '/api/login', { nick: u.nick, password: 'новый длинный пароль' })).status, 200)
})

// Профиль

test('профиль: имя, описание, цвет и никнейм меняются', async () => {
  const u = await user()
  const nick = `renamed_${++counter}`
  const res = await api('PATCH', '/api/me', { name: 'Ваня', bio: 'Слушаю всё подряд', accent: '#a855f7', nick }, u.token)
  assert.equal(res.status, 200)
  assert.equal(res.body.name, 'Ваня')
  assert.equal(res.body.nick, nick)
  assert.equal((await api('POST', '/api/login', { nick, password: PASSWORD })).status, 200)
})

test('профиль: чужой никнейм и неправильные значения отклоняются', async () => {
  const a = await user()
  const b = await user()
  assert.equal((await api('PATCH', '/api/me', { nick: a.nick.toUpperCase() }, b.token)).status, 409)
  assert.equal((await api('PATCH', '/api/me', { name: 'а'.repeat(41) }, a.token)).status, 400)
  assert.equal((await api('PATCH', '/api/me', { bio: 'б'.repeat(201) }, a.token)).status, 400)
  assert.equal((await api('PATCH', '/api/me', { accent: 'red; background:url(x)' }, a.token)).status, 400)
  assert.equal((await api('PATCH', '/api/me', { name: 5 }, a.token)).status, 400)
})

test('аватар: картинка сохраняется и отдаётся с жёсткими заголовками', async () => {
  const u = await user()
  const res = await api('PUT', '/api/me/avatar', PNG, u.token)
  assert.equal(res.status, 200)
  const file = await fetch(`${base}${res.body.avatar}`)
  assert.equal(file.status, 200)
  assert.equal(file.headers.get('content-type'), 'image/png')
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff')
  assert.ok(file.headers.get('content-security-policy')?.includes('sandbox'))
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG)
})

test('аватар: HTML под видом картинки и SVG не принимаются', async () => {
  const u = await user()
  for (const fake of ['<html><script>alert(1)</script>', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>']) {
    assert.equal((await api('PUT', '/api/me/avatar', Buffer.from(fake), u.token)).status, 415)
  }
})

test('аватар и баннер: размер ограничен', async () => {
  const u = await user()
  const big = Buffer.concat([PNG, Buffer.alloc(IMAGE_LIMITS.avatar)])
  assert.equal((await api('PUT', '/api/me/avatar', big, u.token)).status, 413)
  assert.equal((await api('PUT', '/api/me/banner', big, u.token)).status, 200)
})

test('аватар: замена и удаление стирают старый файл', async () => {
  const u = await user()
  const first = (await api('PUT', '/api/me/avatar', PNG, u.token)).body.avatar
  const second = (await api('PUT', '/api/me/avatar', PNG, u.token)).body.avatar
  assert.equal((await fetch(`${base}${first}`)).status, 404)
  await api('DELETE', '/api/me/avatar', undefined, u.token)
  assert.equal((await fetch(`${base}${second}`)).status, 404)
})

test('файлы: выйти из папки загрузок нельзя', async () => {
  for (const url of ['/files/..%2Fnocta.db', '/files/../nocta.db', '/files/%2e%2e%2fnocta.db', '/files/nocta.db']) {
    assert.equal((await api('GET', url)).status, 404, url)
  }
})

// Поиск и друзья

test('поиск: находит по началу никнейма, себя не показывает, паролей не отдаёт', async () => {
  const a = await user('Search')
  await user('Search')
  const res = await api('GET', '/api/users?q=sear', undefined, a.token)
  assert.equal(res.status, 200)
  assert.ok(res.body.length >= 1)
  assert.equal(res.body.some((u: { id: string }) => u.id === a.id), false)
  assert.equal(JSON.stringify(res.body).includes('scrypt'), false)
})

test('поиск: символы % и _ не работают как шаблон', async () => {
  const a = await user()
  assert.equal((await api('GET', '/api/users?q=%25%25', undefined, a.token)).body.length, 0)
  assert.equal((await api('GET', '/api/users?q=__', undefined, a.token)).body.length, 0)
})

test('поиск: слишком короткий запрос не перебирает всех', async () => {
  const a = await user()
  assert.equal((await api('GET', '/api/users?q=s', undefined, a.token)).body.length, 0)
})

test('друзья: заявка, принятие, отношения с обеих сторон', async () => {
  const a = await user()
  const b = await user()
  await api('POST', `/api/friends/${b.id}`, undefined, a.token)
  assert.equal((await api('GET', `/api/users/${b.id}`, undefined, a.token)).body.relation, 'outgoing')
  assert.equal((await api('GET', `/api/users/${a.id}`, undefined, b.token)).body.relation, 'incoming')
  const view = (await api('GET', '/api/friends', undefined, b.token)).body
  assert.equal(view.incoming[0].id, a.id)
  assert.equal(view.friends.length, 0)

  await api('POST', `/api/friends/${a.id}`, undefined, b.token)
  assert.equal((await api('GET', `/api/users/${b.id}`, undefined, a.token)).body.relation, 'friend')
  assert.equal((await api('GET', '/api/friends', undefined, a.token)).body.friends[0].id, b.id)
  assert.equal((await api('GET', '/api/friends', undefined, a.token)).body.outgoing.length, 0)
})

test('друзья: себя и несуществующего добавить нельзя', async () => {
  const a = await user()
  assert.equal((await api('POST', `/api/friends/${a.id}`, undefined, a.token)).status, 400)
  assert.equal((await api('POST', '/api/friends/00000000-0000-0000-0000-000000000000', undefined, a.token)).status, 404)
})

test('друзья: отклонение заявки и удаление работают с обеих сторон', async () => {
  const a = await user()
  const b = await user()
  await api('POST', `/api/friends/${b.id}`, undefined, a.token)
  await api('DELETE', `/api/friends/${a.id}`, undefined, b.token)
  assert.equal((await api('GET', '/api/friends', undefined, a.token)).body.outgoing.length, 0)

  const pair = await friends()
  await api('DELETE', `/api/friends/${pair.a.id}`, undefined, pair.b.token)
  assert.equal((await api('GET', '/api/friends', undefined, pair.a.token)).body.friends.length, 0)
})

test('статус: друг видит, что я слушаю', async () => {
  const { a, b } = await friends()
  await api('PUT', '/api/presence', { playing: true, track: track(1) }, a.token)
  const friend = (await api('GET', '/api/friends', undefined, b.token)).body.friends[0]
  assert.equal(friend.online, true)
  assert.equal(friend.listening.track.title, 'Трек 1')
  assert.equal(friend.listening.playing, true)
})

test('статус: посторонний не видит, что я слушаю и в сети ли я', async () => {
  const a = await user()
  const stranger = await user()
  await api('PUT', '/api/presence', { playing: true, track: track(1) }, a.token)
  const profile = (await api('GET', `/api/users/${a.id}`, undefined, stranger.token)).body
  assert.equal(profile.listening, null)
  assert.equal(profile.online, false)
})

test('статус: путь к файлу не доходит до друга', async () => {
  const { a, b } = await friends()
  const local = { id: 'local:C:\\Users\\Имя\\a.mp3', source: 'local', sourceId: 'x', filePath: 'C:\\Users\\Имя\\a.mp3', title: 'Свой', artist: 'Я' }
  await api('PUT', '/api/presence', { playing: true, track: local }, a.token)
  const body = JSON.stringify((await api('GET', '/api/friends', undefined, b.token)).body)
  assert.equal(body.includes('Users'), false)
  assert.ok(body.includes('Свой'))
})

test('статус: закрывшийся без прощания плеер считается вышедшим', async () => {
  const { a, b } = await friends()
  await api('PUT', '/api/presence', { playing: true, track: track(1) }, a.token)
  clock += ONLINE_WINDOW_MS + 1000
  const friend = (await api('GET', '/api/friends', undefined, b.token)).body.friends[0]
  assert.equal(friend.online, false)
  assert.equal(friend.listening, null)
})

// Общие плейлисты

async function sharedPlaylist(owner: { token: string }, tracks = [track(1)]) {
  const res = await api('POST', '/api/playlists', { name: 'Общий', tracks }, owner.token)
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body.id as string
}

test('плейлист: создание, приглашение друга, общий список', async () => {
  const { a, b } = await friends()
  const id = await sharedPlaylist(a)
  assert.equal((await api('GET', `/api/playlists/${id}`, undefined, b.token)).status, 404)
  assert.equal((await api('POST', `/api/playlists/${id}/members`, { userId: b.id }, a.token)).status, 200)
  const seen = (await api('GET', `/api/playlists/${id}`, undefined, b.token)).body
  assert.equal(seen.tracks[0].title, 'Трек 1')
  assert.equal(seen.members.length, 2)
  assert.equal((await api('GET', '/api/playlists', undefined, b.token)).body[0].id, id)
})

test('плейлист: участник добавляет и убирает треки, изменения видны всем', async () => {
  const { a, b } = await friends()
  const id = await sharedPlaylist(a)
  await api('POST', `/api/playlists/${id}/members`, { userId: b.id }, a.token)
  await api('POST', `/api/playlists/${id}/tracks`, { tracks: [track(2), track(1)] }, b.token)
  let seen = (await api('GET', `/api/playlists/${id}`, undefined, a.token)).body
  assert.deepEqual(seen.tracks.map((t: { title: string }) => t.title), ['Трек 1', 'Трек 2'])
  assert.equal(seen.tracks[1].addedBy, b.id)
  await api('POST', `/api/playlists/${id}/tracks/remove`, { id: 'deezer:1' }, b.token)
  seen = (await api('GET', `/api/playlists/${id}`, undefined, a.token)).body
  assert.deepEqual(seen.tracks.map((t: { title: string }) => t.title), ['Трек 2'])
})

test('плейлист: посторонний не читает, не меняет и не узнаёт о существовании', async () => {
  const a = await user()
  const stranger = await user()
  const id = await sharedPlaylist(a)
  assert.equal((await api('GET', `/api/playlists/${id}`, undefined, stranger.token)).status, 404)
  assert.equal((await api('POST', `/api/playlists/${id}/tracks`, { tracks: [track(9)] }, stranger.token)).status, 404)
  assert.equal((await api('PATCH', `/api/playlists/${id}`, { name: 'x' }, stranger.token)).status, 404)
  assert.equal((await api('DELETE', `/api/playlists/${id}`, undefined, stranger.token)).status, 404)
  assert.equal((await api('POST', `/api/playlists/${id}/members`, { userId: stranger.id }, stranger.token)).status, 404)
})

test('плейлист: пригласить можно только своего друга', async () => {
  const a = await user()
  const stranger = await user()
  const id = await sharedPlaylist(a)
  assert.equal((await api('POST', `/api/playlists/${id}/members`, { userId: stranger.id }, a.token)).status, 403)
})

test('плейлист: переименовать и удалить может только владелец', async () => {
  const { a, b } = await friends()
  const id = await sharedPlaylist(a)
  await api('POST', `/api/playlists/${id}/members`, { userId: b.id }, a.token)
  assert.equal((await api('PATCH', `/api/playlists/${id}`, { name: 'Новое' }, b.token)).status, 403)
  assert.equal((await api('DELETE', `/api/playlists/${id}`, undefined, b.token)).status, 403)
  assert.equal((await api('PATCH', `/api/playlists/${id}`, { name: 'Новое' }, a.token)).status, 200)
  assert.equal((await api('DELETE', `/api/playlists/${id}`, undefined, a.token)).status, 200)
  assert.equal((await api('GET', `/api/playlists/${id}`, undefined, b.token)).status, 404)
})

test('плейлист: участник может выйти, владелец нет', async () => {
  const { a, b } = await friends()
  const id = await sharedPlaylist(a)
  await api('POST', `/api/playlists/${id}/members`, { userId: b.id }, a.token)
  assert.equal((await api('POST', `/api/playlists/${id}/leave`, undefined, a.token)).status, 400)
  assert.equal((await api('POST', `/api/playlists/${id}/leave`, undefined, b.token)).status, 200)
  assert.equal((await api('GET', `/api/playlists/${id}`, undefined, b.token)).status, 404)
})

test('плейлист: неправильные треки отклоняются, путь к файлу не сохраняется', async () => {
  const a = await user()
  const id = await sharedPlaylist(a)
  assert.equal((await api('POST', `/api/playlists/${id}/tracks`, { tracks: 'строка' }, a.token)).status, 400)
  const local = { id: 'local:C:\\Users\\Имя\\a.mp3', source: 'local', sourceId: 'x', filePath: 'C:\\Users\\Имя\\a.mp3', title: 'Свой', artist: 'Я' }
  await api('POST', `/api/playlists/${id}/tracks`, { tracks: [local, { title: '' }] }, a.token)
  const seen = (await api('GET', `/api/playlists/${id}`, undefined, a.token)).body
  assert.equal(seen.tracks.length, 2)
  assert.equal(JSON.stringify(seen).includes('Users'), false)
})

test('плейлист: название проверяется', async () => {
  const a = await user()
  assert.equal((await api('POST', '/api/playlists', { name: '   ' }, a.token)).status, 400)
  assert.equal((await api('POST', '/api/playlists', { name: 'я'.repeat(81) }, a.token)).status, 400)
})

// Удаление аккаунта

test('удаление аккаунта: нужен пароль, данные и файлы стираются', async () => {
  const { a, b } = await friends()
  const avatar = (await api('PUT', '/api/me/avatar', PNG, a.token)).body.avatar
  const own = await sharedPlaylist(a)
  await api('POST', `/api/playlists/${own}/members`, { userId: b.id }, a.token)

  assert.equal((await api('POST', '/api/me/delete', { password: 'не тот пароль' }, a.token)).status, 403)
  assert.equal((await api('POST', '/api/me/delete', { password: PASSWORD }, a.token)).status, 200)

  assert.equal((await api('GET', '/api/me', undefined, a.token)).status, 401)
  assert.equal((await api('POST', '/api/login', { nick: a.nick, password: PASSWORD })).status, 401)
  assert.equal((await fetch(`${base}${avatar}`)).status, 404)
  assert.equal((await api('GET', '/api/friends', undefined, b.token)).body.friends.length, 0)
  assert.equal((await api('GET', `/api/playlists/${own}`, undefined, b.token)).status, 404)
})

// Приватность и активность

const DAY_MS = 86_400_000
const SNAP = {
  days: [{ date: '2026-10-28', listenSec: 600, screenSec: 300 }],
  trackCount: 1,
  tracks: [{ track: track(1), sec: 600 }]
}
const setPrivacy = (u: { token: string }, patch: object) => api('PATCH', '/api/me/privacy', patch, u.token)
const profileOf = async (id: string, viewer: { token: string }) => (await api('GET', `/api/users/${id}`, undefined, viewer.token)).body
const activityOf = async (id: string, viewer: { token: string }) => (await profileOf(id, viewer)).activity
const stored = (table: string, id: string) => app.db.prepare(`SELECT 1 FROM ${table} WHERE user_id = ?`).get(id)

async function sharing(audience: string) {
  const pair = await friends()
  await setPrivacy(pair.a, { activity: audience })
  await api('PUT', '/api/activity', SNAP, pair.a.token)
  return pair
}

test('приватность: значения по умолчанию и неверное значение', async () => {
  const a = await user()
  assert.deepEqual((await api('GET', '/api/me/privacy', undefined, a.token)).body, DEFAULT_PRIVACY)
  assert.equal((await setPrivacy(a, { lastSeen: 'x' })).status, 400)
  assert.equal((await setPrivacy(a, { searchable: 'да' })).status, 400)
  assert.equal((await setPrivacy(a, { playlistInvites: 'nobody' })).status, 400)
  assert.deepEqual((await api('GET', '/api/me/privacy', undefined, a.token)).body, DEFAULT_PRIVACY)
})

test('приватность: изменение сохраняет только названные поля и переживает перезапуск', async () => {
  const a = await user()
  const res = await setPrivacy(a, { activity: 'friends', unknown: 1 })
  assert.deepEqual(res.body, { ...DEFAULT_PRIVACY, activity: 'friends' })
  await stop()
  await start()
  assert.equal((await api('GET', '/api/me/privacy', undefined, a.token)).body.activity, 'friends')
})

test('приватность: без входа настройки недоступны', async () => {
  assert.equal((await api('GET', '/api/me/privacy')).status, 401)
  assert.equal((await api('PUT', '/api/activity', SNAP)).status, 401)
})

test('активность: по умолчанию никому, снимок не сохраняется', async () => {
  const { a, b } = await friends()
  assert.equal((await api('PUT', '/api/activity', SNAP, a.token)).status, 200)
  assert.equal(await activityOf(a.id, b), null)
  assert.equal(stored('activity', a.id), undefined)
})

test('активность: «друзья» видна другу, но не постороннему', async () => {
  const { a, b } = await sharing('friends')
  const stranger = await user()
  const seen = await activityOf(a.id, b)
  assert.equal(seen.days[0].listenSec, 600)
  assert.equal(seen.tracks[0].sec, 600)
  assert.equal(await activityOf(a.id, stranger), null)
})

test('активность: точное время обновления никому не отдаётся', async () => {
  const { a, b } = await sharing('friends')
  assert.equal(JSON.stringify(await activityOf(a.id, b)).includes(String(clock)), false)
  assert.equal('updatedAt' in (await activityOf(a.id, b)), false)
})

test('активность: при открытом статусе снимок обновляется сразу', async () => {
  const { a, b } = await sharing('friends')
  await api('PUT', '/api/activity', { ...SNAP, trackCount: 2 }, a.token)
  assert.equal((await activityOf(a.id, b)).trackCount, 2)
})

test('активность: при скрытом статусе снимок обновляется раз в сутки', async () => {
  const { a, b } = await sharing('friends')
  await setPrivacy(a, { online: false })
  await api('PUT', '/api/activity', { ...SNAP, trackCount: 2 }, a.token)
  assert.equal((await activityOf(a.id, b)).trackCount, 1)
  clock += DAY_MS + 1
  await api('PUT', '/api/activity', { ...SNAP, trackCount: 2 }, a.token)
  assert.equal((await activityOf(a.id, b)).trackCount, 2)
})

test('активность: рост цифр не выдаёт человека тем, кому закрыт последний заход', async () => {
  const { a } = await sharing('everyone')
  const stranger = await user()
  await api('PUT', '/api/activity', { ...SNAP, trackCount: 2 }, a.token)
  assert.equal((await activityOf(a.id, stranger)).trackCount, 1)
  await setPrivacy(a, { lastSeen: 'everyone' })
  await api('PUT', '/api/activity', { ...SNAP, trackCount: 2 }, a.token)
  assert.equal((await activityOf(a.id, stranger)).trackCount, 2)
})

test('активность: снятая галочка сразу удаляет данные с сервера', async () => {
  const { a, b } = await sharing('friends')
  await setPrivacy(a, { activityTracks: false, activityScreen: false })
  const { data } = app.db.prepare('SELECT data FROM activity WHERE user_id = ?').get(a.id) as { data: string }
  assert.equal(data.includes('Трек'), false)
  assert.equal(data.includes('trackCount'), false)
  assert.equal(data.includes('screenSec'), false)
  await setPrivacy(a, { activityTracks: true, activityScreen: true })
  const seen = await activityOf(a.id, b)
  assert.equal(seen.tracks, undefined)
  assert.equal(seen.days[0].screenSec, undefined)
})

test('активность: устаревший плеер не сохраняет скрытые поля', async () => {
  const { a } = await sharing('friends')
  await setPrivacy(a, { activityTracks: false })
  await api('PUT', '/api/activity', SNAP, a.token)
  const { data } = app.db.prepare('SELECT data FROM activity WHERE user_id = ?').get(a.id) as { data: string }
  assert.equal(data.includes('Трек'), false)
})

test('активность: «все» видна постороннему', async () => {
  const { a } = await sharing('everyone')
  const stranger = await user()
  assert.equal((await activityOf(a.id, stranger)).trackCount, 1)
})

test('активность: удаление из друзей закрывает доступ сразу', async () => {
  const { a, b } = await sharing('friends')
  await api('DELETE', `/api/friends/${a.id}`, undefined, b.token)
  assert.equal(await activityOf(a.id, b), null)
})

test('активность: выбор «никому» удаляет снимок, новая отправка ничего не хранит', async () => {
  const { a, b } = await sharing('friends')
  await setPrivacy(a, { activity: 'nobody' })
  assert.equal(stored('activity', a.id), undefined)
  await api('PUT', '/api/activity', SNAP, a.token)
  assert.equal(await activityOf(a.id, b), null)
  assert.equal(stored('activity', a.id), undefined)
})

test('активность: снятые галочки убирают поля при чтении', async () => {
  const { a, b } = await sharing('friends')
  await setPrivacy(a, { activityTracks: false })
  const noTracks = await activityOf(a.id, b)
  assert.equal(noTracks.tracks, undefined)
  assert.equal(noTracks.trackCount, undefined)
  assert.equal(noTracks.days[0].screenSec, 300)
  const other = await sharing('friends')
  await setPrivacy(other.a, { activityScreen: false })
  const noScreen = await activityOf(other.a.id, other.b)
  assert.equal(noScreen.days[0].screenSec, undefined)
  assert.equal(noScreen.tracks.length, 1)
})

test('активность: неверный снимок отвечает 400 и не заменяет старый', async () => {
  const { a, b } = await sharing('friends')
  assert.equal((await api('PUT', '/api/activity', { days: 'нет' }, a.token)).status, 400)
  assert.equal((await activityOf(a.id, b)).trackCount, 1)
})

test('активность: удаление снимка', async () => {
  const { a, b } = await sharing('friends')
  assert.equal((await api('DELETE', '/api/activity', undefined, a.token)).status, 200)
  assert.equal(await activityOf(a.id, b), null)
})

test('активность: снимок без обновления 7 дней удаляется', async () => {
  const { a, b } = await sharing('friends')
  clock += 8 * DAY_MS
  app.cleanup()
  assert.equal(stored('activity', a.id), undefined)
  assert.equal(await activityOf(a.id, b), null)
})

test('поиск: скрытый человек не находится, сам искать может', async () => {
  const hidden = await user('hidden')
  const other = await user('seeker')
  await setPrivacy(hidden, { searchable: false })
  const found = await api('GET', `/api/users?q=${hidden.nick}`, undefined, other.token)
  assert.deepEqual(found.body, [])
  const own = await api('GET', `/api/users?q=${other.nick}`, undefined, hidden.token)
  assert.equal(own.body[0].id, other.id)
})

test('заявки: при запрете новая заявка 403, встречная принимается', async () => {
  const a = await user()
  const b = await user()
  await setPrivacy(b, { friendRequests: false })
  assert.equal((await profileOf(b.id, a)).acceptsRequests, false)
  assert.equal((await api('POST', `/api/friends/${b.id}`, undefined, a.token)).status, 403)
  await api('POST', `/api/friends/${a.id}`, undefined, b.token)
  const res = await api('POST', `/api/friends/${b.id}`, undefined, a.token)
  assert.equal(res.body.relation, 'friend')
})

test('статус: скрытый онлайн не виден другу и стирает последний заход', async () => {
  const { a, b } = await friends()
  await api('PUT', '/api/presence', { playing: true, track: track(1) }, a.token)
  await setPrivacy(a, { online: false })
  await api('PUT', '/api/presence', { playing: true, track: track(1) }, a.token)
  const friend = (await api('GET', '/api/friends', undefined, b.token)).body.friends[0]
  assert.equal(friend.online, false)
  assert.equal(friend.listening, null)
  assert.equal(friend.lastSeen, null)
  assert.equal(stored('presence', a.id), undefined)
})

test('последний заход: друзья видят, посторонний нет', async () => {
  const { a, b } = await friends()
  const stranger = await user()
  await api('PUT', '/api/presence', { playing: false }, a.token)
  assert.equal((await api('GET', '/api/friends', undefined, b.token)).body.friends[0].lastSeen, clock)
  assert.equal((await profileOf(a.id, b)).lastSeen, clock)
  assert.equal((await profileOf(a.id, stranger)).lastSeen, null)
})

test('последний заход: «все» открывает, «никто» стирает и больше не пишет', async () => {
  const { a, b } = await friends()
  const stranger = await user()
  await setPrivacy(a, { lastSeen: 'everyone' })
  await api('PUT', '/api/presence', { playing: false }, a.token)
  assert.equal((await profileOf(a.id, stranger)).lastSeen, clock)
  await setPrivacy(a, { lastSeen: 'nobody' })
  await api('PUT', '/api/presence', { playing: false }, a.token)
  assert.equal((await profileOf(a.id, b)).lastSeen, null)
  const row = app.db.prepare('SELECT last_seen_at FROM privacy WHERE user_id = ?').get(a.id) as { last_seen_at: number | null }
  assert.equal(row.last_seen_at, null)
})

test('последний заход: после выхода из сети остаётся, старше 30 дней удаляется', async () => {
  const { a, b } = await friends()
  await api('PUT', '/api/presence', { playing: false }, a.token)
  const seen = clock
  clock += ONLINE_WINDOW_MS * 2
  const friend = (await api('GET', '/api/friends', undefined, b.token)).body.friends[0]
  assert.equal(friend.online, false)
  assert.equal(friend.lastSeen, seen)
  clock += 31 * DAY_MS
  app.cleanup()
  assert.equal((await profileOf(a.id, b)).lastSeen, null)
})

test('профиль: удаление уносит настройки и снимок', async () => {
  const { a } = await sharing('friends')
  app.removeUser(a.id)
  assert.equal(stored('privacy', a.id), undefined)
  assert.equal(stored('activity', a.id), undefined)
})

// Приглашения в плейлисты

async function invitation(mode: string) {
  const { a, b } = await friends()
  await setPrivacy(b, { playlistInvites: mode })
  const id = (await api('POST', '/api/playlists', { name: 'Вместе', tracks: [track(1)] }, a.token)).body.id as string
  const sent = await api('POST', `/api/playlists/${id}/members`, { userId: b.id }, a.token)
  return { a, b, id, sent }
}
const invitesOf = async (u: { token: string }) => (await api('GET', '/api/invites', undefined, u.token)).body
const canOpen = async (id: string, u: { token: string }) => (await api('GET', `/api/playlists/${id}`, undefined, u.token)).status === 200

test('приглашения: «сразу» добавляет как раньше', async () => {
  const { b, id, sent } = await invitation('allow')
  assert.equal(sent.status, 200)
  assert.equal(sent.body.invited, false)
  assert.equal(sent.body.members.length, 2)
  assert.equal(await canOpen(id, b), true)
  assert.deepEqual(await invitesOf(b), [])
})

test('приглашения: «спрашивать» не добавляет до согласия', async () => {
  const { a, b, id, sent } = await invitation('ask')
  assert.equal(sent.body.invited, true)
  assert.equal(sent.body.members.length, 1)
  assert.equal(await canOpen(id, b), false)
  const [invite] = await invitesOf(b)
  assert.equal(invite.playlist.id, id)
  assert.equal(invite.playlist.name, 'Вместе')
  assert.equal(invite.playlist.trackCount, 1)
  assert.equal(invite.from.id, a.id)
  assert.equal((await api('POST', `/api/invites/${id}`, undefined, b.token)).status, 200)
  assert.equal(await canOpen(id, b), true)
  assert.deepEqual(await invitesOf(b), [])
})

test('приглашения: повторное приглашение не создаёт второе', async () => {
  const { a, b, id } = await invitation('ask')
  await api('POST', `/api/playlists/${id}/members`, { userId: b.id }, a.token)
  assert.equal((await invitesOf(b)).length, 1)
})

test('приглашения: отклонение не добавляет и убирает из списка', async () => {
  const { b, id } = await invitation('ask')
  assert.equal((await api('DELETE', `/api/invites/${id}`, undefined, b.token)).status, 200)
  assert.equal(await canOpen(id, b), false)
  assert.deepEqual(await invitesOf(b), [])
})

test('приглашения: «никто» отвечает 403 и удаляет ожидающие', async () => {
  const { sent } = await invitation('deny')
  assert.equal(sent.status, 403)
  const pending = await invitation('ask')
  await setPrivacy(pending.b, { playlistInvites: 'deny' })
  assert.deepEqual(await invitesOf(pending.b), [])
})

test('приглашения: чужое приглашение принять нельзя', async () => {
  const { id } = await invitation('ask')
  const stranger = await user()
  assert.equal((await api('POST', `/api/invites/${id}`, undefined, stranger.token)).status, 404)
  assert.equal(await canOpen(id, stranger), false)
})

test('приглашения: предел участников проверяется при принятии', async () => {
  const { b, id } = await invitation('ask')
  const insert = app.db.prepare('INSERT INTO playlist_members (playlist_id, user_id) VALUES (?, ?)')
  for (let i = 1; i < MAX_PLAYLIST_MEMBERS; i++) insert.run(id, (await user()).id)
  assert.equal((await api('POST', `/api/invites/${id}`, undefined, b.token)).status, 400)
  assert.equal(await canOpen(id, b), false)
})

test('приглашения: удаление из друзей отменяет их', async () => {
  const { a, b } = await invitation('ask')
  await api('DELETE', `/api/friends/${b.id}`, undefined, a.token)
  assert.deepEqual(await invitesOf(b), [])
})

test('приглашения: удаление плейлиста отменяет их', async () => {
  const { a, b, id } = await invitation('ask')
  await api('DELETE', `/api/playlists/${id}`, undefined, a.token)
  assert.deepEqual(await invitesOf(b), [])
})

// Устойчивость

test('запрос: сломанный JSON, большое тело и неизвестный адрес дают понятный ответ', async () => {
  const a = await user()
  const res = await fetch(`${base}/api/login`, { method: 'POST', body: '{сломано' })
  assert.equal(res.status, 400)
  assert.equal((await api('POST', '/api/login', { nick: 'a'.repeat(2_000_000) })).status, 413)
  assert.equal((await api('GET', '/api/nothing', undefined, a.token)).status, 404)
  assert.equal((await api('DELETE', '/api/register')).status, 404)
})

test('ошибка внутри не раскрывает подробностей', async () => {
  const a = await user()
  const res = await api('GET', `/api/users/${'%00'.repeat(3)}`, undefined, a.token)
  assert.equal(JSON.stringify(res.body).includes('node:'), false)
  assert.equal(JSON.stringify(res.body).includes('.ts'), false)
})

test('данные и вход переживают перезапуск сервера', async () => {
  const u = await user()
  await api('PATCH', '/api/me', { name: 'Постоянный' }, u.token)
  await stop()
  await start()
  assert.equal((await api('GET', '/api/me', undefined, u.token)).body.name, 'Постоянный')
})

// Общие лайки, комментарии, публичные плейлисты

const socialUrl = (t: { title: string; artist: string }) => `/api/tracks/social?key=${encodeURIComponent(socialKey(t))}`

test('ключ песни общий для всех сервисов и изданий', () => {
  const key = socialKey({ title: 'Dreams', artist: 'Fleetwood Mac' })
  assert.equal(socialKey({ title: 'Dreams - 2004 Remaster', artist: 'Fleetwood Mac' }), key)
  assert.equal(socialKey({ title: 'DREAMS (feat. Кто-то)', artist: 'Fleetwood Mac, Stevie Nicks' }), key)
  assert.notEqual(socialKey({ title: 'Dreams', artist: 'The Cranberries' }), key)
})

test('лайки: счётчик общий, кто поставил, не раскрывается', async () => {
  const a = await user()
  const b = await user()
  const song = track(901, { title: 'Общая песня', artist: 'Группа' })
  const onOtherService = track(902, { id: 'soundcloud:7', source: 'soundcloud', sourceId: '7', title: 'Общая песня', artist: 'Группа' })
  assert.equal((await api('POST', '/api/me/likes', { add: [song] }, a.token)).status, 200)
  assert.equal((await api('POST', '/api/me/likes', { add: [onOtherService] }, b.token)).status, 200)

  const seen = await api('GET', socialUrl(song), undefined, b.token)
  assert.equal(seen.body.likes, 2)
  assert.equal(seen.body.liked, true)
  assert.equal(JSON.stringify(seen.body).includes(a.nick), false)

  await api('POST', '/api/me/likes', { remove: [socialKey(song)] }, a.token)
  assert.equal((await api('GET', socialUrl(song), undefined, a.token)).body.likes, 1)
  assert.equal((await api('GET', socialUrl(song), undefined, a.token)).body.liked, false)
})

test('лайки: повтор не накручивает счётчик, список своих лайков возвращается', async () => {
  const u = await user()
  const song = track(903, { title: 'Повтор', artist: 'Группа' })
  await api('POST', '/api/me/likes', { add: [song] }, u.token)
  await api('POST', '/api/me/likes', { add: [song] }, u.token)
  assert.equal((await api('GET', socialUrl(song), undefined, u.token)).body.likes, 1)
  assert.deepEqual((await api('GET', '/api/me/likes', undefined, u.token)).body, [socialKey(song)])
})

test('лайки: без входа ничего не видно', async () => {
  assert.equal((await api('GET', socialUrl(track(1)))).status, 401)
})

test('лайки: путь к файлу не попадает на сервер', async () => {
  const u = await user()
  const file = { id: 'local:C:\\Users\\Имя\\a.mp3', source: 'local', sourceId: 'C:\\Users\\Имя\\a.mp3', filePath: 'C:\\Users\\Имя\\a.mp3', title: 'Своя', artist: 'Группа 904' }
  await api('POST', '/api/me/likes', { add: [file] }, u.token)
  const { body } = await api('GET', '/api/top/tracks', undefined, u.token)
  const mine = body.find((t: any) => t.track.artist === 'Группа 904')
  assert.ok(mine)
  assert.equal(JSON.stringify(mine).includes('Users'), false)
})

test('комментарии: видны всем, автор указан, свежие сверху', async () => {
  const a = await user()
  const b = await user()
  const song = track(905, { title: 'Обсуждаемая', artist: 'Группа' })
  const first = await api('POST', '/api/tracks/comments', { track: song, text: 'Первый' }, a.token)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  clock += 1000
  await api('POST', '/api/tracks/comments', { track: song, text: 'Второй' }, b.token)

  const { body } = await api('GET', socialUrl(song), undefined, a.token)
  assert.deepEqual(body.comments.map((c: any) => c.text), ['Второй', 'Первый'])
  assert.equal(body.comments[1].user.nick, a.nick)
  assert.equal(body.comments[1].mine, true)
  assert.equal(body.comments[0].mine, false)
})

test('комментарии: пустой и слишком длинный не проходят', async () => {
  const u = await user()
  const song = track(906)
  assert.equal((await api('POST', '/api/tracks/comments', { track: song, text: '   ' }, u.token)).status, 400)
  const long = 'я'.repeat(COMMENT_MAX + 1)
  assert.equal((await api('POST', '/api/tracks/comments', { track: song, text: long }, u.token)).status, 400)
})

test('комментарии: удалить может только автор', async () => {
  const a = await user()
  const b = await user()
  const song = track(907, { title: 'Удаляемая', artist: 'Группа' })
  const { body: comment } = await api('POST', '/api/tracks/comments', { track: song, text: 'Текст' }, a.token)
  assert.equal((await api('DELETE', `/api/comments/${comment.id}`, undefined, b.token)).status, 403)
  assert.equal((await api('DELETE', `/api/comments/${comment.id}`, undefined, a.token)).status, 200)
  assert.equal((await api('GET', socialUrl(song), undefined, a.token)).body.comments.length, 0)
})

test('комментарии: чаще лимита нельзя, через минуту снова можно', async () => {
  const u = await user()
  const song = track(908)
  for (let i = 0; i < COMMENTS_PER_MINUTE; i++) {
    assert.equal((await api('POST', '/api/tracks/comments', { track: song, text: `Номер ${i}` }, u.token)).status, 200)
  }
  assert.equal((await api('POST', '/api/tracks/comments', { track: song, text: 'Лишний' }, u.token)).status, 429)
  clock += 61_000
  assert.equal((await api('POST', '/api/tracks/comments', { track: song, text: 'Снова' }, u.token)).status, 200)
})

test('удаление человека убирает его лайки и комментарии', async () => {
  const u = await user()
  const song = track(909, { title: 'Память', artist: 'Группа' })
  await api('POST', '/api/me/likes', { add: [song] }, u.token)
  await api('POST', '/api/tracks/comments', { track: song, text: 'След' }, u.token)
  const other = await user()
  app.removeUser(u.id)
  const { body } = await api('GET', socialUrl(song), undefined, other.token)
  assert.equal(body.likes, 0)
  assert.equal(body.comments.length, 0)
})

test('топ треков: самые лайкнутые выше', async () => {
  const [a, b] = [await user(), await user()]
  const hit = track(910, { title: 'Хит недели', artist: 'Топ' })
  const other = track(911, { title: 'Просто песня', artist: 'Топ' })
  await api('POST', '/api/me/likes', { add: [hit, other] }, a.token)
  await api('POST', '/api/me/likes', { add: [hit] }, b.token)
  const { body } = await api('GET', '/api/top/tracks', undefined, a.token)
  const titles = body.map((t: any) => t.track.title)
  assert.ok(titles.indexOf('Хит недели') < titles.indexOf('Просто песня'))
  assert.equal(body.find((t: any) => t.track.title === 'Хит недели').likes, 2)
})

test('публичный плейлист: виден всем, только владелец публикует, лайки считаются', async () => {
  const owner = await user()
  const stranger = await user()
  const { body: playlist } = await api('POST', '/api/playlists', { name: 'Для всех', tracks: [track(912)] }, owner.token)

  assert.equal((await api('GET', `/api/public/playlists/${playlist.id}`, undefined, stranger.token)).status, 404)
  assert.equal((await api('PUT', `/api/playlists/${playlist.id}/public`, undefined, stranger.token)).status, 404)
  assert.equal((await api('PUT', `/api/playlists/${playlist.id}/public`, undefined, owner.token)).status, 200)

  const opened = await api('GET', `/api/public/playlists/${playlist.id}`, undefined, stranger.token)
  assert.equal(opened.status, 200)
  assert.equal(opened.body.tracks.length, 1)
  assert.equal(opened.body.owner.nick, owner.nick)
  assert.equal(opened.body.liked, false)

  await api('PUT', `/api/public/playlists/${playlist.id}/like`, undefined, stranger.token)
  const top = (await api('GET', '/api/top/playlists', undefined, owner.token)).body.find((p: any) => p.id === playlist.id)
  assert.equal(top.likes, 1)
  assert.equal(top.trackCount, 1)

  assert.equal((await api('GET', `/api/playlists/${playlist.id}`, undefined, owner.token)).body.public, true)
  await api('DELETE', `/api/public/playlists/${playlist.id}/like`, undefined, stranger.token)
  await api('DELETE', `/api/playlists/${playlist.id}/public`, undefined, owner.token)
  assert.equal((await api('GET', `/api/public/playlists/${playlist.id}`, undefined, stranger.token)).status, 404)
})

test('публичный плейлист: пустой опубликовать нельзя, закрытый не попадает в топ', async () => {
  const owner = await user()
  const { body: empty } = await api('POST', '/api/playlists', { name: 'Пустой' }, owner.token)
  assert.equal((await api('PUT', `/api/playlists/${empty.id}/public`, undefined, owner.token)).status, 400)
  const { body: top } = await api('GET', '/api/top/playlists', undefined, owner.token)
  assert.equal(top.some((p: any) => p.id === empty.id), false)
})

test('список людей: все, кто разрешил находить себя, постранично', async () => {
  const a = await user('people')
  const hidden = await user('people')
  const me = await user('people')
  await api('PATCH', '/api/me/privacy', { searchable: false }, hidden.token)
  const { body } = await api('GET', '/api/people?offset=0', undefined, me.token)
  const nicks = body.users.map((u: any) => u.nick)
  assert.ok(body.total >= 1)
  assert.ok(nicks.includes(a.nick) || body.users.length === PEOPLE_PAGE)
  assert.equal(nicks.includes(hidden.nick), false)
  assert.equal(nicks.includes(me.nick), false)
})
