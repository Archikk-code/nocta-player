import { IMAGE_LIMITS, type ImageKind } from '../../../../server/protocol'

const SIZES: Record<ImageKind, [number, number]> = { avatar: [512, 512], banner: [1500, 500] }
const QUALITY = 0.86

/** Картинка обрезается и пересобирается заново: заодно из фото исчезают геометка и модель телефона. */
export async function prepareImage(file: File, kind: ImageKind): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file)
  const [width, height] = SIZES[kind]
  const scale = Math.max(width / bitmap.width, height / bitmap.height)
  const canvas = new OffscreenCanvas(width, height)
  const w = bitmap.width * scale
  const h = bitmap.height * scale
  canvas.getContext('2d')!.drawImage(bitmap, (width - w) / 2, (height - h) / 2, w, h)
  bitmap.close()
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY })
  if (blob.size > IMAGE_LIMITS[kind]) throw new Error('Картинка слишком большая.')
  return new Uint8Array(await blob.arrayBuffer())
}
