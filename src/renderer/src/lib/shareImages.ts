import { SHARE_IMAGE_LIMITS, type ShareImages } from '../../../shared/friends'
import type { LocalProfile } from '../../../shared/types'

const THUMB_PX = 64
const AVATAR_PX = 256
const BANNER_PX = 960
/** Если JPEG не влез в предел, качество снижается этими шагами. */
const QUALITIES = [0.82, 0.7, 0.55, 0.4]

async function load(src: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}

/** Уменьшенная копия в JPEG: пропорции сохраняются, меньше исходника не увеличивается. */
function encode(img: HTMLImageElement, maxWidth: number, maxHeight: number, limit: number): string | undefined {
  const k = Math.min(1, maxWidth / img.naturalWidth, maxHeight / img.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k))
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  for (const q of QUALITIES) {
    const url = canvas.toDataURL('image/jpeg', q)
    if (url.length <= limit) return url
  }
  return undefined
}

/**
 * Копии картинок профиля для друзей. Готовятся здесь, потому что картинки профиля хранятся в WebP,
 * а главный процесс WebP не читает. key отмечает, от каких картинок они сделаны.
 */
export async function prepareShareImages(profile: LocalProfile, key: string): Promise<ShareImages> {
  const out: ShareImages = { key }
  if (profile.avatar) {
    const avatar = await load(profile.avatar)
    out.thumb = encode(avatar, THUMB_PX, THUMB_PX, SHARE_IMAGE_LIMITS.thumb)
    out.avatar = encode(avatar, AVATAR_PX, AVATAR_PX, SHARE_IMAGE_LIMITS.avatar)
  }
  if (profile.banner) out.banner = encode(await load(profile.banner), BANNER_PX, BANNER_PX, SHARE_IMAGE_LIMITS.banner)
  return out
}
