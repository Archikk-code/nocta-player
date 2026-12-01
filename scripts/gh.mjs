// gh для скриптов сайта: на этой машине он стоит вручную в %LOCALAPPDATA%\Programs\gh\bin и может не быть в PATH.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const local = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'gh', 'bin', 'gh.exe')
const bin = process.env.GH ?? (process.platform === 'win32' && existsSync(local) ? local : 'gh')

/** Выполнить gh. quiet: вернуть вывод, а не печатать. */
export function gh(args, { quiet = false } = {}) {
  return execFileSync(bin, args, { encoding: 'utf8', stdio: quiet ? 'pipe' : 'inherit' })
}

/** true, если команда gh прошла (например, репозиторий или страница уже есть). */
export function ghOk(args) {
  try {
    gh(args, { quiet: true })
    return true
  } catch {
    return false
  }
}
