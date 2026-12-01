import { randomBytes } from 'node:crypto'
import http from 'node:http'
import { net, safeStorage, shell } from 'electron'
import type { SpotifyStatus, Track } from '../shared/types'
import { SOURCE_TIMEOUT_MS, SourceError, unavailable } from './net'
import {
  apiErrorText,
  apiTrackToTrack,
  authorizeUrl,
  callbackPage,
  CLIENT_ID_PATTERN,
  loginErrorText,
  parseCallback,
  pkcePair,
  REDIRECT_URI,
  SEARCH_LIMIT,
  SPOTIFY_PORT,
  type ApiTrack,
  type TokenResponse
} from './spotifyWeb'
import { JsonFile } from './store'

/** Свой вход в Spotify: Client ID человека, токен обновления хранится только зашифрованным. */

interface Saved {
  clientId: string
  /** Токен обновления, зашифрованный safeStorage, base64. */
  refresh: string
  name?: string
}

const LOGIN_TIMEOUT_MS = 5 * 60_000
const file = new JsonFile<Saved>('spotify-auth.json')

let access: { token: string; until: number } | null = null
let refreshing: Promise<string> | null = null
let pendingLogin: { cancel(): void } | null = null

function readRefresh(saved: Saved | null): string | null {
  if (!saved?.refresh || !safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(saved.refresh, 'base64'))
  } catch {
    return null
  }
}

export function spotifyStatus(): SpotifyStatus {
  const saved = file.read()
  const connected = Boolean(saved?.clientId && readRefresh(saved))
  return { connected, clientId: saved?.clientId ?? '', name: connected ? saved?.name : undefined }
}

export const spotifyConnected = (): boolean => spotifyStatus().connected

async function save(clientId: string, refresh: string, name?: string): Promise<void> {
  await file.write({ clientId, refresh: safeStorage.encryptString(refresh).toString('base64'), name })
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse & { access_token: string }> {
  let res: Response
  try {
    res = await net.fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(15_000)
    })
  } catch {
    throw unavailable('Spotify')
  }
  const json = (await res.json().catch(() => ({}))) as TokenResponse
  if (!res.ok || !json.access_token) throw new SourceError(loginErrorText(json.error ?? `http_${res.status}`))
  return json as TokenResponse & { access_token: string }
}

function remember(token: TokenResponse & { access_token: string }): string {
  access = { token: token.access_token, until: Date.now() + ((token.expires_in ?? 3600) - 60) * 1000 }
  return token.access_token
}

/** Действующий токен доступа: живёт час, потом обновляется сам. */
async function currentToken(): Promise<string> {
  if (access && Date.now() < access.until) return access.token
  refreshing ??= (async () => {
    const saved = file.read()
    const refresh = readRefresh(saved)
    if (!saved?.clientId || !refresh) throw new SourceError('Spotify не подключён. Подключите его в Настройки → Источники.')
    try {
      const token = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh, client_id: saved.clientId })
      if (token.refresh_token && token.refresh_token !== refresh) await save(saved.clientId, token.refresh_token, saved.name)
      return remember(token)
    } catch (e) {
      throw new SourceError(e instanceof SourceError && /нет соединения/.test(e.message) ? e.message : apiErrorText(401))
    }
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

async function api<T>(path: string, given?: string, retry = true): Promise<T> {
  const token = given ?? (await currentToken())
  let res: Response
  try {
    res = await net.fetch(`https://api.spotify.com/v1${path}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS + 3000)
    })
  } catch {
    throw unavailable('Spotify')
  }
  if (res.status === 401 && !given && retry) {
    access = null
    return api(path, undefined, false)
  }
  if (!res.ok) throw new SourceError(apiErrorText(res.status, Number(res.headers.get('retry-after')) || undefined))
  return (await res.json()) as T
}

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
  'x-content-type-options': 'nosniff'
}

/** Локальная страница возврата: браузер приходит на неё с одноразовым кодом после входа. */
function waitForCode(state: string, url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let done = false
    const server = http.createServer((req, res) => {
      const result = parseCallback(req.url ?? '/', state)
      if (!result) {
        res.writeHead(404).end()
        return
      }
      const ok = 'code' in result
      // Порт открыт всем программам и страницам на этом компьютере. Запрос без нашего state
      // не от Spotify: он получает отказ, а вход продолжает ждать настоящего ответа.
      if (!ok && result.error === 'state_mismatch') {
        res.writeHead(400, PAGE_HEADERS).end(callbackPage(false, loginErrorText(result.error)))
        return
      }
      res
        .writeHead(200, PAGE_HEADERS)
        .end(callbackPage(ok, ok ? 'Можно закрыть эту вкладку и вернуться в Nocta.' : loginErrorText(result.error)))
      finish(ok ? undefined : result.error, ok ? result.code : undefined)
    })
    const timer = setTimeout(() => finish('timeout'), LOGIN_TIMEOUT_MS)
    function finish(error?: string, code?: string) {
      if (done) return
      done = true
      clearTimeout(timer)
      server.close()
      pendingLogin = null
      if (error || !code) reject(new SourceError(loginErrorText(error ?? 'no_code')))
      else resolve(code)
    }
    pendingLogin = { cancel: () => finish('access_denied') }
    server.once('error', (e: NodeJS.ErrnoException) => finish(e.code === 'EADDRINUSE' ? 'port_busy' : e.message))
    server.listen(SPOTIFY_PORT, '127.0.0.1', () => void shell.openExternal(url))
  })
}

/** Открывает вход Spotify в браузере и ждёт возврата. Ошибка не стирает прежний вход. */
export async function spotifyConnect(clientId: string): Promise<SpotifyStatus> {
  const id = typeof clientId === 'string' ? clientId.trim() : ''
  if (!CLIENT_ID_PATTERN.test(id)) {
    throw new SourceError('Client ID это 32 знака из цифр и латинских букв. Скопируйте его из Settings своего приложения на developer.spotify.com.')
  }
  if (!safeStorage.isEncryptionAvailable()) throw new SourceError('Система не даёт зашифровать вход, поэтому Nocta его не сохранит.')
  pendingLogin?.cancel()

  const { verifier, challenge } = pkcePair()
  const state = randomBytes(16).toString('base64url')
  const code = await waitForCode(state, authorizeUrl(id, challenge, state))
  const token = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    client_id: id,
    code_verifier: verifier
  })
  if (!token.refresh_token) throw new SourceError('Spotify не выдал постоянный вход. Попробуйте ещё раз.')
  // Проверка сразу: аккаунт без доступа к приложению (не в списке User Management) получит 403 уже здесь.
  const me = await api<{ display_name?: string; id?: string }>('/me', token.access_token)
  remember(token)
  await save(id, token.refresh_token, me.display_name || me.id)
  return spotifyStatus()
}

export function spotifyCancel(): void {
  pendingLogin?.cancel()
}

export async function spotifyDisconnect(): Promise<SpotifyStatus> {
  access = null
  const saved = file.read()
  await file.write({ clientId: saved?.clientId ?? '', refresh: '' })
  return spotifyStatus()
}

export async function spotifySearch(query: string): Promise<Track[]> {
  const params = new URLSearchParams({ q: query, type: 'track', limit: String(SEARCH_LIMIT) })
  const res = await api<{ tracks?: { items?: ApiTrack[] } }>(`/search?${params}`)
  return (res.tracks?.items ?? []).flatMap((t) => apiTrackToTrack(t) ?? [])
}
