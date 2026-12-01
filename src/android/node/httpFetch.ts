/**
 * fetch без WebAssembly. На iPhone Node.js работает без JIT (Apple его запрещает), а без JIT нет WebAssembly.
 * Встроенный fetch Node (undici) разбирает HTTP парсером на WebAssembly и там не работает вовсе: любой запрос
 * падает с «fetch failed | WebAssembly is not defined». Модули http и https разбирают HTTP своим кодом на C,
 * поэтому запрос идёт через них, а наружу отдаётся обычный Response: Response и Headers WebAssembly не нужен.
 * Повторяет то, на что рассчитывает главный процесс: переадресации, распаковка gzip/deflate/br, AbortSignal,
 * тело потоком (звук проксируется, а не скачивается целиком).
 */
import http from 'node:http'
import https from 'node:https'
import { Readable } from 'node:stream'
import zlib from 'node:zlib'

const MAX_REDIRECTS = 20
const REDIRECTS = new Set([301, 302, 303, 307, 308])
const NULL_BODY = new Set([101, 204, 205, 304])

/** Нужна ли замена: там, где WebAssembly есть, работает встроенный fetch. */
export const needsHttpFetch = (): boolean => typeof (globalThis as { WebAssembly?: unknown }).WebAssembly === 'undefined'

function bodyBytes(body: RequestInit['body']): Buffer | undefined {
  if (body == null) return undefined
  if (typeof body === 'string') return Buffer.from(body)
  if (body instanceof URLSearchParams) return Buffer.from(body.toString())
  if (body instanceof ArrayBuffer) return Buffer.from(body)
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  throw new TypeError('httpFetch: такое тело запроса не поддерживается')
}

function decoded(res: http.IncomingMessage): Readable {
  switch (String(res.headers['content-encoding'] ?? '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return res.pipe(zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH }))
    case 'deflate':
      // Как в браузере: deflate бывает и с заголовком zlib, и без него.
      return res.pipe(zlib.createUnzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH }))
    case 'br':
      return res.pipe(zlib.createBrotliDecompress())
    default:
      return res
  }
}

const failed = (cause: unknown) => new TypeError('fetch failed', { cause })
const aborted = (signal: AbortSignal) => signal.reason ?? new DOMException('This operation was aborted', 'AbortError')

export function httpFetch(input: string | URL | Request, init: RequestInit = {}, redirects = 0): Promise<Response> {
  const request = typeof input === 'string' || input instanceof URL ? null : input
  const url = new URL(request ? request.url : input.toString())
  const method = (init.method ?? request?.method ?? 'GET').toUpperCase()
  const headers = new Headers(init.headers ?? request?.headers)
  const signal = init.signal ?? request?.signal ?? undefined
  const body = bodyBytes(init.body)
  if (!headers.has('accept-encoding')) headers.set('accept-encoding', 'gzip, deflate, br')
  if (body) {
    if (!headers.has('content-type') && init.body instanceof URLSearchParams) headers.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8')
    if (!headers.has('content-type') && typeof init.body === 'string') headers.set('content-type', 'text/plain;charset=UTF-8')
    headers.set('content-length', String(body.length))
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return Promise.reject(failed(new Error(`протокол ${url.protocol} не поддерживается`)))
  if (signal?.aborted) return Promise.reject(aborted(signal))

  return new Promise<Response>((resolve, reject) => {
    const lib = url.protocol === 'http:' ? http : https
    const req = lib.request(url, { method, headers: Object.fromEntries(headers) })
    const onAbort = () => {
      const reason = aborted(signal!)
      req.destroy(reason instanceof Error ? reason : new Error(String(reason)))
      reject(reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const done = () => signal?.removeEventListener('abort', onAbort)

    req.on('error', (e) => {
      done()
      reject(signal?.aborted ? aborted(signal) : failed(e))
    })
    req.on('response', (res) => {
      const status = res.statusCode ?? 0
      const location = res.headers.location
      if (REDIRECTS.has(status) && location && (init.redirect ?? 'follow') !== 'manual') {
        res.resume()
        done()
        if (init.redirect === 'error') return reject(failed(new Error('переадресация запрещена')))
        if (redirects >= MAX_REDIRECTS) return reject(failed(new Error('слишком много переадресаций')))
        // 303 и POST на 301/302 становятся GET без тела, как в браузере. 307 и 308 повторяют запрос целиком.
        const keep = status === 307 || status === 308 || (method !== 'POST' && status !== 303) || method === 'HEAD'
        const next: RequestInit = keep ? { ...init, method } : { ...init, method: 'GET', body: undefined }
        if (!keep) {
          const plain = new Headers(init.headers ?? request?.headers)
          for (const name of ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location']) plain.delete(name)
          next.headers = plain
        }
        return resolve(httpFetch(new URL(location, url), next, redirects + 1))
      }

      const empty = method === 'HEAD' || NULL_BODY.has(status)
      const stream = empty ? null : decoded(res)
      const out = new Headers()
      for (const [name, value] of Object.entries(res.headers)) {
        if (value === undefined) continue
        for (const v of Array.isArray(value) ? value : [value]) out.append(name, v)
      }
      if (stream && stream !== res) {
        out.delete('content-encoding')
        out.delete('content-length')
        // Тело бросили (cancel) или распаковка сломалась: соединение тоже закрыть, иначе оно висит до таймаута.
        stream.on('close', () => res.destroy())
      }
      // Прерывание после ответа обрывает тело: req.destroy закрывает и поток ответа.
      res.on('close', done)
      if (empty) res.resume()
      const response = new Response(stream ? (Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>) : null, {
        status: status < 200 || status > 599 ? 502 : status,
        statusText: res.statusMessage ?? '',
        headers: out
      })
      Object.defineProperty(response, 'url', { value: url.href })
      Object.defineProperty(response, 'redirected', { value: redirects > 0 })
      resolve(response)
    })
    req.end(body)
  })
}
