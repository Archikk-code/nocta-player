import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import WebSocket from 'ws'
import { Relay, useWebSocketImplementation } from 'nostr-tools/relay'
import { SafeWebSocket } from '../src/main/friends/socket.ts'

/** Ретранслятор, который принимает соединение и молчит: так выглядит заблокированный у провайдера. */
async function silentRelay(): Promise<{ url: string; close(): void }> {
  const sockets: net.Socket[] = []
  const server = net.createServer((s) => sockets.push(s))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as net.AddressInfo
  return { url: `ws://127.0.0.1:${port}`, close: () => (sockets.forEach((s) => s.destroy()), server.close()) }
}

async function uncaughtWhileConnecting(impl: typeof WebSocket): Promise<unknown[]> {
  useWebSocketImplementation(impl)
  const relay = await silentRelay()
  const caught: unknown[] = []
  const listeners = process.listeners('uncaughtException')
  process.removeAllListeners('uncaughtException')
  process.on('uncaughtException', (e) => caught.push(e))
  try {
    await new Relay(relay.url).connect({ timeout: 200 }).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 300))
  } finally {
    process.removeAllListeners('uncaughtException')
    listeners.forEach((l) => process.on('uncaughtException', l))
    relay.close()
  }
  return caught
}

test('молчащий ретранслятор: с обычным ws таймаут подключения роняет процесс', async () => {
  const caught = await uncaughtWhileConnecting(WebSocket)
  assert.match(String(caught[0]), /closed before the connection was established/)
})

test('молчащий ретранслятор: с SafeWebSocket таймаут подключения проходит тихо', async () => {
  assert.deepEqual(await uncaughtWhileConnecting(SafeWebSocket), [])
})
