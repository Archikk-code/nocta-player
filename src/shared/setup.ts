import type { CustomTheme, ThemeId } from './themes'

export interface SetupInfo {
  mode: 'install' | 'uninstall'
  version: string
  defaultDir: string
  existingVersion: string | null
  /** Папка, в которой найдена текущая установка Nocta (если установлена). */
  existingDir: string | null
  /** Стоит версия из старого установщика: она будет удалена, данные останутся. */
  legacyInstalled: boolean
  sizeBytes: number
  freeBytes: number | null
  systemDark: boolean
  /** Тема, автозапуск и своя тема из уже сохранённых настроек: обновление их не сбрасывает. */
  theme: ThemeId
  customTheme: CustomTheme
  startOnBoot: boolean
}

export interface SetupOptions {
  dir: string
  desktop: boolean
  startMenu: boolean
  startOnBoot: boolean
}

export interface SetupProgress {
  phase: 'prepare' | 'copy' | 'finish'
  done: number
  total: number
  file: string
}

export interface SetupApi {
  info(): Promise<SetupInfo>
  chooseDir(current: string): Promise<string | null>
  setTheme(theme: ThemeId): Promise<void>
  install(options: SetupOptions): Promise<void>
  uninstall(removeData: boolean, targetDir?: string): Promise<void>
  finish(launch: boolean): Promise<void>
  close(): void
  minimize(): void
  onProgress(cb: (progress: SetupProgress) => void): () => void
}

declare global {
  interface Window {
    noctaSetup: SetupApi
  }
}
