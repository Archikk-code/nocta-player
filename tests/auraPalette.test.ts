import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AURA_FALLBACK, auraPalette, distinctHues, MIN_HUE_WEIGHT, type HueBin } from '../src/renderer/src/lib/auraPalette.ts'
import { rgbToHsl, type Rgb } from '../src/renderer/src/lib/hsl.ts'

const empty = (): HueBin => ({ score: 0, r: 0, g: 0, b: 0, w: 0 })
const bin = (score: number, { r, g, b }: Rgb, w = 20): HueBin => ({ score, r: r * w, g: g * w, b: b * w, w })
const bins = (entries: Record<number, HueBin>) => Array.from({ length: 12 }, (_, i) => entries[i] ?? empty())

test('небо Aura: чёрно-белая обложка даёт запасные цвета', () => {
  assert.deepEqual(distinctHues(bins({})), [])
  assert.equal(auraPalette([], false).length, 3)
  assert.deepEqual(auraPalette([], false), auraPalette(AURA_FALLBACK, false))
})

test('небо Aura: соседние оттенки считаются одним цветом', () => {
  const red = { r: 220, g: 40, b: 40 }
  const orange = { r: 230, g: 120, b: 30 }
  const blue = { r: 40, g: 80, b: 220 }
  const picked = distinctHues(bins({ 0: bin(10, red), 1: bin(9, orange), 7: bin(5, blue) }))
  assert.deepEqual(picked, [red, blue])
  // Корзины 11 и 0 тоже соседи: круг оттенков замкнут.
  assert.equal(distinctHues(bins({ 11: bin(10, red), 0: bin(9, orange) })).length, 1)
})

test('небо Aura: случайный оттенок с малым весом не берётся', () => {
  assert.deepEqual(distinctHues(bins({ 4: bin(50, { r: 30, g: 200, b: 60 }, MIN_HUE_WEIGHT - 1) })), [])
})

test('небо Aura: всегда три цвета, на тёмной теме средние, на светлой пастель', () => {
  const one = [{ r: 30, g: 200, b: 60 }]
  for (const light of [false, true]) {
    const palette = auraPalette(one, light)
    assert.equal(palette.length, 3)
    for (const c of palette) {
      const [, , l] = rgbToHsl(c)
      if (light) assert.ok(l > 0.75 && l < 0.85, `светлая ${l}`)
      else assert.ok(l >= 0.41 && l <= 0.61, `тёмная ${l}`)
    }
  }
  // Дополненные цвета отличаются от первого.
  const [a, b, c] = auraPalette(one, false)
  assert.notDeepEqual(a, b)
  assert.notDeepEqual(b, c)
})
