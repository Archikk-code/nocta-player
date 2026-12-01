import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { nsecEncode } from 'nostr-tools/nip19'
import { answeredRequest, fitToSize, inviteCode, MESSAGE_MAX, parseFriendMessage, parseInvite, parseLayout, PROFILE_BLOCKS, RELAY_BODY_MAX } from '../src/shared/friends.ts'

const pub = () => getPublicKey(generateSecretKey())

test('код друга: туда и обратно, с именем', () => {
  const pubkey = pub()
  const code = inviteCode(pubkey, 'Петя')
  assert.match(code, /^nocta-friend:npub1[0-9a-z]+:/)
  assert.deepEqual(parseInvite(code), { pubkey, name: 'Петя' })
})

test('код находится внутри текста, который переслали целиком', () => {
  const pubkey = pub()
  const text = `Добавь меня в Nocta:\n${inviteCode(pubkey, 'Маша К.')}\nжду`
  assert.deepEqual(parseInvite(text), { pubkey, name: 'Маша К.' })
})

test('код без имени тоже подходит', () => {
  const pubkey = pub()
  assert.deepEqual(parseInvite(inviteCode(pubkey, '')), { pubkey, name: '' })
})

test('имя в коде обрезается до допустимой длины', () => {
  const pubkey = pub()
  assert.equal([...parseInvite(inviteCode(pubkey, 'я'.repeat(100))).name].length, 40)
})

test('кривой код, чужой формат и свой код дают понятную ошибку', () => {
  const pubkey = pub()
  assert.throws(() => parseInvite('привет'), /Код друга не найден/)
  assert.throws(() => parseInvite('nocta-friend:npub1qqqqqqqq:x'), /повреждён/)
  assert.throws(() => parseInvite(inviteCode(pubkey, 'Я'), pubkey), /ваш собственный код/)
})

test('закрытый ключ вместо кода не принимается и не попадает в ошибку', () => {
  const nsec = nsecEncode(generateSecretKey())
  assert.throws(
    () => parseInvite(`nocta-friend:${nsec}:Вася`),
    (e: Error) => /закрытый ключ/.test(e.message) && !e.message.includes(nsec)
  )
})

const base = { id: 'a1b2c3d4e5f60718', at: Date.now() }

test('заявка: карточка проверяется, лишнее и неверное отбрасывается', () => {
  const msg = parseFriendMessage({
    ...base,
    t: 'request',
    card: { nick: 'petya_99', name: '  Петя  ', accent: '#ff00aa', avatar: 'data:image/jpeg;base64,AAAA', extra: 1 }
  })
  assert.deepEqual(msg, {
    ...base,
    t: 'request',
    card: { nick: 'petya_99', name: 'Петя', accent: '#ff00aa', avatar: 'data:image/jpeg;base64,AAAA' }
  })
  const bad = parseFriendMessage({ ...base, t: 'request', card: { nick: 'плохой ник', name: 'x', accent: 'red', avatar: 'https://x/y.png' } })
  assert.deepEqual(bad, { ...base, t: 'request', card: { name: 'x' } })
})

test('сообщение без id, с чужим типом или не объект не проходит', () => {
  assert.equal(parseFriendMessage({ t: 'request', at: Date.now(), card: { name: 'x' } }), null)
  assert.equal(parseFriendMessage({ ...base, t: 'unknown' }), null)
  assert.equal(parseFriendMessage('строка'), null)
  assert.equal(parseFriendMessage(null), null)
  assert.equal(parseFriendMessage({ ...base, at: 'вчера', t: 'remove' }), null)
})

test('слишком большое сообщение отбрасывается целиком', () => {
  const huge = { ...base, t: 'request', card: { name: 'x', avatar: `data:image/jpeg;base64,${'A'.repeat(MESSAGE_MAX)}` } }
  assert.equal(parseFriendMessage(huge), null)
})

test('установка связи: только описание сеанса или кандидат нужной формы', () => {
  const offer = parseFriendMessage({ ...base, t: 'signal', kind: 'offer', sdp: 'v=0\r\n' })
  assert.deepEqual(offer, { ...base, t: 'signal', kind: 'offer', sdp: 'v=0\r\n' })
  const cand = parseFriendMessage({ ...base, t: 'signal', kind: 'candidate', candidate: { candidate: 'candidate:1 1 udp', sdpMid: '0', sdpMLineIndex: 0 } })
  assert.equal(cand?.t, 'signal')
  assert.equal(parseFriendMessage({ ...base, t: 'signal', kind: 'offer' }), null)
  assert.equal(parseFriendMessage({ ...base, t: 'signal', kind: 'hack', sdp: 'x' }), null)
})

test('удаление из друзей и принятие заявки разбираются', () => {
  assert.equal(parseFriendMessage({ ...base, t: 'remove' })?.t, 'remove')
  assert.equal(parseFriendMessage({ ...base, t: 'accept', card: { name: 'Маша' } })?.t, 'accept')
})

test('привет другу: пустое сообщение, только конверт', () => {
  assert.deepEqual(parseFriendMessage({ ...base, t: 'hello', extra: 'x' }), { ...base, t: 'hello' })
})

test('статус: в сети и что играет, путь к своему файлу не уходит', () => {
  const track = { id: 'local:1', source: 'local', sourceId: 'x', title: 'Песня', artist: 'Я', filePath: 'C:\Users\me\song.mp3' }
  const msg = parseFriendMessage({ ...base, t: 'presence', online: true, listening: { track, playing: true } })
  assert.equal(msg?.t, 'presence')
  const listening = msg?.t === 'presence' ? msg.listening : null
  assert.equal(listening?.playing, true)
  assert.equal(listening?.track?.title, 'Песня')
  assert.ok(!JSON.stringify(msg).includes('Users'))
})

test('статус без трека и «не в сети» разбираются, кривой трек превращается в пустой', () => {
  assert.deepEqual(parseFriendMessage({ ...base, t: 'presence', online: false, listening: null }), { ...base, t: 'presence', online: false, listening: null })
  const odd = parseFriendMessage({ ...base, t: 'presence', online: true, listening: { track: { title: '' }, playing: 'да' } })
  assert.deepEqual(odd, { ...base, t: 'presence', online: true, listening: { track: null, playing: false } })
  assert.equal(parseFriendMessage({ ...base, t: 'presence', online: 'да' }), null)
})

test('имя в коде читается как есть: кириллица без процентов, пробелы подчёркиванием', () => {
  const pubkey = pub()
  const code = inviteCode(pubkey, 'Аня Петрова')
  assert.ok(code.endsWith(':Аня_Петрова'), code)
  assert.equal(parseInvite(code).name, 'Аня Петрова')
  assert.equal(parseInvite(`nocta-friend:${code.split(':')[1]}:%D0%90%D0%BD%D1%8F`).name, 'Аня')
})

test('профиль друга: «о себе», аватар и баннер проходят, чужое и лишнее отбрасывается', () => {
  const img = 'data:image/jpeg;base64,' + 'A'.repeat(1000)
  const msg = parseFriendMessage({
    ...base,
    t: 'profile',
    profile: { nick: 'anya_1', name: 'Аня', bio: ' Люблю рок ', accent: '#123456', avatar: img, banner: img, password: 'x' }
  })
  assert.deepEqual(msg, { ...base, t: 'profile', profile: { nick: 'anya_1', name: 'Аня', bio: 'Люблю рок', accent: '#123456', avatar: img, banner: img } })
  const bad = parseFriendMessage({ ...base, t: 'profile', profile: { name: 'Аня', avatar: 'https://evil/x.png', banner: 'data:image/svg+xml;base64,AAAA' } })
  assert.deepEqual(bad, { ...base, t: 'profile', profile: { name: 'Аня' } })
})

test('профиль с большим баннером проходит, хотя обычное сообщение такого размера отбрасывается', () => {
  const banner = 'data:image/jpeg;base64,' + 'A'.repeat(150_000)
  const msg = parseFriendMessage({ ...base, t: 'profile', profile: { name: 'Аня', banner } })
  assert.equal(msg?.t === 'profile' && msg.profile.banner?.length, banner.length)
  const huge = 'data:image/jpeg;base64,' + 'A'.repeat(400_000)
  assert.equal(parseFriendMessage({ ...base, t: 'profile', profile: { name: 'Аня', banner: huge } }), null)
})

test('чат: текст обрезается по краям, длинный и пустой не проходят', () => {
  assert.deepEqual(parseFriendMessage({ ...base, t: 'chat', text: '  Привет!  ' }), { ...base, t: 'chat', text: 'Привет!' })
  assert.equal(parseFriendMessage({ ...base, t: 'chat', text: '   ' }), null)
  assert.equal(parseFriendMessage({ ...base, t: 'chat', text: 'я'.repeat(2001) }), null)
  assert.equal(parseFriendMessage({ ...base, t: 'chat' }), null)
})

test('чат: пересланный трек проверяется, путь к файлу не проходит', () => {
  const track = { id: 'soundcloud:1', source: 'soundcloud', sourceId: '1', title: 'Песня', artist: 'Я', filePath: 'C:\Users\me\a.mp3' }
  const msg = parseFriendMessage({ ...base, t: 'chat', track })
  assert.equal(msg?.t === 'chat' && msg.track?.title, 'Песня')
  assert.ok(!JSON.stringify(msg).includes('Users'))
  assert.equal(parseFriendMessage({ ...base, t: 'chat', track: { title: '' } }), null)
})

test('подтверждение доставки: только список id нужной формы', () => {
  const ids = ['a1b2c3d4e5f60718', 'b1b2c3d4e5f60718']
  assert.deepEqual(parseFriendMessage({ ...base, t: 'ack', ids: [...ids, 'плохой'] }), { ...base, t: 'ack', ids })
  assert.equal(parseFriendMessage({ ...base, t: 'ack', ids: [] }), null)
})

test('комната: состояние ведущего с треком, позицией и участниками', () => {
  const k = 'a'.repeat(64)
  const msg = parseFriendMessage({
    ...base,
    t: 'room',
    op: 'state',
    room: 'c1c2c3c4c5c6c7c8',
    state: {
      track: { id: 'soundcloud:1', source: 'soundcloud', sourceId: '1', title: 'Песня', artist: 'Я' },
      position: 61.5,
      playing: true,
      queue: [{ id: 'soundcloud:2', source: 'soundcloud', sourceId: '2', title: 'Следующая', artist: 'Я', filePath: 'C:\секрет.mp3' }]
    },
    members: [{ pubkey: k, name: 'Аня', accent: '#ff0000' }, 'плохой', { pubkey: 'плохой', name: 'x' }],
    options: { name: 'Вечер', allowAdd: true, locked: 'да' }
  })
  assert.equal(msg?.t, 'room')
  if (msg?.t !== 'room') return
  assert.equal(msg.op, 'state')
  assert.equal(msg.state?.position, 61.5)
  assert.equal(msg.state?.track?.title, 'Песня')
  assert.equal(msg.state?.queue?.[0].title, 'Следующая')
  assert.equal((msg.state?.queue?.[0] as { filePath?: string }).filePath, undefined, 'путь к файлу не уходит')
  assert.deepEqual(msg.members, [{ pubkey: k, name: 'Аня', accent: '#ff0000' }])
  assert.deepEqual(msg.options, { name: 'Вечер', allowAdd: true, locked: false })
})

test('комната: вход с карточкой, трек в очередь, удаление и приглашение с кодом', () => {
  const k = 'b'.repeat(64)
  const room = 'c1c2c3c4c5c6c7c8'
  const join = parseFriendMessage({ ...base, t: 'room', op: 'join', room, card: { pubkey: k, name: 'Боря' } })
  assert.equal(join?.t === 'room' && join.card?.name, 'Боря')
  const add = parseFriendMessage({ ...base, t: 'room', op: 'add', room, track: { id: 'deezer:5', source: 'deezer', sourceId: '5', title: 'Т', artist: 'И' } })
  assert.equal(add?.t === 'room' && add.track?.title, 'Т')
  const kick = parseFriendMessage({ ...base, t: 'room', op: 'kick', room, reason: 'banned' })
  assert.equal(kick?.t === 'room' && kick.reason, 'banned')
  const invite = parseFriendMessage({ ...base, t: 'room', op: 'invite', room, code: 'ABCDE12345' })
  assert.equal(invite?.t === 'room' && invite.code, 'ABCDE12345')
  const bad = parseFriendMessage({ ...base, t: 'room', op: 'invite', room, code: 'abc', reason: 'взлом' })
  assert.equal(bad?.t === 'room' && (bad.code ?? bad.reason), undefined)
})

test('устройства: «я в сети» и сигнал несут номер устройства, ключ аккаунта проверяется', () => {
  const hello = parseFriendMessage({ ...base, t: 'hello', dev: '0123456789abcdef' })
  assert.equal(hello?.t === 'hello' && hello.dev, '0123456789abcdef')
  assert.equal((parseFriendMessage({ ...base, t: 'hello', dev: 'плохой' }) as { dev?: string }).dev, undefined)
  const answer = parseFriendMessage({ ...base, t: 'signal', kind: 'answer', sdp: 'v=0', dev: 'aaaaaaaaaaaaaaaa', to: 'bbbbbbbbbbbbbbbb' })
  assert.equal(answer?.t === 'signal' && answer.kind === 'answer' && answer.to, 'bbbbbbbbbbbbbbbb')
  assert.equal(parseFriendMessage({ ...base, t: 'account', key: 'нет', name: 'x' }), null)
  assert.equal(parseFriendMessage({ ...base, t: 'account', key: 'c'.repeat(64), name: 'Аня' })?.t, 'account')
})

test('комната: чужая операция, кривой id и позиция вне трека отбрасываются', () => {
  assert.equal(parseFriendMessage({ ...base, t: 'room', op: 'взлом', room: 'c1c2c3c4c5c6c7c8' }), null)
  assert.equal(parseFriendMessage({ ...base, t: 'room', op: 'join', room: 'плохой' }), null)
  assert.equal(parseFriendMessage({ ...base, t: 'room', op: 'state', room: 'c1c2c3c4c5c6c7c8', state: { track: null, position: -1, playing: true } }), null)
  assert.equal(parseFriendMessage({ ...base, t: 'room', op: 'join', room: 'c1c2c3c4c5c6c7c8' })?.t, 'room')
})

test('статус с комнатой: друзья видят, что можно присоединиться', () => {
  const msg = parseFriendMessage({ ...base, t: 'presence', online: true, listening: null, room: 'c1c2c3c4c5c6c7c8' })
  assert.equal(msg?.t === 'presence' && msg.room, 'c1c2c3c4c5c6c7c8')
  const bad = parseFriendMessage({ ...base, t: 'presence', online: true, listening: null, room: 'нет' })
  assert.equal(bad?.t === 'presence' && bad.room, undefined)
})

test('ответ на нашу заявку: любое сообщение друга, кроме заявки и удаления, значит «принято»', () => {
  for (const t of ['accept', 'chat', 'hello', 'presence', 'profile', 'ack', 'signal', 'room'] as const) assert.equal(answeredRequest(t), true, t)
  for (const t of ['request', 'remove'] as const) assert.equal(answeredRequest(t), false, t)
})

const track = (n: number) => ({ id: `soundcloud:${n}`, source: 'soundcloud', sourceId: String(n), title: `Трек ${n}`, artist: 'Исполнитель', cover: 'https://i1.sndcdn.com/a.jpg' })

test('профиль: статус, закреплённые треки и порядок блоков проверяются', () => {
  const msg = parseFriendMessage({
    ...base,
    t: 'profile',
    profile: { name: 'Аня', status: `  ${'я'.repeat(200)} `, pinned: [track(1), { title: '' }, track(2), track(3), track(4), track(5), track(6)], layout: { order: ['likes', 'x', 'likes', 'gallery'], hidden: ['pinned', 'zzz'] } }
  })
  assert.ok(msg && msg.t === 'profile')
  assert.equal([...msg.profile.status!].length, 80)
  assert.deepEqual(msg.profile.pinned!.map((t) => t.sourceId), ['1', '2', '3', '4', '5'])
  // Галереи больше нет: её имя от старой версии отбрасывается, как любое неизвестное.
  assert.deepEqual(msg.profile.layout, { order: ['likes', 'pinned', 'playlists'], hidden: ['pinned'] })
})

test('порядок блоков: мусор даёт порядок по умолчанию', () => {
  assert.deepEqual(parseLayout('что угодно'), { order: PROFILE_BLOCKS, hidden: [] })
})

test('любимое: лайки и плейлисты, null значит «скрыто», чужие поля отбрасываются', () => {
  const msg = parseFriendMessage({
    ...base,
    t: 'shelf',
    likes: [track(1), { bad: 1 }],
    playlists: [{ id: 'pl-1', name: ' Дорога ', count: 12, covers: ['https://a/b.jpg', 'http://x/y.jpg', 'data:x'] }, { id: '../etc', name: 'x', count: 1 }]
  })
  assert.deepEqual(msg, { ...base, t: 'shelf', likes: [track(1)], playlists: [{ id: 'pl-1', name: 'Дорога', count: 12, covers: ['https://a/b.jpg'] }] })
  assert.deepEqual(parseFriendMessage({ ...base, t: 'shelf', likes: null, playlists: null }), { ...base, t: 'shelf', likes: null, playlists: null })
})

test('плейлист друга и запросы: id проверяется', () => {
  assert.deepEqual(parseFriendMessage({ ...base, t: 'playlist-get', pid: 'pl-1' }), { ...base, t: 'playlist-get', pid: 'pl-1' })
  assert.equal(parseFriendMessage({ ...base, t: 'playlist-get', pid: '../x' }), null)
  assert.deepEqual(parseFriendMessage({ ...base, t: 'shelf-get' }), { ...base, t: 'shelf-get' })
  const pl = parseFriendMessage({ ...base, t: 'playlist', pid: 'pl-1', name: 'Дорога', tracks: [track(1)] })
  assert.deepEqual(pl, { ...base, t: 'playlist', pid: 'pl-1', name: 'Дорога', tracks: [track(1)] })
})

test('картинка галереи от старой версии не принимается: галереи больше нет', () => {
  assert.equal(parseFriendMessage({ ...base, t: 'pic', i: 0, of: 2, image: 'data:image/jpeg;base64,AAAA' }), null)
})

test('урезание под предел ретранслятора: списки укорачиваются, пока сообщение не влезет', () => {
  const body = { t: 'shelf' as const, likes: Array.from({ length: 100 }, (_, i) => track(i)), playlists: [] }
  const fitted = fitToSize(body, RELAY_BODY_MAX)
  assert.ok(JSON.stringify(fitted).length <= RELAY_BODY_MAX)
  assert.equal(fitToSize(body, 1_000_000).likes!.length, 100)
  assert.ok(fitted.likes!.length > 0 && fitted.likes!.length <= 100)
})
