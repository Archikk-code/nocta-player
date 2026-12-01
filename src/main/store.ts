import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { LibraryData } from '../shared/types'

const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES'])

/** В Windows файл на мгновение держат антивирус и индексатор: замена падает с EPERM, через миг проходит. */
async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.promises.rename(from, to)
    } catch (e) {
      if (attempt >= 4 || !BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e
      await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)))
    }
  }
}

/** JSON в папке данных приложения. Запись атомарная: сбой не оставит файл обрезанным. */
export class JsonFile<T> {
  private readonly file: string
  private queue: Promise<void> = Promise.resolve()

  constructor(name: string) {
    this.file = path.join(app.getPath('userData'), name)
  }

  read(): T | null {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as T
    } catch {
      return null
    }
  }

  /**
   * Записи идут по очереди. Сбой одной не ломает следующие: раньше после первой ошибки очередь оставалась
   * отклонённой, и до перезапуска ни настройки, ни медиатека больше не сохранялись.
   */
  write(data: T): Promise<void> {
    const json = JSON.stringify(data)
    const run = this.queue.catch(() => {}).then(async () => {
      const tmp = `${this.file}.tmp`
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true })
      await fs.promises.writeFile(tmp, json, 'utf8')
      await renameRetrying(tmp, this.file)
    })
    this.queue = run
    return run
  }

  /** Для выхода из программы: асинхронная запись не успела бы закончиться. */
  writeSync(data: T): void {
    const tmp = `${this.file}.sync.tmp`
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8')
    fs.renameSync(tmp, this.file)
  }
}

export const EMPTY_LIBRARY: LibraryData = { playlists: [], liked: [], history: [] }

export { mergeSettings } from '../shared/settings'

export function isLibraryData(v: unknown): v is LibraryData {
  const d = v as LibraryData | null
  return Boolean(d) && Array.isArray(d!.playlists) && Array.isArray(d!.liked) && Array.isArray(d!.history)
}
