import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import zlib from 'node:zlib'
import { httpFetch } from '../src/android/node/httpFetch.ts'

/** Сервер на случайном порту: каждый тест описывает ответы сам. */
async function serve(handler: http.RequestListener): Promise<{ base: string; close(): Promise<void> }> {
  const server = http.createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    base: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

const readBody = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    let text = ''
    req.on('data', (d) => (text += d))
    req.on('end', () => resolve(text))
  })

test('httpFetch: статус, заголовки, JSON и заголовки запроса', async () => {
  const s = await serve((req, res) => {
    res.writeHead(201, { 'content-type': 'application/json', 'x-seen-agent': req.headers['user-agent'] ?? '' })
    res.end(JSON.stringify({ ok: true }))
  })
  try {
    const res = await httpFetch(`${s.base}/x`, { headers: { 'user-agent': 'Nocta/test' } })
    assert.equal(res.status, 201)
    assert.equal(res.ok, true)
    assert.equal(res.headers.get('x-seen-agent'), 'Nocta/test')
    assert.deepEqual(await res.json(), { ok: true })
    assert.equal(res.url, `${s.base}/x`)
  } finally {
    await s.close()
  }
})

test('httpFetch: распаковывает gzip и br, как браузер', async () => {
  const text = 'привет '.repeat(500)
  const s = await serve((req, res) => {
    const br = req.url === '/br'
    res.writeHead(200, { 'content-encoding': br ? 'br' : 'gzip', 'content-type': 'text/plain; charset=utf-8' })
    res.end(br ? zlib.brotliCompressSync(text) : zlib.gzipSync(text))
  })
  try {
    for (const path of ['/gz', '/br']) {
      const res = await httpFetch(s.base + path)
      assert.equal(res.headers.get('content-encoding'), null)
      assert.equal(await res.text(), text)
    }
  } finally {
    await s.close()
  }
})

test('httpFetch: переадресации: 302 после POST становится GET, 307 повторяет POST с телом', async () => {
  const s = await serve(async (req, res) => {
    const body = await readBody(req)
    if (req.url === '/a') return res.writeHead(302, { location: '/end' }).end()
    if (req.url === '/b') return res.writeHead(307, { location: `/end` }).end()
    res.end(`${req.method} ${body}`)
  })
  try {
    const a = await httpFetch(`${s.base}/a`, { method: 'POST', body: 'x=1' })
    assert.equal(await a.text(), 'GET ')
    assert.equal(a.redirected, true)
    assert.equal(a.url, `${s.base}/end`)
    const b = await httpFetch(`${s.base}/b`, { method: 'POST', body: new URLSearchParams({ x: '2' }) })
    assert.equal(await b.text(), 'POST x=2')
  } finally {
    await s.close()
  }
})

test('httpFetch: тело идёт потоком, а не после конца ответа', async () => {
  let finish: () => void = () => {}
  const s = await serve((_req, res) => {
    res.writeHead(200, { 'content-type': 'audio/aac' })
    res.write('первый кусок')
    finish = () => res.end()
  })
  try {
    const res = await httpFetch(`${s.base}/stream`)
    const reader = res.body!.getReader()
    const first = await reader.read()
    assert.equal(new TextDecoder().decode(first.value), 'первый кусок')
    finish()
    await reader.cancel()
  } finally {
    await s.close()
  }
})

test('httpFetch: таймаут AbortSignal обрывает молчащий сервер', async () => {
  const s = await serve(() => {
    // Не отвечаем.
  })
  try {
    const started = Date.now()
    await assert.rejects(httpFetch(`${s.base}/slow`, { signal: AbortSignal.timeout(150) }), (e: Error) => e.name === 'TimeoutError')
    assert.ok(Date.now() - started < 2000)
  } finally {
    await s.close()
  }
})

test('httpFetch: недоступный адрес даёт TypeError fetch failed с причиной, 204 даёт пустое тело', async () => {
  const s = await serve((_req, res) => res.writeHead(204).end())
  try {
    const empty = await httpFetch(`${s.base}/none`)
    assert.equal(empty.status, 204)
    assert.equal(empty.body, null)
  } finally {
    await s.close()
  }
  // Закрытый только что порт Windows отклоняет по-разному (ECONNREFUSED, ECONNRESET): важно, что код причины есть.
  await assert.rejects(httpFetch(s.base), (e: Error & { cause?: { code?: unknown } }) => e instanceof TypeError && e.message === 'fetch failed' && typeof e.cause?.code === 'string')
})
