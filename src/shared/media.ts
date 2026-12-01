/**
 * Адреса звука и обложек, которые отдаёт сама программа.
 *
 * Главный процесс всегда строит nocta://хост/… (хост: remote, file, cover, art): такой адрес можно
 * хранить в медиатеке и пересылать другу. На Windows и Linux это настоящий протокол. На телефоне
 * протокола нет: тот же обработчик слушает 127.0.0.1, и окно переводит адрес через mediaSrc()
 * прямо перед загрузкой. Сервер на 127.0.0.1 виден всем программам телефона, поэтому путь
 * начинается с токена, который знает только окно: без него чужая программа читала бы музыку
 * из памяти и ходила бы в сеть от имени Nocta.
 */
export const ANDROID_MEDIA_PORT = 17863
export const ANDROID_MEDIA_BASE = `http://127.0.0.1:${ANDROID_MEDIA_PORT}/`

const SCHEME = 'nocta://'
const TOKEN = /^[0-9a-f]{32}$/

/** host: remote, file, cover или art; rest начинается с / или ?. */
export const mediaUrl = (host: string, rest: string): string => `${SCHEME}${host}${rest}`

export const isMediaUrl = (url: string): boolean => url.startsWith('nocta:') || url.startsWith(ANDROID_MEDIA_BASE)

export function newMediaToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

let base = SCHEME

/** Окно на телефоне: токен этого запуска. null возвращает адреса nocta://. */
export function setMediaToken(token: string | null): void {
  base = token ? `${ANDROID_MEDIA_BASE}${token}/` : SCHEME
}

/**
 * Адрес, который окно может загрузить. Чужие адреса (https, data) не меняются.
 * Адрес телефона без токена остался в медиатеках до 0.17 и приходит от друзей со старой версией.
 */
export function mediaSrc(url: string): string {
  if (url.startsWith(base)) return url
  if (url.startsWith(SCHEME)) return base + url.slice(SCHEME.length)
  if (url.startsWith(ANDROID_MEDIA_BASE)) return base + url.slice(ANDROID_MEDIA_BASE.length)
  return url
}

/** Сервер на телефоне: путь запроса без токена или null, если токен не тот. */
export function mediaPath(requestUrl: string, token: string | null): string | null {
  if (!token || !TOKEN.test(token)) return null
  const prefix = `/${token}/`
  return requestUrl.startsWith(prefix) ? requestUrl.slice(prefix.length - 1) : null
}
