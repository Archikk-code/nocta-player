import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pastel, relativeLuminance, type Rgb3 } from '../src/renderer/src/lib/pastel.ts'

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
// Цвета текста светлой темы из tokens.css.
const TEXT = relativeLuminance([0x12, 0x12, 0x16])
const TEXT_2 = relativeLuminance([0x55, 0x55, 0x5f])
const TEXT_3 = relativeLuminance([0x6a, 0x6a, 0x75])

const SAMPLES: Record<string, Rgb3> = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [255, 0, 0],
  blue: [0, 0, 255],
  navy: [10, 20, 80],
  green: [0, 200, 60],
  yellow: [255, 220, 0],
  magenta: [255, 45, 120],
  brown: [90, 50, 20]
}

function hue([r, g, b]: Rgb3): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}

test('фон из любой обложки сохраняет контраст текста светлой темы', () => {
  for (const [name, color] of Object.entries(SAMPLES)) {
    const bg = relativeLuminance(pastel(color))
    assert.ok(contrast(bg, TEXT) >= 12, `${name}: основной текст ${contrast(bg, TEXT).toFixed(2)}`)
    assert.ok(contrast(bg, TEXT_2) >= 4.5, `${name}: второй текст ${contrast(bg, TEXT_2).toFixed(2)}`)
    assert.ok(contrast(bg, TEXT_3) >= 3.8, `${name}: третий текст ${contrast(bg, TEXT_3).toFixed(2)}`)
  }
})

test('цветная обложка даёт тот же оттенок, а не серый', () => {
  for (const name of ['red', 'blue', 'green', 'yellow', 'magenta'] as const) {
    const out = pastel(SAMPLES[name])
    assert.ok(Math.max(...out) - Math.min(...out) >= 25, `${name}: ${out} почти серый`)
    const diff = Math.abs(hue(out) - hue(SAMPLES[name]))
    assert.ok(Math.min(diff, 360 - diff) <= 25, `${name}: оттенок ушёл на ${diff.toFixed(0)}°`)
  }
})

test('чёрно-белая обложка остаётся нейтральной и светлой', () => {
  for (const color of [SAMPLES.black, SAMPLES.white, [128, 128, 128] as Rgb3]) {
    const [r, g, b] = pastel(color)
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 2, `${color} → ${[r, g, b]}`)
    assert.ok(r >= 200, `${color} → ${[r, g, b]} слишком тёмный`)
  }
})

test('насыщенный жёлтый и зелёный не становятся неоном', () => {
  for (const name of ['green', 'yellow'] as const) {
    const out = pastel(SAMPLES[name])
    assert.ok(Math.min(...out) >= 140, `${name}: ${out}`)
  }
})
