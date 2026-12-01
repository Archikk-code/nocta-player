import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SMOKE_BOX, smokeLoop } from '../src/renderer/src/lib/smokeLoop.ts'

const numbers = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)

test('петля Nebula: замкнутый путь из конечных чисел', () => {
  for (const t of [0, 17.3, 600, 86400]) {
    for (const layer of [0, 1] as const) {
      const d = smokeLoop(t, layer)
      assert.match(d, /^M[\d.\- ]+(C[\d.\- ]+)+Z$/)
      assert.ok(numbers(d).every(Number.isFinite), `${t}/${layer}`)
    }
  }
})

test('петля Nebula: не уходит далеко за свой квадрат, иначе свечение обрежется', () => {
  for (let t = 0; t < 2000; t += 7.7) {
    for (const n of numbers(smokeLoop(t))) assert.ok(n > -40 && n < SMOKE_BOX + 40, `${t}: ${n}`)
  }
})

test('петля Nebula: форма меняется со временем и одинакова при одном и том же времени', () => {
  assert.equal(smokeLoop(12), smokeLoop(12))
  assert.notEqual(smokeLoop(12), smokeLoop(20))
  // Вторая линия рядом с главной, но не совпадает с ней.
  assert.notEqual(smokeLoop(12, 1), smokeLoop(12, 0))
})
