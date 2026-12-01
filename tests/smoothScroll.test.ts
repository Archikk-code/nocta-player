import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isMouseWheel, stepTowards } from '../src/renderer/src/lib/scrollMath.ts'

test('доезд к цели: монотонно, без перелёта и не зависит от частоты кадров', () => {
  let a = 0
  let b = 0
  for (let t = 0; t < 400; t += 16) a = stepTowards(a, 300, 16)
  for (let t = 0; t < 400; t += 8) b = stepTowards(b, 300, 8)
  assert.ok(a <= 300 && b <= 300)
  assert.ok(Math.abs(a - b) < 1)
  let p = 0
  let steps = 0
  while (p !== 300 && steps < 200) {
    const next = stepTowards(p, 300, 16)
    assert.ok(next >= p)
    p = next
    steps++
  }
  assert.equal(p, 300)
  assert.ok(steps < 60)
})

test('мышь отличается от тачпада', () => {
  assert.equal(isMouseWheel({ deltaMode: 0, deltaY: 100 }), true)
  assert.equal(isMouseWheel({ deltaMode: 1, deltaY: 3 }), true)
  assert.equal(isMouseWheel({ deltaMode: 0, deltaY: 4.5 }), false)
  assert.equal(isMouseWheel({ deltaMode: 0, deltaY: 12 }), false)
})
