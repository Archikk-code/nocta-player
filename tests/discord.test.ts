import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server, type Socket } from 'node:net'
import { DiscordPresence, encodeFrame, FrameReader, pipePaths, toActivity } from '../src/main/discord.ts'
import type { PlaybackState } from '../src/shared/types.ts'

const NOW = 1_800_000_000_000
const playing: PlaybackState = {
  playing: true,
  title: 'Украсть тебя',
  artist: 'МАЯК X',
  album: 'Сингл',
  cover: 'https://example.com/cover.jpg',
  link: 'https://music.apple.com/ru/song/1',
  positionSec: 30,
  durationSec: 180
}

test('кадр: как в документации, код и длина по 4 байта little-endian', () => {
  const frame = encodeFrame(0, { v: 1, client_id: '1' })
  const body = '{"v":1,"client_id":"1"}'
  assert.equal(frame.readInt32LE(0), 0)
  assert.equal(frame.readInt32LE(4), Buffer.byteLength(body))
  assert.equal(frame.subarray(8).toString(), body)
})

test('кадр: длина считается в байтах, а не в символах', () => {
  const frame = encodeFrame(1, { text: 'Я' })
  assert.equal(frame.readInt32LE(4), Buffer.byteLength('{"text":"Я"}'))
})

test('разбор: кадры, склеенные и разрезанные каналом, собираются правильно', () => {
  const joined = Buffer.concat([encodeFrame(1, { a: 1 }), encodeFrame(3, { b: 2 })])
  const reader = new FrameReader()
  assert.deepEqual(reader.push(joined.subarray(0, 5)), [])
  assert.deepEqual(reader.push(joined.subarray(5, 20)), [{ op: 1, data: { a: 1 } }])
  assert.deepEqual(reader.push(joined.subarray(20)), [{ op: 3, data: { b: 2 } }])
})

test('статус: тип «Слушает», трек, исполнитель, обложка и шкала времени', () => {
  const a = toActivity(playing, NOW)!
  assert.equal(a.type, 2)
  assert.equal(a.details, 'Украсть тебя')
  assert.equal(a.state, 'МАЯК X')
  assert.equal(a.status_display_type, 1)
  assert.equal(a.details_url, playing.link)
  assert.equal(a.assets?.large_image, playing.cover)
  assert.equal(a.assets?.large_text, 'Сингл')
  assert.equal(a.timestamps?.start, NOW - 30_000)
  assert.equal(a.timestamps?.end, NOW + 150_000)
})

test('статус: на паузе трек виден, шкалы нет, в списке участников название приложения', () => {
  const a = toActivity({ ...playing, playing: false }, NOW)
  assert.equal(a.details, 'Украсть тебя')
  assert.equal(a.state, 'На паузе · МАЯК X')
  assert.equal(a.status_display_type, 0)
  assert.equal(a.timestamps, undefined)
  assert.equal(a.assets?.large_image, playing.cover)
  assert.equal(toActivity({ ...playing, playing: false, artist: '' }, NOW).state, 'На паузе')
})

test('статус: загрузка не выглядит как пауза', () => {
  const a = toActivity({ ...playing, playing: false, loading: true }, NOW)
  assert.equal(a.state, 'МАЯК X')
  assert.equal(a.status_display_type, 1)
  assert.equal(a.timestamps, undefined)
})

test('статус: при смене трека шкалы нет, пока прошлый ещё не остановился', () => {
  assert.equal(toActivity({ ...playing, playing: true, loading: true }, NOW).timestamps, undefined)
})

test('статус: без трека показывается Nocta', () => {
  const a = toActivity({ playing: false }, NOW)
  assert.equal(a.type, 2)
  assert.equal(a.details, 'Nocta')
  assert.equal(a.state, 'Ничего не играет')
  assert.equal(a.assets, undefined)
})

test('статус: время целое, иначе Discord отклонит запрос', () => {
  const a = toActivity({ ...playing, positionSec: 1.2345, durationSec: 100.777 }, NOW)!
  assert.ok(Number.isInteger(a.timestamps?.start))
  assert.ok(Number.isInteger(a.timestamps?.end))
})

test('статус: неизвестная длительность не даёт ложной шкалы', () => {
  assert.equal(toActivity({ ...playing, durationSec: 0 }, NOW)?.timestamps, undefined)
  assert.equal(toActivity({ ...playing, durationSec: Infinity }, NOW)?.timestamps, undefined)
})

test('статус: обложка и ссылка только публичные https-адреса разумной длины', () => {
  const inner = toActivity({ ...playing, cover: 'nocta://art/1.jpg', link: 'file:///C:/1.mp3' }, NOW)!
  assert.equal(inner.assets, undefined)
  assert.equal(inner.details_url, undefined)
  const long = toActivity({ ...playing, cover: `https://example.com/${'a'.repeat(300)}` }, NOW)!
  assert.equal(long.assets, undefined)
})

test('статус: короткие названия дополняются, длинные обрезаются до лимита Discord', () => {
  const short = toActivity({ ...playing, title: 'Я' }, NOW)!
  assert.ok(short.details.length >= 2)
  const long = toActivity({ ...playing, title: 'я'.repeat(300) }, NOW)!
  assert.equal(long.details.length, 128)
})

test('статус: без исполнителя строка не пустая', () => {
  assert.ok(toActivity({ ...playing, artist: '' }, NOW)!.state.length >= 2)
})

// Поддельный Discord на настоящем именованном канале.
let pipeNumber = 0
const pipeName = () => `\\\\.\\pipe\\nocta-test-${process.pid}-${++pipeNumber}`

interface Frame {
  op: number
  data: any
}

class FakeDiscord {
  frames: Frame[] = []
  socket: Socket | null = null
  server: Server

  constructor() {
    this.server = createServer((socket) => {
      this.socket = socket
      const reader = new FrameReader()
      socket.on('error', () => {})
      socket.on('data', (chunk) => {
        for (const frame of reader.push(chunk)) {
          this.frames.push(frame)
          if (frame.op === 0) socket.write(encodeFrame(1, { cmd: 'DISPATCH', evt: 'READY', data: {} }))
        }
      })
    })
  }

  listen(path: string): Promise<void> {
    return new Promise((resolve) => this.server.listen(path, resolve))
  }

  close(): Promise<void> {
    this.socket?.destroy()
    return new Promise((resolve) => this.server.close(() => resolve()))
  }

  sets(): any[] {
    return this.frames.filter((f) => f.data.cmd === 'SET_ACTIVITY').map((f) => f.data.args)
  }
}

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`не дождались: ${label}`)
}

const options = { retryMs: 30, gapMs: 0 }
const activity = toActivity(playing, NOW)

test('клиент: рукопожатие с ID приложения, затем статус с номером процесса', async () => {
  const path = pipeName()
  const discord = new FakeDiscord()
  await discord.listen(path)
  const presence = new DiscordPresence('123', [path], options)
  presence.update(activity)
  await waitFor(() => discord.sets().length === 1, 'статус')
  assert.deepEqual(discord.frames[0], { op: 0, data: { v: 1, client_id: '123' } })
  assert.equal(discord.sets()[0].pid, process.pid)
  assert.equal(discord.sets()[0].activity.details, 'Украсть тебя')
  assert.equal(discord.frames[1].op, 1)
  assert.ok(discord.frames[1].data.nonce)
  presence.stop()
  await discord.close()
})

test('клиент: выключение убирает статус', async () => {
  const path = pipeName()
  const discord = new FakeDiscord()
  await discord.listen(path)
  const presence = new DiscordPresence('123', [path], options)
  presence.update(activity)
  await waitFor(() => discord.sets().length === 1, 'статус')
  presence.update(null)
  await waitFor(() => discord.sets().length === 2, 'очистка')
  assert.equal(discord.sets()[1].activity, undefined)
  presence.stop()
  await discord.close()
})

test('клиент: занятые номера каналов пропускаются', async () => {
  const path = pipeName()
  const discord = new FakeDiscord()
  await discord.listen(path)
  const presence = new DiscordPresence('123', [pipeName(), pipeName(), path], options)
  presence.update(activity)
  await waitFor(() => discord.sets().length === 1, 'статус через третий канал')
  presence.stop()
  await discord.close()
})

test('клиент: Discord запустили позже, статус появляется сам', async () => {
  const path = pipeName()
  const presence = new DiscordPresence('123', [path], options)
  presence.update(activity)
  await new Promise((r) => setTimeout(r, 60))
  const discord = new FakeDiscord()
  await discord.listen(path)
  await waitFor(() => discord.sets().length === 1, 'статус после запуска Discord')
  presence.stop()
  await discord.close()
})

test('клиент: перезапуск Discord не теряет статус', async () => {
  const path = pipeName()
  const first = new FakeDiscord()
  await first.listen(path)
  const presence = new DiscordPresence('123', [path], options)
  presence.update(activity)
  await waitFor(() => first.sets().length === 1, 'первый статус')
  await first.close()
  const second = new FakeDiscord()
  await second.listen(path)
  await waitFor(() => second.sets().length === 1, 'статус после перезапуска')
  presence.stop()
  await second.close()
})

test('клиент: отвечает на PING тем же содержимым', async () => {
  const path = pipeName()
  const discord = new FakeDiscord()
  await discord.listen(path)
  const presence = new DiscordPresence('123', [path], options)
  presence.update(activity)
  await waitFor(() => discord.sets().length === 1, 'статус')
  discord.socket!.write(encodeFrame(3, { n: 7 }))
  await waitFor(() => discord.frames.some((f) => f.op === 4), 'PONG')
  assert.deepEqual(discord.frames.find((f) => f.op === 4)?.data, { n: 7 })
  presence.stop()
  await discord.close()
})

test('клиент: частые переключения не заваливают Discord, побеждает последнее', async () => {
  const path = pipeName()
  const discord = new FakeDiscord()
  await discord.listen(path)
  const presence = new DiscordPresence('123', [path], { retryMs: 30, gapMs: 80 })
  presence.update(activity)
  await waitFor(() => discord.sets().length === 1, 'первый статус')
  for (let i = 0; i < 5; i++) presence.update(toActivity({ ...playing, title: `Трек ${i}` }, NOW))
  await waitFor(() => discord.sets().length === 2, 'итоговый статус')
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(discord.sets().length, 2)
  assert.equal(discord.sets()[1].activity.details, 'Трек 4')
  presence.stop()
  await discord.close()
})

test('клиент: мусор от чужой программы в канале не роняет плеер', async () => {
  const path = pipeName()
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.resume()
    socket.write(Buffer.concat([encodeFrame(1, {}).subarray(0, 8), Buffer.from('xx')]))
  })
  await new Promise<void>((resolve) => server.listen(path, resolve))
  const presence = new DiscordPresence('123', [path], options)
  presence.update(activity)
  await new Promise((r) => setTimeout(r, 60))
  presence.stop()
  await new Promise((resolve) => server.close(resolve))
})

test('клиент: без ID приложения не подключается', async () => {
  const path = pipeName()
  const discord = new FakeDiscord()
  await discord.listen(path)
  const presence = new DiscordPresence('', [path], options)
  presence.update(activity)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(discord.socket, null)
  presence.stop()
  await discord.close()
})

test('пути к Discord: именованный канал в Windows, сокет сеанса в Linux вместе с Flatpak и Snap', () => {
  const win = pipePaths('win32', {})
  assert.equal(win[0], String.raw`\\?\pipe\discord-ipc-0`)
  assert.equal(win.length, 10)
  const linux = pipePaths('linux', { XDG_RUNTIME_DIR: '/run/user/1000' })
  assert.deepEqual(linux.slice(0, 3), [
    '/run/user/1000/discord-ipc-0',
    '/run/user/1000/app/com.discordapp.Discord/discord-ipc-0',
    '/run/user/1000/snap.discord/discord-ipc-0'
  ])
  assert.equal(pipePaths('linux', {})[0], '/tmp/discord-ipc-0')
  assert.deepEqual(pipePaths('linux', { XDG_RUNTIME_DIR: '/r', DISCORD_INSTANCE_ID: '3' }), ['/r/discord-ipc-3', '/r/app/com.discordapp.Discord/discord-ipc-3', '/r/snap.discord/discord-ipc-3'])
})
