import { IMAGE_LIMITS, profileProblem, publicTrack, type ImageKind } from '../../../server/protocol'
import {
  parseLayout,
  PINNED_MAX,
  SHARE_IMAGE_LIMITS,
  STATUS_MAX,
  type ProfileBlock,
  type ShareImages,
  type SharedProfile
} from '../../shared/friends'
import { withoutLegacyStyle } from '../../shared/profileStyle'
import type { LocalProfile } from '../../shared/types'
import { SourceError } from '../net'
import { JsonFile } from '../store'

/** Свой профиль в режиме друзей: имя, ник, «о себе», цвет и картинки. Пароля и сервера больше нет. */
const profileFile = new JsonFile<LocalProfile>('friends-profile.json')
/** Профиль прошлых версий лежал в черновике онлайн-режима вместе с зашифрованным паролем. */
const draftFile = new JsonFile<Partial<LocalProfile> & { password?: string }>('online-draft.json')

/**
 * Копии картинок для друзей. Их готовит окно: картинки профиля хранятся в WebP, а nativeImage главного процесса
 * WebP не читает. Хранятся отдельно, чтобы после перезапуска профиль уходил друзьям сразу, не дожидаясь окна.
 */
const shareFile = new JsonFile<ShareImages>('friends-share.json')

const EMPTY: LocalProfile = { nick: '', name: '', bio: '', accent: '', avatar: null, banner: null }
const JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/

let own: LocalProfile | null = null

const isWebp = (b: Uint8Array) =>
  Buffer.from(b.subarray(0, 4)).toString('latin1') === 'RIFF' && Buffer.from(b.subarray(8, 12)).toString('latin1') === 'WEBP'

function fromDraft(): LocalProfile | null {
  const draft = draftFile.read()
  if (!draft) return null
  const pick = (v: unknown) => (typeof v === 'string' ? v : '')
  const img = (v: unknown) => (typeof v === 'string' && v.startsWith('data:image/') ? v : null)
  // Пароль не переносится: в режиме друзей он не нужен. Сам черновик остаётся на месте.
  return { nick: pick(draft.nick), name: pick(draft.name), bio: pick(draft.bio), accent: pick(draft.accent), avatar: img(draft.avatar), banner: img(draft.banner) }
}

export function ownProfile(): LocalProfile {
  if (own) return own
  const saved = profileFile.read()
  if (saved) {
    own = withoutLegacyStyle({ ...EMPTY, ...saved })
    // Убранные поля (например, картинки галереи) стираются и из файла, а не только из памяти.
    if (Object.keys(own).length !== Object.keys({ ...EMPTY, ...saved }).length) void profileFile.write(own)
  } else {
    const migrated = fromDraft()
    own = migrated ?? { ...EMPTY }
    if (migrated) void profileFile.write(own)
  }
  return own
}

export async function updateOwnProfile(patch: Partial<LocalProfile>): Promise<LocalProfile> {
  const { nick, name, bio, accent } = patch
  const fields = { nick: nick?.trim(), name: name?.trim(), bio: bio?.trim(), accent }
  // Пустой ник допустим: без сервера он не обязателен, а правило проверяет только заполненный.
  const problem = profileProblem({ ...fields, nick: fields.nick || undefined })
  if (problem) throw new SourceError(problem)
  const extra: Partial<LocalProfile> = {}
  if (typeof patch.status === 'string') extra.status = [...patch.status.trim()].slice(0, STATUS_MAX).join('')
  // Трек приходит из окна, но уходит друзьям: только публичные поля, без пути к файлу.
  if (Array.isArray(patch.pinned)) extra.pinned = patch.pinned.flatMap((t) => publicTrack(t) ?? []).slice(0, PINNED_MAX)
  if (patch.layout !== undefined) extra.layout = parseLayout(patch.layout)
  own = { ...ownProfile(), ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), ...extra }
  await profileFile.write(own)
  return own
}

export const blockHidden = (block: ProfileBlock) => (ownProfile().layout?.hidden ?? []).includes(block)

export async function setOwnImage(kind: ImageKind, bytes: Uint8Array | null): Promise<LocalProfile> {
  if (!Object.hasOwn(IMAGE_LIMITS, kind)) throw new SourceError('Такой картинки в профиле нет.')
  if (bytes && (bytes.length > IMAGE_LIMITS[kind] || !isWebp(bytes))) throw new SourceError('Картинка не подходит для профиля.')
  own = { ...ownProfile(), [kind]: bytes && `data:image/webp;base64,${Buffer.from(bytes).toString('base64')}` }
  await profileFile.write(own)
  return own
}

let share: ShareImages | null = null

function shareImages(): ShareImages {
  if (share) return share
  const saved = (shareFile.read() ?? {}) as ShareImages & { gallery?: unknown }
  // Копии галереи прошлых версий: галереи больше нет, файл переписывается без них.
  if ('gallery' in saved) {
    delete saved.gallery
    void shareFile.write(saved)
  }
  share = saved
  return share
}

/** Отпечаток картинок профиля: окно по нему понимает, что копии для друзей пора пересчитать. */
export function imagesKey(): string {
  const p = ownProfile()
  const part = (v: string | null) => (v ? `${v.length}:${v.slice(-24)}` : '-')
  return [p.avatar, p.banner].map(part).join('|')
}

/** true, если копии изменились. Картинка от окна проверяется: только JPEG и только в пределах размера. */
export async function setShareImages(next: ShareImages): Promise<boolean> {
  const clean: ShareImages = { key: typeof next.key === 'string' ? next.key.slice(0, 200) : undefined }
  for (const kind of ['thumb', 'avatar', 'banner'] as const) {
    const value = next[kind]
    if (typeof value === 'string' && value.length <= SHARE_IMAGE_LIMITS[kind] && JPEG.test(value)) clean[kind] = value
  }
  const before = JSON.stringify(shareImages())
  if (before === JSON.stringify(clean)) return false
  share = clean
  await shareFile.write(clean)
  return true
}

/** Маленький аватар для заявки и каталога: идёт через ретрансляторы. */
export function cardThumb(): string | undefined {
  const images = shareImages()
  // Копии от старых картинок не годятся: профиль сменили, а окно ещё не пересчитало.
  return images.key === imagesKey() ? images.thumb : undefined
}

/**
 * Что получат друзья. Полный профиль идёт по прямому каналу, облегчённый (без баннера, аватар 64 px) через
 * ретрансляторы: там сообщение больше 64 КБ не пройдёт.
 */
export function shareProfile(full: boolean): SharedProfile {
  const p = ownProfile()
  const images = shareImages()
  const fresh = images.key === imagesKey()
  const out: SharedProfile = { name: p.name }
  if (p.nick) out.nick = p.nick
  if (p.accent) out.accent = p.accent
  if (p.bio) out.bio = p.bio
  const avatar = fresh ? (full ? images.avatar : images.thumb) : undefined
  if (avatar) out.avatar = avatar
  if (full && fresh && images.banner) out.banner = images.banner
  if (p.status) out.status = p.status
  if (p.pinned?.length && !blockHidden('pinned')) out.pinned = p.pinned
  if (p.layout) out.layout = p.layout
  return out
}

/** Профиль с другого устройства того же аккаунта: заменяет свой целиком. */
export async function replaceOwnProfile(next: Partial<LocalProfile>): Promise<LocalProfile> {
  const img = (v: unknown) => (typeof v === 'string' && /^data:image\/(webp|jpeg|png);base64,/.test(v) ? v : null)
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const base = ownProfile()
  own = {
    ...base,
    // С устройства на старой версии могут прийти эмодзи, второй цвет и узор: их больше нет.
    ...withoutLegacyStyle(next),
    nick: str(next.nick ?? base.nick),
    name: str(next.name ?? base.name),
    bio: str(next.bio ?? base.bio),
    accent: str(next.accent ?? base.accent),
    avatar: next.avatar === undefined ? base.avatar : img(next.avatar),
    banner: next.banner === undefined ? base.banner : img(next.banner)
  }
  await profileFile.write(own)
  return own
}
