/**
 * Канал между Node.js на телефоне и окном (WebView). Модуль bridge встроен в nodejs-mobile.
 * Сообщения только JSON, поэтому байты идут в base64.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const native = require('bridge') as {
  app: { datadir(): string }
  channel: { on(event: string, cb: (...args: unknown[]) => void): void; post(event: string, ...args: unknown[]): void }
}

export const dataDir = (): string => native.app.datadir()

/** Событие в окно: то же, что webContents.send в Electron. */
export function toWindow(channel: string, payload?: unknown): void {
  native.channel.post('event', channel, payload === undefined ? null : payload)
}

export function onWindow(event: string, cb: (...args: unknown[]) => void): void {
  native.channel.on(event, cb)
}

let nextAsk = 1
const asks = new Map<number, (value: unknown) => void>()

/** Вопрос окну с ответом: выбор файла, сохранение, папка. */
export function ask<T>(kind: string, payload: unknown): Promise<T> {
  const id = nextAsk++
  return new Promise<T>((resolve) => {
    asks.set(id, resolve as (value: unknown) => void)
    native.channel.post('ask', id, kind, payload)
  })
}

native.channel.on('answer', (id, value) => {
  const resolve = asks.get(id as number)
  asks.delete(id as number)
  resolve?.(value)
})
