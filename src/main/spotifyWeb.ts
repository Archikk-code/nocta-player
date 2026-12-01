import { createHash, randomBytes } from 'node:crypto'
import type { Track } from '../shared/types'
import { externalTrack } from './importers/parsers.ts'

/**
 * Вход в Spotify по официальному OAuth с PKCE. Client ID у каждого свой: с февраля 2026 года
 * приложение разработчика работает только при Premium у владельца и максимум для 5 человек,
 * поэтому общего ключа в открытой программе быть не может. Секрет приложения не нужен и не хранится.
 * Аудио Spotify защищено DRM и не запрашивается: найденный трек играет из других источников.
 */

export const SPOTIFY_PORT = 43821
export const REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_PORT}/callback`
export const CLIENT_ID_PATTERN = /^[0-9a-f]{32}$/i
/** В режиме разработки Spotify отдаёт не больше 10 результатов поиска за раз. */
export const SEARCH_LIMIT = 10

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

export function authorizeUrl(clientId: string, challenge: string, state: string): string {
  const url = new URL('https://accounts.spotify.com/authorize')
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state
  }).toString()
  return url.href
}

/** Ответ Spotify на адрес возврата. null: запрос не к странице возврата (например, favicon). */
export function parseCallback(path: string, state: string): { code: string } | { error: string } | null {
  const url = new URL(path, REDIRECT_URI)
  if (url.pathname !== '/callback') return null
  if (url.searchParams.get('state') !== state) return { error: 'state_mismatch' }
  const error = url.searchParams.get('error')
  if (error) return { error }
  const code = url.searchParams.get('code')
  return code ? { code } : { error: 'no_code' }
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Страница, которую браузер видит после входа. Текст ошибки приходит из адреса, поэтому экранируется. */
export function callbackPage(ok: boolean, text: string): string {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Nocta</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#f4f4f5;font:16px system-ui,sans-serif">
<div style="text-align:center;max-width:420px;padding:24px">
<h1 style="font-size:22px;margin:12px 0">${ok ? 'Spotify подключён' : 'Spotify не подключён'}</h1>
<p style="color:#a1a1aa;line-height:1.5">${escapeHtml(text)}</p></div></body></html>`
}

/** Понятный текст для ошибки входа. */
export function loginErrorText(error: string): string {
  if (error === 'access_denied') return 'Вход в Spotify отменён.'
  if (error === 'state_mismatch') return 'Spotify вернул чужой ответ. Попробуйте подключить ещё раз.'
  if (error === 'timeout') return 'Вход в Spotify не завершён за 5 минут. Попробуйте ещё раз.'
  if (error === 'port_busy') return `Порт ${SPOTIFY_PORT} занят другой программой. Закройте её и попробуйте ещё раз.`
  if (error === 'invalid_client') return 'Spotify не знает такой Client ID. Проверьте, что скопировали его целиком.'
  if (error === 'invalid_grant') return 'Spotify не принял вход. Проверьте, что в приложении указан Redirect URI ' + REDIRECT_URI
  return `Spotify не дал войти: ${error}.`
}

export interface TokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

export interface ApiTrack {
  id?: string
  name?: string
  duration_ms?: number
  artists?: { name?: string }[]
  album?: { name?: string; images?: { url?: string; width?: number | null }[] }
  external_ids?: { isrc?: string }
  external_urls?: { spotify?: string }
}

/**
 * Трек из поиска выглядит так же, как импортированный по ссылке: тот же id, поэтому лайк и
 * плейлисты не двоятся, а звук ищется теми же правилами. ISRC помогает найти точную версию.
 */
export function apiTrackToTrack(t: ApiTrack): Track | null {
  if (!t?.name || !t.id || !/^[A-Za-z0-9]+$/.test(t.id)) return null
  const artist = (t.artists ?? []).map((a) => a.name).filter(Boolean).join(', ')
  const images = [...(t.album?.images ?? [])].filter((i) => i.url)
  const cover = images.sort((a, b) => (b.width ?? 0) - (a.width ?? 0)).find((i) => (i.width ?? 640) <= 640)?.url ?? images[0]?.url
  return {
    ...externalTrack(t.name, artist, {
      album: t.album?.name,
      durationMs: t.duration_ms,
      cover,
      isrc: t.external_ids?.isrc,
      link: `https://open.spotify.com/track/${t.id}`
    }),
    source: 'spotify'
  }
}

/** Ответ API с ошибкой: что сказать человеку. */
export function apiErrorText(status: number, retryAfterSec?: number): string {
  if (status === 401) return 'Spotify: вход устарел, подключите Spotify заново в настройках.'
  if (status === 403)
    return 'Spotify не пускает этот аккаунт: в режиме разработки нужен Premium у владельца Client ID, а другие люди должны быть добавлены в User Management приложения.'
  if (status === 429) return `Spotify: слишком много запросов, попробуйте через ${Math.max(1, Math.ceil((retryAfterSec ?? 30) / 60))} мин.`
  return `Spotify: сервер ответил ошибкой ${status}.`
}
