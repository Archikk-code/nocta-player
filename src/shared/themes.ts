export type ThemeId =
  | 'system'
  | 'dark'
  | 'amoled'
  | 'graphite'
  | 'midnight'
  | 'forest'
  | 'wine'
  | 'light'
  | 'sand'
  | 'sky'
  | 'rose'
  | 'custom'

export type ThemeKind = 'dark' | 'light'
export type ResolvedTheme = Exclude<ThemeId, 'system'>

export interface ThemeMeta {
  id: Exclude<ResolvedTheme, 'custom'>
  name: string
  kind: ThemeKind
  /** Цвета для карточки предпросмотра: фон, поверхность, текст. */
  swatch: [string, string, string]
}

export const THEMES: ThemeMeta[] = [
  { id: 'dark', name: 'Ночь', kind: 'dark', swatch: ['#08080a', '#17171b', '#f5f5f7'] },
  { id: 'amoled', name: 'Чёрная', kind: 'dark', swatch: ['#000000', '#101012', '#f5f5f7'] },
  { id: 'graphite', name: 'Графит', kind: 'dark', swatch: ['#1b1c20', '#2a2b31', '#f2f2f4'] },
  { id: 'midnight', name: 'Полночь', kind: 'dark', swatch: ['#0a0f1f', '#172036', '#eef2ff'] },
  { id: 'forest', name: 'Лес', kind: 'dark', swatch: ['#0a1410', '#15251d', '#ecf7f0'] },
  { id: 'wine', name: 'Вино', kind: 'dark', swatch: ['#160a10', '#2a151f', '#fbeff4'] },
  { id: 'light', name: 'День', kind: 'light', swatch: ['#f5f5f6', '#ffffff', '#121216'] },
  { id: 'sand', name: 'Песок', kind: 'light', swatch: ['#f5f0e6', '#fffaf1', '#2a2418'] },
  { id: 'sky', name: 'Небо', kind: 'light', swatch: ['#eaf1fb', '#ffffff', '#101a2e'] },
  { id: 'rose', name: 'Роза', kind: 'light', swatch: ['#faeef1', '#ffffff', '#2c1319'] }
]

/** Своя тема: три цвета, остальное выводится из них. Акцент настраивается отдельно. */
export interface CustomTheme {
  /** Фон окна. */
  bg: string
  /** Панели, карточки и всплывающие окна. */
  surface: string
  text: string
}

export const DEFAULT_CUSTOM_THEME: CustomTheme = { bg: '#10131c', surface: '#1b2030', text: '#eef1f8' }

const HEX = /^#[0-9a-f]{6}$/i
/** Доля основного текста во вторичном и третичном: как у встроенных тем. */
const TEXT_2_SHARE = 0.68
const TEXT_3_SHARE = 0.58
/** Меньше этого вторичный текст читать трудно, а подписи не видно совсем. */
const TEXT_2_CONTRAST = 4.5
const TEXT_3_CONTRAST = 3
const OVERLAY_ALPHA = 0.88

type Channels = [number, number, number]

function channels(hex: string): Channels {
  const n = parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}

function toHex(c: Channels): string {
  return `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
}

/** Относительная яркость по WCAG: от 0 у чёрного до 1 у белого. */
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Контраст двух цветов по WCAG: от 1 до 21. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

function mix(a: string, b: string, shareOfA: number): string {
  const ca = channels(a)
  const cb = channels(b)
  return toHex([0, 1, 2].map((i) => ca[i] * shareOfA + cb[i] * (1 - shareOfA)) as Channels)
}

/** Текст, приглушённый фоном, но не слабее заданного контраста: при бледной паре он остаётся ближе к основному. */
function mutedText(text: string, bg: string, share: number, minContrast: number): string {
  for (let s = share; s < 1; s += 0.04) {
    const color = mix(text, bg, s)
    if (contrastRatio(color, bg) >= minContrast) return color
  }
  return text
}

/** Настройки приходят из файла и из резервной копии: в оформление попадают только цвета вида #rrggbb. */
export function parseCustomTheme(raw: unknown): CustomTheme {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const color = (key: keyof CustomTheme) => {
    const value = r[key]
    return typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : DEFAULT_CUSTOM_THEME[key]
  }
  return { bg: color('bg'), surface: color('surface'), text: color('text') }
}

/** Переменные CSS своей темы. Линии, наведение и тени берутся из вида темы (data-kind). */
export function customThemeVars(custom: CustomTheme): Record<string, string> {
  const [r, g, b] = channels(custom.surface)
  return {
    '--bg': custom.bg,
    '--bg-raised': custom.surface,
    '--bg-overlay': `rgba(${r}, ${g}, ${b}, ${OVERLAY_ALPHA})`,
    '--text': custom.text,
    '--text-2': mutedText(custom.text, custom.bg, TEXT_2_SHARE, TEXT_2_CONTRAST),
    '--text-3': mutedText(custom.text, custom.bg, TEXT_3_SHARE, TEXT_3_CONTRAST)
  }
}

export const CUSTOM_THEME_VARS = Object.keys(customThemeVars(DEFAULT_CUSTOM_THEME))

export function isThemeId(value: unknown): value is ThemeId {
  return value === 'system' || value === 'custom' || THEMES.some((t) => t.id === value)
}

export function resolveTheme(theme: ThemeId, systemDark: boolean): ResolvedTheme {
  if (theme === 'system') return systemDark ? 'dark' : 'light'
  return theme
}

/** У своей темы вид решает, что светлее: текст (тёмная) или фон (светлая). */
export function themeKind(theme: ResolvedTheme, custom: CustomTheme = DEFAULT_CUSTOM_THEME): ThemeKind {
  if (theme === 'custom') return luminance(custom.text) >= luminance(custom.bg) ? 'dark' : 'light'
  return THEMES.find((t) => t.id === theme)?.kind ?? 'dark'
}

export function themeBackground(theme: ResolvedTheme, custom: CustomTheme = DEFAULT_CUSTOM_THEME): string {
  if (theme === 'custom') return custom.bg
  return THEMES.find((t) => t.id === theme)?.swatch[0] ?? '#08080a'
}
