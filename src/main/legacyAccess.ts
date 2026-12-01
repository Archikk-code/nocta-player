import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * Автонастройка доступа к SoundCloud убрана в 0.17.0, а её служба Windows у кого-то осталась:
 * NoctaAccess, папка в Program Files и драйвер WinDivert. Этот модуль умеет только найти её и удалить.
 */
const SERVICE = 'NoctaAccess'
const FOLDER = 'Nocta Access'

export interface LegacyResult {
  ok: boolean
  message: string
}

/** Только ASCII: PowerShell 5.1 получает текст в UTF-16, но так его проще читать в журналах Windows. */
export const REMOVE_COMMAND = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  `$target = Join-Path $env:ProgramFiles '${FOLDER}'`,
  `Stop-Service -Name '${SERVICE}' -Force`,
  'Get-Process winws | Where-Object { $_.Path -like "$target*" } | Stop-Process -Force',
  `& sc.exe delete '${SERVICE}' | Out-Null`,
  // Драйвер общий: пока работает чужой zapret, он остаётся.
  'if (-not (Get-Process winws)) { & sc.exe stop WinDivert | Out-Null; & sc.exe delete WinDivert | Out-Null }',
  'if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }'
].join('\n')

const encode = (script: string): string => Buffer.from(script, 'utf16le').toString('base64')

/**
 * Команда для обычного PowerShell: он запускает второй с правами администратора. Скрипт целиком лежит
 * в аргументе, файла на диске нет: файл во временной папке можно было бы подменить до запроса прав.
 */
export function elevatedLauncher(script: string, shell: string): string {
  const quote = (s: string) => `'${s.replace(/'/g, "''")}'`
  const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(script)].map(quote).join(',')
  return `$ErrorActionPreference = 'Stop'; Start-Process -FilePath ${quote(shell)} -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList ${args}`
}

/** Полный путь, а не имя из PATH: с правами администратора должен запуститься именно системный PowerShell. */
function systemTool(...parts: string[]): string {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', ...parts)
}

/** Числовой код состояния одинаков на всех языках Windows, слова вокруг него переведены. */
export function serviceExists(output: string): boolean {
  return /:\s+\d\s+[A-Z_]+/.test(output)
}

export async function legacyAccessInstalled(): Promise<boolean> {
  if (process.platform !== 'win32') return false
  try {
    const { stdout } = await run(systemTool('sc.exe'), ['query', SERVICE], { windowsHide: true, encoding: 'latin1' })
    return serviceExists(stdout)
  } catch {
    // Службы нет: sc.exe выходит с кодом 1060.
    return false
  }
}

export async function removeLegacyAccess(): Promise<LegacyResult> {
  if (!(await legacyAccessInstalled())) return { ok: true, message: 'Компонент не установлен.' }
  const shell = systemTool('WindowsPowerShell', 'v1.0', 'powershell.exe')
  try {
    await run(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(elevatedLauncher(REMOVE_COMMAND, shell))], { windowsHide: true })
  } catch {
    // Отказ в окне Windows это ошибка у Start-Process, а не сбой удаления.
    return { ok: false, message: 'Разрешение не получено, ничего не изменилось.' }
  }
  return (await legacyAccessInstalled())
    ? { ok: false, message: 'Не удалось удалить компонент. Попробуйте ещё раз.' }
    : { ok: true, message: 'Компонент удалён.' }
}
