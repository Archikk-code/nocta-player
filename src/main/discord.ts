import { randomUUID } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import type { PlaybackState } from '../shared/types.ts'

// Протокол: https://docs.discord.com/developers/topics/rpc
const OP_HANDSHAKE = 0
const OP_FRAME = 1
const OP_CLOSE = 2
const OP_PING = 3
const OP_PONG = 4
const HEADER_BYTES = 8
const PIPE_COUNT = 10

const ACTIVITY_LISTENING = 2
/** На паузе в списке участников название программы: «Слушает На паузе» читалось бы как бессмыслица. */
const STATUS_SHOWS_NAME = 0
/** В списке участников показывается state: «Слушает МАЯК X», а не название программы. */
const STATUS_SHOWS_STATE = 1
const MIN_TEXT = 2
const MAX_TEXT = 128
const MAX_URL = 256
const FILLER = '​'

const RETRY_MS = 20000
/** Discord ограничивает частоту обновлений: быстрое листание не должно уходить целиком. */
const MIN_GAP_MS = 4000

export interface DiscordActivity {
  type: number
  status_display_type: number
  details: string
  state: string
  details_url?: string
  timestamps?: { start: number; end: number }
  assets?: { large_image: string; large_text?: string; large_url?: string }
}

interface Frame {
  op: number
  data: { evt?: string; data?: { message?: string } }
}

export function encodeFrame(op: number, payload: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  const head = Buffer.alloc(HEADER_BYTES)
  head.writeInt32LE(op, 0)
  head.writeInt32LE(body.length, 4)
  return Buffer.concat([head, body])
}

/** Канал режет поток как угодно: кадр может прийти по частям или вместе со следующим. */
export class FrameReader {
  private buffer = Buffer.alloc(0)

  push(chunk: Buffer): Frame[] {
    this.buffer = Buffer.concat([this.buffer, chunk])
    const frames: Frame[] = []
    while (this.buffer.length >= HEADER_BYTES) {
      const end = HEADER_BYTES + this.buffer.readInt32LE(4)
      if (this.buffer.length < end) break
      frames.push({
        op: this.buffer.readInt32LE(0),
        data: JSON.parse(this.buffer.subarray(HEADER_BYTES, end).toString('utf8'))
      })
      this.buffer = this.buffer.subarray(end)
    }
    return frames
  }
}

function text(value: string): string {
  return value.slice(0, MAX_TEXT).padEnd(MIN_TEXT, FILLER)
}

function publicUrl(url?: string): string | undefined {
  return url?.startsWith('https://') && url.length <= MAX_URL ? url : undefined
}

export function toActivity(state: PlaybackState, now: number): DiscordActivity {
  if (!state.title) {
    return { type: ACTIVITY_LISTENING, status_display_type: STATUS_SHOWS_NAME, details: 'Nocta', state: 'Ничего не играет' }
  }
  // Пока ищется звук следующего трека, плеер стоит, но для человека это не пауза.
  const paused = !state.playing && !state.loading
  const start = Math.round(now - (state.positionSec ?? 0) * 1000)
  const running = state.playing && !state.loading
  const duration = running && state.durationSec && Number.isFinite(state.durationSec) ? state.durationSec : 0
  const cover = publicUrl(state.cover)
  const link = publicUrl(state.link)
  const artist = state.artist || 'Неизвестный исполнитель'
  return {
    type: ACTIVITY_LISTENING,
    status_display_type: paused ? STATUS_SHOWS_NAME : STATUS_SHOWS_STATE,
    details: text(state.title),
    state: text(paused ? (state.artist ? `На паузе · ${state.artist}` : 'На паузе') : artist),
    details_url: link,
    timestamps: duration ? { start, end: start + Math.round(duration * 1000) } : undefined,
    assets: cover ? { large_image: cover, large_text: state.album && text(state.album), large_url: link } : undefined
  }
}

/** DISCORD_INSTANCE_ID выбирает конкретный клиент, если их запущено несколько. */
export function pipePaths(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  const instance = env.DISCORD_INSTANCE_ID
  const numbers = instance ? [instance] : Array.from({ length: PIPE_COUNT }, (_, i) => String(i))
  if (platform === 'win32') return numbers.map((n) => `\\\\?\\pipe\\discord-ipc-${n}`)
  // Linux: сокет в папке сеанса. Discord из Flatpak и Snap кладёт его в свою подпапку.
  const base = env.XDG_RUNTIME_DIR || env.TMPDIR || env.TMP || env.TEMP || '/tmp'
  const dirs = [base, `${base}/app/com.discordapp.Discord`, `${base}/snap.discord`]
  return numbers.flatMap((n) => dirs.map((d) => `${d}/discord-ipc-${n}`))
}

/**
 * Держит статус в Discord в соответствии с тем, что играет.
 * Discord может быть закрыт, запуститься позже или перезапуститься: тогда статус появится сам.
 */
export class DiscordPresence {
  private readonly appId: string
  private readonly pipes: string[]
  private readonly retryMs: number
  private readonly gapMs: number
  private socket: Socket | null = null
  private ready = false
  private wanted: DiscordActivity | null = null
  private shown: string | null = null
  private sentAt = 0
  private retryTimer: NodeJS.Timeout | null = null
  private sendTimer: NodeJS.Timeout | null = null

  constructor(appId: string, pipes: string[], opts: { retryMs?: number; gapMs?: number } = {}) {
    this.appId = appId
    this.pipes = pipes
    this.retryMs = opts.retryMs ?? RETRY_MS
    this.gapMs = opts.gapMs ?? MIN_GAP_MS
  }

  update(activity: DiscordActivity | null): void {
    this.wanted = activity
    if (!this.appId) return
    if (this.ready) this.flush()
    else this.open()
  }

  stop(): void {
    this.wanted = null
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.sendTimer) clearTimeout(this.sendTimer)
    this.retryTimer = this.sendTimer = null
    this.socket?.destroy()
  }

  private open(index = 0): void {
    if (this.socket || !this.wanted) return
    if (index >= this.pipes.length) return this.retryLater()

    const socket = connect(this.pipes[index])
    const reader = new FrameReader()
    let connected = false
    this.socket = socket
    socket.once('connect', () => {
      connected = true
      socket.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: this.appId }))
    })
    socket.on('data', (chunk) => {
      try {
        for (const frame of reader.push(chunk)) this.receive(socket, frame)
      } catch {
        // В канал мог ответить кто-то кроме Discord.
        socket.destroy()
      }
    })
    // Причина не важна: дальше решает обработчик close.
    socket.on('error', () => {})
    socket.once('close', () => {
      this.socket = null
      this.ready = false
      this.shown = null
      if (connected) this.retryLater()
      else this.open(index + 1)
    })
  }

  private receive(socket: Socket, frame: Frame): void {
    if (frame.op === OP_PING) socket.write(encodeFrame(OP_PONG, frame.data))
    else if (frame.op === OP_CLOSE) socket.destroy()
    else if (frame.op === OP_FRAME && frame.data.evt === 'READY') {
      this.ready = true
      this.flush()
    } else if (frame.op === OP_FRAME && frame.data.evt === 'ERROR') {
      console.warn('Discord отклонил статус:', frame.data.data?.message)
    }
  }

  private retryLater(): void {
    if (this.retryTimer || !this.wanted) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.open()
    }, this.retryMs)
    this.retryTimer.unref()
  }

  private flush(): void {
    if (this.sendTimer) return
    const wait = this.sentAt + this.gapMs - Date.now()
    if (wait > 0) {
      this.sendTimer = setTimeout(() => {
        this.sendTimer = null
        this.flush()
      }, wait)
      this.sendTimer.unref()
      return
    }
    const json = JSON.stringify(this.wanted)
    if (!this.ready || json === this.shown) return
    this.shown = json
    this.sentAt = Date.now()
    this.socket?.write(
      encodeFrame(OP_FRAME, {
        cmd: 'SET_ACTIVITY',
        args: { pid: process.pid, activity: this.wanted ?? undefined },
        nonce: randomUUID()
      })
    )
  }
}
