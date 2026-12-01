import { toast, useUi } from '../store/ui'

const ASKED_KEY = 'nocta-legacy-access-asked'

function alreadyAsked(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) !== null
  } catch {
    return false
  }
}

function rememberAsked(): void {
  try {
    localStorage.setItem(ASKED_KEY, '1')
  } catch {
    // Хранилище недоступно: спросим ещё раз при следующем запуске.
  }
}

export async function removeLegacyAccess(): Promise<boolean> {
  const result = await window.nocta.legacyAccessRemove().catch((e: Error) => ({ ok: false, message: e.message }))
  toast(result.message, result.ok ? 'info' : 'error')
  return result.ok
}

/**
 * Настройка доступа к SoundCloud убрана в 0.17.0, а её служба Windows могла остаться.
 * Один раз предлагаем её удалить; позже это делается в Настройки → Система.
 */
export async function offerLegacyAccessCleanup(): Promise<void> {
  if (window.nocta.platform !== 'windows' || alreadyAsked()) return
  const installed = await window.nocta.legacyAccess().catch(() => false)
  if (!installed) return
  rememberAsked()
  useUi.getState().askConfirm({
    title: 'Удалить компонент доступа?',
    text: 'Настройка доступа к SoundCloud убрана из Nocta, а её служба Windows осталась на компьютере и больше не используется. Windows спросит разрешение администратора. Позже её можно удалить в Настройки → Система.',
    action: 'Удалить',
    cancel: 'Позже',
    onConfirm: () => void removeLegacyAccess()
  })
}
