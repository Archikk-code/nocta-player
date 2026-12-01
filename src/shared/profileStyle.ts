/** Цвет профиля: шапка без баннера и аватар без картинки. */

/** Готовые цвета: прежние восемь и ещё восемь, плюс любой свой через палитру. */
export const ACCENT_PRESETS = [
  '#a855f7', '#3b82f6', '#06b6d4', '#22c55e', '#eab308', '#f97316', '#ef4444', '#ec4899',
  '#6366f1', '#0ea5e9', '#14b8a6', '#84cc16', '#f59e0b', '#e11d48', '#8b5cf6', '#64748b'
]

/**
 * Убранные поля профиля: эмодзи-статус, второй цвет и узор шапки (до 0.99.99) и галерея (удалена 18.11.2026).
 * Они могут лежать в сохранённом профиле или прийти с устройства на старой версии: такие поля отбрасываются.
 */
export const LEGACY_PROFILE_FIELDS = ['emoji', 'accent2', 'pattern', 'gallery'] as const

export function withoutLegacyStyle<T extends object>(profile: T): T {
  if (!LEGACY_PROFILE_FIELDS.some((field) => field in profile)) return profile
  const copy = { ...profile } as Record<string, unknown>
  for (const field of LEGACY_PROFILE_FIELDS) delete copy[field]
  return copy as T
}
