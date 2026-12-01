import { distinctHues, MIN_HUE_WEIGHT, type HueBin } from './auraPalette'
import { proxied } from './format'
import { hslToRgb, rgbToHsl, type Rgb } from './hsl'
import { pastel } from './pastel'

export type { Rgb }

const SAMPLE_SIZE = 32
const HUE_BINS = 12

/** Пиксели уменьшенной обложки, разложенные по корзинам оттенков. Серые, почти чёрные и почти белые не считаются. */
async function hueBins(url: string): Promise<HueBin[]> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = url
  await img.decode()

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SAMPLE_SIZE
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
  const { data } = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE)

  const bins = Array.from({ length: HUE_BINS }, () => ({ score: 0, r: 0, g: 0, b: 0, w: 0 }))
  for (let i = 0; i < data.length; i += 4) {
    const rgb = { r: data[i], g: data[i + 1], b: data[i + 2] }
    const [h, s, l] = rgbToHsl(rgb)
    if (s < 0.22 || l < 0.1 || l > 0.92) continue
    const weight = s * (1 - Math.abs(l - 0.5))
    const bin = bins[Math.floor(h * HUE_BINS) % HUE_BINS]
    bin.score += weight
    bin.r += rgb.r * weight
    bin.g += rgb.g * weight
    bin.b += rgb.b * weight
    bin.w += weight
  }
  return bins
}

/** Самый заметный цвет обложки. Для чёрно-белых обложек вернёт null: акцент останется нейтральным. */
export async function dominantColor(src: string): Promise<Rgb | null> {
  const bins = await hueBins(proxied(src))
  const best = bins.reduce((a, b) => (b.score > a.score ? b : a))
  if (best.w < MIN_HUE_WEIGHT) return null
  return { r: best.r / best.w, g: best.g / best.w, b: best.b / best.w }
}

/** До трёх непохожих цветов обложки для неба Aura. Пустой список: обложка чёрно-белая. */
export async function coverPalette(src: string): Promise<Rgb[]> {
  return distinctHues(await hueBins(src.startsWith('data:') ? src : proxied(src)))
}

const BACKDROP_SIZE = 16
const BACKDROP_CACHE = 24
const backdrops = new Map<string, string>()

/**
 * Обложка в светлых тонах для фона светлых тем. Маленькая картинка с тем же расположением цветов,
 * дальше её размывает CSS так же, как обложку в тёмной теме.
 */
export async function lightBackdrop(src: string): Promise<string> {
  const hit = backdrops.get(src)
  if (hit) return hit
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = src.startsWith('data:') ? src : proxied(src)
  await img.decode()

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = BACKDROP_SIZE
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, BACKDROP_SIZE, BACKDROP_SIZE)
  const pixels = ctx.getImageData(0, 0, BACKDROP_SIZE, BACKDROP_SIZE)
  const { data } = pixels
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = pastel([data[i], data[i + 1], data[i + 2]])
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  const url = canvas.toDataURL('image/png')
  if (backdrops.size >= BACKDROP_CACHE) backdrops.delete(backdrops.keys().next().value!)
  backdrops.set(src, url)
  return url
}

/** Подгоняет яркость под тему, чтобы акцент читался и на чёрном, и на светлом фоне. */
export function accentFor(color: Rgb, light: boolean): Rgb {
  const [h, s, l] = rgbToHsl(color)
  return hslToRgb(h, Math.min(0.85, s + 0.1), light ? Math.min(l, 0.38) : Math.max(l, 0.68))
}

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.replace('#', ''), 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}
