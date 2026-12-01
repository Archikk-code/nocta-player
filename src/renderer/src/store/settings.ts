import { create } from 'zustand'
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/types'

interface SettingsState {
  settings: Settings
  /** Источники на момент запуска: по разнице видно, что нужен перезапуск. */
  startSources: Settings['sources']
  ready: boolean
  load(): Promise<void>
  update(patch: Partial<Settings>): void
  replace(settings: Settings): void
}

export const useSettings = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  startSources: DEFAULT_SETTINGS.sources,
  ready: false,
  async load() {
    const settings = await window.nocta.getSettings()
    set({ settings, startSources: settings.sources, ready: true })
  },
  update(patch) {
    set({ settings: { ...get().settings, ...patch } })
    window.nocta.setSettings(patch).catch(() => {})
  },
  replace: (settings) => set({ settings })
}))
