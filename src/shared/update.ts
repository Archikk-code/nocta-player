/** Проверка обновлений по последнему релизу на GitHub: сравнение версий и выбор файла под платформу. */

export const RELEASES_API = 'https://api.github.com/repos/ThreeTWOThreee/nocta-player/releases/latest'

export interface UpdateInfo {
  version: string
  current: string
  /** Файл под эту платформу, а если его нет, страница релиза. */
  url: string
  page: string
}

interface ReleaseAsset {
  name: string
  browser_download_url: string
}

export interface Release {
  tag_name: string
  html_url: string
  draft?: boolean
  prerelease?: boolean
  assets?: ReleaseAsset[]
}

const parts = (v: string): number[] => {
  const m = v.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0)] : []
}

/** true, если версия next новее current. Поддерживает 3- и 4-значные версии. */
export function isNewer(next: string, current: string): boolean {
  const a = parts(next)
  const b = parts(current)
  if (a.length !== 4 || b.length !== 4) return false
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

export type InstallRelation = 'fresh' | 'update' | 'same' | 'downgrade'

/** Сравнение версии установщика с уже установленной копией Nocta. */
export function installRelation(installerVersion: string, existingVersion: string | null): InstallRelation {
  if (!existingVersion) return 'fresh'
  if (isNewer(installerVersion, existingVersion)) return 'update'
  if (isNewer(existingVersion, installerVersion)) return 'downgrade'
  return 'same'
}

export type UpdatePlatform = 'windows' | 'linux' | 'android' | 'ios'

/** Установщик для Windows, AppImage для Linux, APK под процессор телефона, IPA для iPhone. */
export function pickAsset(assets: ReleaseAsset[], platform: UpdatePlatform, arch: string): ReleaseAsset | undefined {
  const by = (test: (name: string) => boolean) => assets.find((a) => test(a.name.toLowerCase()))
  if (platform === 'windows') return by((n) => n.endsWith('.exe') && n.includes('setup')) ?? by((n) => n.endsWith('.exe'))
  if (platform === 'linux') return by((n) => n.endsWith('.appimage'))
  if (platform === 'ios') return by((n) => n.endsWith('.ipa'))
  const apks = (n: string) => n.endsWith('.apk')
  if (arch === 'arm') return by((n) => apks(n) && n.includes('armv7'))
  if (arch === 'x64') return by((n) => apks(n) && n.includes('x86_64'))
  return by((n) => apks(n) && !n.includes('armv7') && !n.includes('x86_64'))
}

/** Что показать человеку, или null, если обновляться не на что. */
export function updateFrom(release: Release | null, current: string, platform: UpdatePlatform, arch: string): UpdateInfo | null {
  if (!release || release.draft || release.prerelease || !isNewer(release.tag_name, current)) return null
  if (!/^https:\/\/github\.com\//.test(release.html_url)) return null
  const asset = pickAsset(release.assets ?? [], platform, arch)
  const url = asset && /^https:\/\/github\.com\//.test(asset.browser_download_url) ? asset.browser_download_url : release.html_url
  return { version: release.tag_name.replace(/^v/i, ''), current, url, page: release.html_url }
}
