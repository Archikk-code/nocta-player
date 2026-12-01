/** Вместо плагина nodejs-mobile в проверке на компьютере: тот же интерфейс, канал через WebSocket к поддельному bridge. */
type Listener = (e: { eventName: string; args: unknown[] }) => void
const port = new URLSearchParams(location.search).get('bridge') ?? '17999'
const messages = new Set<Listener>()
const readies = new Set<() => void>()
let ready = false
let ws: WebSocket

// Node может подняться позже страницы: пробуем, пока не ответит, как настоящий плагин ждёт запуска.
function connect(): void {
  ws = new WebSocket(`ws://127.0.0.1:${port}`)
  ws.onclose = () => !ready && setTimeout(connect, 300)
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data))
    if (m.eventName === '__ready') {
      ready = true
      for (const cb of readies) cb()
      return
    }
    for (const cb of messages) cb(m)
  }
}
connect()

export const Nodejs = {
  isReady: async () => ({ ready }),
  send: async (o: { eventName: string; args?: unknown[] }) => ws.send(JSON.stringify({ eventName: o.eventName, args: o.args ?? [] })),
  addListener: async (event: string, cb: Listener & (() => void)) => {
    if (event === 'ready') readies.add(cb)
    else messages.add(cb)
    return { remove: async () => {} }
  }
}
