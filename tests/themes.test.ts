import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  contrastRatio,
  customThemeVars,
  DEFAULT_CUSTOM_THEME,
  parseCustomTheme,
  resolveTheme,
  THEMES,
  themeBackground,
  themeKind
} from '../src/shared/themes.ts'

const night = { bg: '#08080a', surface: '#131316', text: '#f5f5f7' }
const paper = { bg: '#f5f0e6', surface: '#fffaf1', text: '#2a2418' }

test('своя тема: тёмная или светлая определяется тем, что светлее, текст или фон', () => {
  assert.equal(themeKind('custom', night), 'dark')
  assert.equal(themeKind('custom', paper), 'light')
  // Серый фон со светлым текстом это тёмная тема: линии и наведение должны осветлять, а не затемнять.
  assert.equal(themeKind('custom', { bg: '#808080', surface: '#8a8a8a', text: '#ffffff' }), 'dark')
  assert.equal(themeKind('custom', { bg: '#808080', surface: '#8a8a8a', text: '#000000' }), 'light')
})

test('встроенные темы не зависят от своей', () => {
  assert.equal(themeKind('dark', paper), 'dark')
  assert.equal(themeKind('sand', night), 'light')
  assert.equal(themeBackground('amoled', paper), '#000000')
})

test('своя тема: фон окна берётся из её цвета', () => {
  assert.equal(themeBackground('custom', paper), '#f5f0e6')
  assert.equal(resolveTheme('custom', true), 'custom')
  assert.equal(resolveTheme('system', false), 'light')
})

test('своя тема: переменные оформления', () => {
  const vars = customThemeVars(night)
  assert.equal(vars['--bg'], '#08080a')
  assert.equal(vars['--bg-raised'], '#131316')
  assert.equal(vars['--text'], '#f5f5f7')
  assert.equal(vars['--bg-overlay'], 'rgba(19, 19, 22, 0.88)')
  // Вторичный текст лежит между текстом и фоном и остаётся читаемым на фоне.
  assert.match(vars['--text-2'], /^#[0-9a-f]{6}$/)
  assert.ok(contrastRatio(vars['--text-2'], night.bg) >= 4.5, vars['--text-2'])
  assert.ok(contrastRatio(vars['--text-3'], night.bg) >= 3, vars['--text-3'])
  assert.ok(contrastRatio(vars['--text-2'], night.bg) < contrastRatio(night.text, night.bg))
})

test('своя тема: вторичный текст читается и на светлом фоне', () => {
  const vars = customThemeVars(paper)
  assert.ok(contrastRatio(vars['--text-2'], paper.bg) >= 4.5, vars['--text-2'])
  assert.ok(contrastRatio(vars['--text-3'], paper.bg) >= 3, vars['--text-3'])
})

test('контраст: чёрное на белом 21, одинаковые цвета 1', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21)
  assert.equal(contrastRatio('#336699', '#336699'), 1)
  assert.equal(contrastRatio('#ffffff', '#000000'), contrastRatio('#000000', '#ffffff'))
})

test('своя тема из файла настроек: чужие значения заменяются стандартными', () => {
  assert.deepEqual(parseCustomTheme(paper), paper)
  assert.deepEqual(parseCustomTheme({ bg: '#ABCDEF', surface: '#123456', text: '#ffffff' }), { bg: '#abcdef', surface: '#123456', text: '#ffffff' })
  assert.deepEqual(parseCustomTheme(null), DEFAULT_CUSTOM_THEME)
  assert.deepEqual(parseCustomTheme('red'), DEFAULT_CUSTOM_THEME)
  // Одно испорченное поле не ломает остальные.
  assert.deepEqual(parseCustomTheme({ bg: 'url(javascript:1)', surface: '#123456', text: 12 }), {
    bg: DEFAULT_CUSTOM_THEME.bg,
    surface: '#123456',
    text: DEFAULT_CUSTOM_THEME.text
  })
})

test('у каждой встроенной темы читаемый текст на фоне', () => {
  for (const t of THEMES) assert.ok(contrastRatio(t.swatch[2], t.swatch[0]) >= 7, t.id)
  assert.ok(contrastRatio(DEFAULT_CUSTOM_THEME.text, DEFAULT_CUSTOM_THEME.bg) >= 7)
})
