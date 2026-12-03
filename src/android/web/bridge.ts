/**
 * window.nocta на Android. Подключается в сборке для телефона раньше main.tsx (vite.android.config.ts):
 * интерфейс тот же, а вместо IPC Electron сообщения идут в Node.js через плагин nodejs-mobile.
 */
import { App } from '@capacitor/app'
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { Nodejs } from '@capawesome/capacitor-nodejs'
import { buildApi } from '../../preload/api'
import { newMediaToken, setMediaToken } from '../../shared/media.ts'
import type { PlaybackState } from '../../shared/types'
import { decodeWire, encodeWire } from '../wire'

/** Свой плагин в MainActivity: уведомления, фоновое воспроизведение, сохранение документов, перезапуск. */
interface NoctaNative {
  notify(o: { id: number; title: string; body: string }): Promise<void>
  media(o: {
    playing: boolean
    title: string
    artist: string
    album: string
    cover: string
    positionMs: number
    durationMs: number
    speed: number
  }): Promise<void>
  saveDocument(o: { name: string }): Promise<{ uri?: string }>
  writeDocument(o: { uri: string; data: string }): Promise<void>
  requestMedia(): Promise<{ granted: boolean }>
  openUrl(o: { url: string }): Promise<void>
  restart(): Promise<void>
  addListener(event: 'notificationClick', cb: (e: { id: number }) => void): Promise<unknown>
  addListener(event: 'mediaCommand', cb: (e: { command: string }) => void): Promise<unknown>
}
const native = registerPlugin<NoctaNative>('NoctaNative')

// Токен сервера звука живёт один запуск и первым сообщением уходит в Node: см. shared/media.ts.
const mediaToken = newMediaToken()
setMediaToken(mediaToken)
// В проверке на компьютере Capacitor отвечает «web»: там раскладка та же, что на Android.
const platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android'
document.documentElement.dataset.platform = platform
document.documentElement.dataset.mobile = ''

/**
 * Ссылка наружу. На iPhone своего плагина нет: окно с target=_blank Capacitor сам отдаёт системе.
 * Экран блокировки на iPhone ведёт Media Session из WebKit (store/player.ts), уведомлений и сохранения файлов там пока нет.
 */
function openExternal(url: string): void {
  if (!/^https:\/\//i.test(url)) return
  if (platform === 'ios') window.open(url, '_blank')
  else void native.openUrl({ url }).catch(() => {})
}

// ---------- связь с Node ----------

let ready = false
const queue: { eventName: string; args: unknown[] }[] = []

function post(eventName: string, ...args: unknown[]): void {
  if (!ready) {
    queue.push({ eventName, args })
    return
  }
  void Nodejs.send({ eventName, args: args as never[] })
}

function flush(): void {
  if (ready) return
  ready = true
  for (const m of queue.splice(0)) void Nodejs.send({ eventName: m.eventName, args: m.args as never[] })
  sendFocus()
  sendTheme()
}
post('media-token', mediaToken)
void Nodejs.addListener('ready', flush)
void Nodejs.isReady().then((r) => r.ready && flush())

const channels = new Map<string, Set<(payload: unknown) => void>>()
const pending = new Map<number, (result: { ok: true; value: unknown } | { ok: false; error: string }) => void>()
let nextCall = 1

function emit(channel: string, payload: unknown): void {
  for (const cb of channels.get(channel) ?? []) cb(payload)
}

void Nodejs.addListener('message', ({ eventName, args }) => {
  if (eventName === 'event') {
    const [channel, payload] = args as [string, unknown]
    if (channel === 'reply') {
      const { id, result } = payload as { id: number; result: unknown }
      pending.get(id)?.(decodeWire(result) as never)
      pending.delete(id)
      return
    }
    onNodeEvent(channel, payload)
    return
  }
  if (eventName === 'ask') {
    const [id, kind, data] = args as [number, string, Record<string, unknown>]
    void answerAsk(kind, data).then(
      (value) => post('answer', id, value),
      () => post('answer', id, null)
    )
  }
})

function onNodeEvent(channel: string, payload: unknown): void {
  if (channel === 'android-notify') return void native.notify(payload as { id: number; title: string; body: string }).catch(() => {})
  if (channel === 'android-open') return openExternal(payload as string)
  if (channel === 'android-save') return void native.writeDocument(payload as { uri: string; data: string }).catch(() => {})
  if (channel === 'android-restart') return void native.restart().catch(() => location.reload())
  emit(channel, decodeWire(payload))
}

// ---------- вопросы Node: выбор файлов, папки, сохранение ----------

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function pickFiles(multiple: boolean, extensions: string[]): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = multiple
    input.style.cssText = 'position:fixed;left:-9999px;opacity:0;pointer-events:none'
    // Android не знает типов .m3u8 и .xspf: с фильтром по расширению их было бы не выбрать.
    if (extensions.includes('json') && extensions.length === 1) input.accept = 'application/json,.json'
    let settled = false
    const finish = (files: File[]) => {
      if (settled) return
      settled = true
      window.removeEventListener('focus', onFocus)
      input.remove()
      resolve(files)
    }
    // На старом Android WebView (до Chrome 113) события cancel нет: возврат фокуса после закрытия диалога освобождает промис.
    const onFocus = () => window.setTimeout(() => finish([...(input.files ?? [])]), 450)
    input.onchange = () => finish([...(input.files ?? [])])
    input.addEventListener('cancel', () => finish([]))
    document.body.appendChild(input)
    window.addEventListener('focus', onFocus, { once: true })
    input.click()
  })
}

async function answerAsk(kind: string, data: Record<string, unknown>): Promise<unknown> {
  if (kind === 'open') {
    const files = await pickFiles(data.multiple === true, (data.extensions as string[]) ?? [])
    return Promise.all(files.map(async (f) => ({ name: f.name, data: await readBase64(f) })))
  }
  if (kind === 'folder') {
    const { granted } = await native.requestMedia().catch(() => ({ granted: false }))
    if (!granted) return null
    const folder = window.prompt('Папка с музыкой на телефоне', '/storage/emulated/0/Music')
    return folder?.trim() || null
  }
  if (kind === 'save') {
    const { uri } = await native.saveDocument({ name: String(data.name ?? 'nocta.json') })
    return uri ?? null
  }
  return null
}

// ---------- окно ----------

const sendFocus = () => post('focus', document.visibilityState === 'visible')
document.addEventListener('visibilitychange', sendFocus)
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
const sendTheme = () => post('theme', darkQuery.matches)
darkQuery.addEventListener('change', () => {
  sendTheme()
  emit('system-theme', darkQuery.matches)
})

// Значки строки состояния под тему: светлые на тёмной теме, тёмные на светлой.
new MutationObserver(() => {
  const light = document.documentElement.dataset.kind === 'light'
  SystemBars.setStyle({ style: light ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => {})
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-kind'] })

// Кнопка «Назад»: шаг назад по страницам, а на первой странице сворачиваем, музыка играет дальше.
void App.addListener('backButton', () => {
  const event = new CustomEvent('nocta-back', { cancelable: true })
  window.dispatchEvent(event)
  if (!event.defaultPrevented) void App.minimizeApp()
})

// Плагин есть только в приложении: в проверке на компьютере его нет, и это не ошибка.
native.addListener('notificationClick', ({ id }) => post('notify-click', id)).catch(() => {})
native.addListener('mediaCommand', ({ command }) => emit('tray-command', command)).catch(() => {})

// ---------- API ----------

const api = buildApi({
  platform,
  invoke: (name, args) =>
    new Promise((resolve) => {
      const id = nextCall++
      pending.set(id, resolve)
      post('invoke', id, name, encodeWire(args))
    }),
  on: (channel, cb) => {
    const set = channels.get(channel) ?? new Set()
    set.add(cb)
    channels.set(channel, set)
    return () => set.delete(cb)
  },
  send: (channel, args) => {
    if (channel === 'window-action' || channel === 'show-in-folder') return
    if (channel === 'open-external') {
      openExternal(String(args[0]))
      return
    }
    if (channel === 'playback-state') {
      const s = args[0] as PlaybackState
      void native
        .media({
          playing: Boolean(s.playing),
          title: s.title ?? '',
          artist: s.artist ?? '',
          album: s.album ?? '',
          cover: s.cover ?? '',
          positionMs: Math.max(0, Math.round((s.positionSec ?? 0) * 1000)),
          durationMs: Math.max(0, Math.round((s.durationSec ?? 0) * 1000)),
          speed: s.speed ?? 1
        })
        .catch(() => {})
    }
    post('send', channel, encodeWire(args))
  },
  setZoom: () => {},
  // WebView сам отдаёт память, когда приложение уходит в фон.
  clearCache: () => {},
  pathForFile: () => ''
})

// Ссылка на профиль nocta://u/…: при запуске её отдаёт getLaunchUrl, при открытом приложении событие appUrlOpen.
let launchLink: Promise<string | null> | null = App.getLaunchUrl().then(
  (r) => r?.url ?? null,
  () => null
)
api.takeProfileLink = async () => {
  const link = launchLink ? await launchLink : null
  launchLink = null
  return link
}
void App.addListener('appUrlOpen', ({ url }) => emit('profile-link', url)).catch(() => {})

window.nocta = api
