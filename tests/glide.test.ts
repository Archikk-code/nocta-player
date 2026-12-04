import { test } from 'node:test'
import assert from 'node:assert/strict'
import { easeInOutCubic, scrollTargetFor } from '../src/renderer/src/lib/glide.ts'

test('кривая прокрутки: начинается в нуле, кончается в единице, середина посередине', () => {
  assert.equal(easeInOutCubic(0), 0)
  assert.equal(easeInOutCubic(1), 1)
  assert.equal(easeInOutCubic(0.5), 0.5)
})

test('кривая прокрутки: только вперёд, без перескоков назад', () => {
  let prev = 0
  for (let i = 1; i <= 100; i++) {
    const v = easeInOutCubic(i / 100)
    assert.ok(v >= prev, `${i}: ${v} < ${prev}`)
    prev = v
  }
})

test('кривая прокрутки: мягкий разгон и мягкое торможение', () => {
  // У краёв шаг маленький, в середине большой: текст не дёргается ни в начале, ни в конце.
  const edge = easeInOutCubic(0.05) - easeInOutCubic(0)
  const middle = easeInOutCubic(0.55) - easeInOutCubic(0.5)
  const end = easeInOutCubic(1) - easeInOutCubic(0.95)
  assert.ok(edge < middle / 10 && end < middle / 10, `${edge} ${middle} ${end}`)
})

test('scrollTargetFor: ставит активную строку на нужную долю высоты даже без position: relative на контейнере', () => {
  const box = {
    scrollTop: 50,
    scrollHeight: 1200,
    clientHeight: 200,
    getBoundingClientRect: () => ({ top: 440 })
  }
  // Ситуация на телефоне: offsetParent — внешний .stage-grid, поэтому offsetTop завышен на 440px,
  // а реальная координата строки внутри box — 160px от начала списка (rect.top = 440 + 160 - 50 = 550).
  const el = {
    offsetParent: {},
    offsetTop: 600,
    offsetHeight: 30,
    getBoundingClientRect: () => ({ top: 550 })
  }
  const target = scrollTargetFor(box, el, 0.36)
  // 160 - 200*0.36 + 15 = 103
  assert.equal(target, 103)

  // Когда offsetParent === box, берётся точный offsetTop без влияния CSS scale.
  const positionedEl = {
    offsetParent: box,
    offsetTop: 160,
    offsetHeight: 30,
    getBoundingClientRect: () => ({ top: 999 })
  }
  assert.equal(scrollTargetFor(box, positionedEl, 0.36), 103)
})
