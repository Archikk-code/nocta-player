/**
 * Цвета неба интерфейса Aura: три заметных и непохожих цвета обложки, подогнанные под тёмную или светлую тему.
 * Обложку читает color.ts (нужен canvas), здесь только выбор и подгонка: проверяется тестами в Node.
 */
import { hslToRgb, rgbToHsl, type Rgb } from './hsl.ts'

/** Корзина оттенков: сумма весов и взвешенная сумма цветов пикселей этого оттенка. */
export interface HueBin {
  score: number
  r: number
  g: number
  b: number
  w: number
}

/** Меньше этого веса оттенок на обложке случайный: как в dominantColor. */
export const MIN_HUE_WEIGHT = 8

/** Нет трека или обложка чёрно-белая: ночные ирис, роза и лагуна. */
export const AURA_FALLBACK: Rgb[] = [
  { r: 109, g: 92, b: 255 },
  { r: 255, g: 95, b: 162 },
  { r: 46, g: 197, b: 211 }
]

/** Недостающие цвета получаются поворотом оттенка первого: соседи по кругу, а не случайные. */
const HUE_TURNS = [0.09, -0.11]

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** До count самых заметных оттенков; соседние корзины считаются одним цветом, иначе небо было бы одноцветным. */
export function distinctHues(bins: HueBin[], count = 3): Rgb[] {
  const ranked = bins
    .map((bin, index) => ({ bin, index }))
    .filter(({ bin }) => bin.w >= MIN_HUE_WEIGHT)
    .sort((a, b) => b.bin.score - a.bin.score)
  const picked: typeof ranked = []
  for (const item of ranked) {
    const near = picked.some(({ index }) => {
      const gap = Math.abs(index - item.index)
      return Math.min(gap, bins.length - gap) <= 1
    })
    if (near) continue
    picked.push(item)
    if (picked.length === count) break
  }
  return picked.map(({ bin }) => ({ r: bin.r / bin.w, g: bin.g / bin.w, b: bin.b / bin.w }))
}

/** Подгонка под тему: на тёмной насыщенный средний тон (светится), на светлой пастель (не темнит текст). */
function tone(color: Rgb, light: boolean): Rgb {
  const [h, s, l] = rgbToHsl(color)
  return light ? hslToRgb(h, clamp(s, 0.55, 0.9), 0.8) : hslToRgb(h, clamp(s, 0.5, 0.92), clamp(l, 0.42, 0.6))
}

/** Ровно три цвета неба. Пустой список даёт запасные цвета. */
export function auraPalette(colors: Rgb[], light: boolean): Rgb[] {
  const filled = colors.length ? colors.slice(0, 3) : [...AURA_FALLBACK]
  const [h, s, l] = rgbToHsl(filled[0])
  for (let i = 0; filled.length < 3; i++) filled.push(hslToRgb((h + HUE_TURNS[i] + 1) % 1, s, l))
  return filled.map((c) => tone(c, light))
}
