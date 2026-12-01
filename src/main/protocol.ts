import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { net, protocol } from 'electron'
import { AUDIO_EXTENSIONS, coversDir } from './local'
import { USER_AGENT } from './net'

const MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm',
  '.jpg': 'image/jpeg',
  '.png': 'image/png'
}

const CORS = { 'access-control-allow-origin': '*' }

const ART_HEDGE_MS = 900
const ART_TIMEOUT_MS = 9000
const ART_MAX_HOSTS = 4

/** Сколько раз узел первым отдал картинку: быстрые зеркала пробуем раньше. */
const artHostScore = new Map<string, number>()

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason)
    })
  })
}

/** Запрашивает узлы внахлёст: если первый молчит, параллельно идёт следующий. */
async function serveArt(pathname: string, hosts: string[]): Promise<Response> {
  if (!/^\/content\/[\w-]+\/[\w-]+\.jpg$/.test(pathname)) {
    return new Response('Forbidden', { status: 403, headers: CORS })
  }
  const score = (h: string) => artHostScore.get(h) ?? 0
  const ordered = [...hosts].sort((a, b) => score(b) - score(a)).slice(0, ART_MAX_HOSTS)
  const cancel = new AbortController()
  const timer = setTimeout(() => cancel.abort(), ART_TIMEOUT_MS)
  const signal = cancel.signal

  const attempts = ordered.map(async (host, i) => {
    if (i) await wait(i * ART_HEDGE_MS, signal)
    const res = await net.fetch(`https://${host}${pathname}`, { headers: { 'user-agent': USER_AGENT }, signal })
    if (!res.ok) throw new Error(`${host}: ${res.status}`)
    return { host, data: await res.arrayBuffer(), type: res.headers.get('content-type') ?? 'image/jpeg' }
  })
  try {
    const { host, data, type } = await Promise.any(attempts)
    artHostScore.set(host, score(host) + 1)
    return new Response(data, { headers: { ...CORS, 'content-type': type } })
  } catch {
    return new Response('Not found', { status: 404, headers: CORS })
  } finally {
    clearTimeout(timer)
    cancel.abort()
  }
}

export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'nocta',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
    }
  ])
}

async function serveFile(filePath: string, range: string | null): Promise<Response> {
  let size: number
  try {
    size = (await fs.promises.stat(filePath)).size
  } catch {
    return new Response('Not found', { status: 404, headers: CORS })
  }
  const headers: Record<string, string> = {
    ...CORS,
    'accept-ranges': 'bytes',
    'content-type': MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
  }
  const m = range?.match(/bytes=(\d*)-(\d*)/)
  if (!m || size === 0) {
    headers['content-length'] = String(size)
    return new Response(Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream, { status: 200, headers })
  }
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { ...CORS, 'content-range': `bytes */${size}` } })
  }
  headers['content-range'] = `bytes ${start}-${end}/${size}`
  headers['content-length'] = String(end - start + 1)
  const stream = fs.createReadStream(filePath, { start, end })
  return new Response(Readable.toWeb(stream) as ReadableStream, { status: 206, headers })
}

async function serveRemote(target: string, req: Request): Promise<Response> {
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return new Response('Bad url', { status: 400, headers: CORS })
  }
  if (url.protocol !== 'https:') return new Response('Forbidden', { status: 403, headers: CORS })

  const upstreamHeaders: Record<string, string> = { 'user-agent': USER_AGENT }
  const range = req.headers.get('range')
  if (range) upstreamHeaders.range = range

  let res: Response
  try {
    res = await net.fetch(url.href, { headers: upstreamHeaders, signal: req.signal })
  } catch {
    return new Response('Upstream failed', { status: 502, headers: CORS })
  }
  const headers: Record<string, string> = { ...CORS }
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const value = res.headers.get(name)
    if (value) headers[name] = value
  }
  return new Response(res.body, { status: res.status, headers })
}

/**
 * Весь звук и обложки идут через nocta://. Web Audio требует CORS от источника,
 * иначе эквалайзер и эффекты заглушают поток, а у CDN этих заголовков нет.
 */
export function registerProtocol(): void {
  protocol.handle('nocta', async (req) => {
    const url = new URL(req.url)
    if (url.hostname === 'file') {
      const filePath = url.searchParams.get('p') ?? ''
      if (!AUDIO_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
        return new Response('Forbidden', { status: 403, headers: CORS })
      }
      return serveFile(filePath, req.headers.get('range'))
    }
    if (url.hostname === 'cover') {
      return serveFile(path.join(coversDir(), path.basename(decodeURIComponent(url.pathname))), null)
    }
    if (url.hostname === 'remote') {
      return serveRemote(url.searchParams.get('u') ?? '', req)
    }
    if (url.hostname === 'art') {
      return serveArt(url.pathname, (url.searchParams.get('h') ?? '').split(',').filter(Boolean))
    }
    return new Response('Not found', { status: 404, headers: CORS })
  })
}
