import { execFile, spawn } from 'node:child_process'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { resolveTheme, themeBackground, type ThemeId } from '../shared/themes'
import type { SetupInfo, SetupOptions, SetupProgress } from '../shared/setup'
import { removeLegacyAccess } from './legacyAccess'
import { JsonFile, mergeSettings } from './store'
import type { Settings } from '../shared/types'

const run = promisify(execFile)

const APP_NAME = 'Nocta'
const EXE_NAME = `${APP_NAME}.exe`
const MANIFEST = 'nocta-install.json'
const UNINSTALL_ROOT = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
const OLD_INSTALLER = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'nocta-player', `Uninstall ${APP_NAME}.exe`)

/** Песочница нужна тестам: всё пишется в указанную папку, а не в систему пользователя. */
const SANDBOX = process.env.NOCTA_SETUP_SANDBOX

interface Manifest {
  version: string
  /** Файлы и папки верхнего уровня: при удалении ничего постороннего не тронем. */
  entries: string[]
}

interface Places {
  defaultDir: string
  desktop: string
  startMenu: string
  registryKey: string
}

function places(): Places {
  if (SANDBOX) {
    return {
      defaultDir: path.join(SANDBOX, 'Programs', APP_NAME),
      desktop: path.join(SANDBOX, 'Desktop'),
      startMenu: path.join(SANDBOX, 'StartMenu'),
      registryKey: `${UNINSTALL_ROOT}\\NoctaSandboxTest`
    }
  }
  return {
    defaultDir: path.join(app.getPath('home'), 'AppData', 'Local', 'Programs', APP_NAME),
    desktop: app.getPath('desktop'),
    startMenu: path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    registryKey: `${UNINSTALL_ROOT}\\${APP_NAME}`
  }
}

export type SetupMode = 'install' | 'uninstall'

export function detectSetupMode(): SetupMode | null {
  if (process.argv.includes('--uninstall')) return 'uninstall'
  if (process.env.PORTABLE_EXECUTABLE_FILE || SANDBOX) return 'install'
  return null
}

/** Папка всегда заканчивается на Nocta: выбранный каталог пользователя нельзя считать своим. */
function normalizeTarget(dir: string): string {
  return path.basename(dir).toLowerCase() === APP_NAME.toLowerCase() ? dir : path.join(dir, APP_NAME)
}

async function readManifest(dir: string): Promise<Manifest | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, MANIFEST), 'utf8')) as Manifest
  } catch {
    return null
  }
}

async function readInstallLocation(registryKey: string): Promise<string | null> {
  try {
    const { stdout } = await run('reg', ['query', registryKey, '/v', 'InstallLocation'], { windowsHide: true })
    const line = stdout.split(/\r?\n/).find((l) => l.includes('InstallLocation'))
    if (!line) return null
    const match = line.match(/REG_\w+\s+(.+)$/)
    const value = match?.[1]?.trim()
    return value || null
  } catch {
    return null
  }
}

async function detectExisting(defaultDir: string, registryKey: string): Promise<{ dir: string; manifest: Manifest } | null> {
  const candidates: string[] = []
  const regDir = await readInstallLocation(registryKey)
  if (regDir) candidates.push(regDir)
  if (!candidates.some((c) => path.resolve(c).toLowerCase() === path.resolve(defaultDir).toLowerCase())) {
    candidates.push(defaultDir)
  }
  for (const dir of candidates) {
    const manifest = await readManifest(dir)
    if (manifest && existsSync(path.join(dir, EXE_NAME))) {
      return { dir, manifest }
    }
  }
  return null
}

async function listFiles(root: string): Promise<{ rel: string; size: number }[]> {
  const out: { rel: string; size: number }[] = []
  const walk = async (dir: string) => {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name)
      if (item.isDirectory()) await walk(full)
      else out.push({ rel: path.relative(root, full), size: (await fs.stat(full)).size })
    }
  }
  await walk(root)
  return out
}

function freeBytes(dir: string): Promise<number | null> {
  let probe = dir
  while (!existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe)
  return fs.statfs(probe).then(
    (s) => s.bavail * s.bsize,
    () => null
  )
}

/**
 * Только что закрытая Nocta держит свои файлы ещё до пары секунд: Windows отпускает их не сразу после выхода
 * процесса. Поэтому «занято» повторяется несколько раз; запущенная программа так и останется занятой.
 */
const BUSY_RETRIES = 8
const BUSY_DELAY_MS = 400

async function whenFree<T>(action: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await action()
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (attempt >= BUSY_RETRIES || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) throw e
      await new Promise((resolve) => setTimeout(resolve, BUSY_DELAY_MS))
    }
  }
}

async function removeEntries(dir: string, entries: string[]): Promise<void> {
  for (const entry of entries) await fs.rm(path.join(dir, entry), { recursive: true, force: true })
}

function explain(e: unknown): string {
  const code = (e as NodeJS.ErrnoException).code
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
    return 'Nocta сейчас запущена или папка занята. Закройте программу и нажмите «Повторить».'
  }
  if (code === 'ENOSPC') return 'На диске закончилось место.'
  return (e as Error).message
}

class Installer {
  private window: BrowserWindow | null = null
  private installedTo: string | null = null

  constructor(private readonly mode: SetupMode) {}

  private send(progress: SetupProgress): void {
    this.window?.webContents.send('setup:progress', progress)
  }

  private settingsFile = new JsonFile<Partial<Settings>>('settings.json')

  private async saveSettings(patch: Partial<Settings>): Promise<void> {
    await this.settingsFile.write(mergeSettings({ ...this.settingsFile.read(), ...patch }))
  }

  private async info(): Promise<SetupInfo> {
    const { defaultDir, registryKey } = places()
    const source = path.dirname(process.execPath)
    const existing =
      this.mode === 'uninstall'
        ? await readManifest(source).then((manifest) => (manifest ? { dir: source, manifest } : null))
        : await detectExisting(defaultDir, registryKey)
    const targetDir = this.mode === 'uninstall' ? source : (existing?.dir ?? defaultDir)
    const sizeBytes = this.mode === 'install' ? (await listFiles(source)).reduce((n, f) => n + f.size, 0) : 0
    const saved = mergeSettings(this.settingsFile.read())
    return {
      mode: this.mode,
      version: app.getVersion(),
      defaultDir: targetDir,
      existingVersion: existing?.manifest.version ?? null,
      existingDir: existing?.dir ?? null,
      legacyInstalled: !SANDBOX && existsSync(OLD_INSTALLER),
      sizeBytes,
      freeBytes: await freeBytes(targetDir),
      systemDark: nativeTheme.shouldUseDarkColors,
      theme: saved.theme,
      customTheme: saved.customTheme,
      startOnBoot: saved.startOnBoot
    }
  }

  private async copyPayload(source: string, target: string): Promise<string[]> {
    const staging = `${target}.installing`
    await fs.rm(staging, { recursive: true, force: true })
    const files = await listFiles(source)
    const total = files.reduce((n, f) => n + f.size, 0)
    let done = 0
    let lastSentAt = 0
    const STREAM_THRESHOLD = 4 * 1024 * 1024
    const maybeReport = (file: string, force = false) => {
      const now = Date.now()
      if (!force && now - lastSentAt < 100) return
      lastSentAt = now
      this.send({ phase: 'copy', done, total, file })
    }

    for (const file of files) {
      const from = path.join(source, file.rel)
      const to = path.join(staging, file.rel)
      await fs.mkdir(path.dirname(to), { recursive: true })
      const name = path.basename(file.rel)
      if (file.size <= STREAM_THRESHOLD) {
        // Системное копирование без JS-буферов: быстрее и не нагружает сборщик мусора установщика.
        await fs.copyFile(from, to)
        done += file.size
        maybeReport(name)
      } else {
        const counter = new Transform({
          transform: (chunk: Buffer, _enc, cb) => {
            done += chunk.length
            maybeReport(name)
            cb(null, chunk)
          }
        })
        await pipeline(
          createReadStream(from, { highWaterMark: 1024 * 1024 }),
          counter,
          createWriteStream(to, { highWaterMark: 1024 * 1024 })
        )
      }
    }
    maybeReport('', true)

    const previous = await readManifest(target)
    if (previous) {
      // Проверяем заранее: нельзя удалить половину файлов и упасть на запущенном exe.
      await whenFree(async () => {
        const handle = await fs.open(path.join(target, EXE_NAME), 'r+')
        await handle.close()
      })
      await whenFree(() => removeEntries(target, [...previous.entries, MANIFEST]))
    } else if (existsSync(target) && (await fs.readdir(target)).length) {
      throw new Error(`В папке ${target} уже есть другие файлы. Выберите пустую папку.`)
    }

    await fs.mkdir(target, { recursive: true })
    const entries = await fs.readdir(staging)
    for (const entry of entries) await fs.rename(path.join(staging, entry), path.join(target, entry))
    await fs.rm(staging, { recursive: true, force: true })
    return entries
  }

  private async registerApp(target: string, sizeBytes: number): Promise<void> {
    const { registryKey } = places()
    const exe = path.join(target, EXE_NAME)
    const values: [string, string, string][] = [
      ['DisplayName', 'REG_SZ', APP_NAME],
      ['DisplayVersion', 'REG_SZ', app.getVersion()],
      ['Publisher', 'REG_SZ', APP_NAME],
      ['DisplayIcon', 'REG_SZ', exe],
      ['InstallLocation', 'REG_SZ', target],
      ['UninstallString', 'REG_SZ', `"${exe}" --uninstall`],
      ['NoModify', 'REG_DWORD', '1'],
      ['NoRepair', 'REG_DWORD', '1'],
      ['EstimatedSize', 'REG_DWORD', String(Math.round(sizeBytes / 1024))]
    ]
    for (const [name, type, value] of values) {
      await run('reg', ['add', registryKey, '/v', name, '/t', type, '/d', value, '/f'])
    }
  }

  private shortcut(file: string, target: string): void {
    const ok = shell.writeShortcutLink(file, 'create', {
      target: path.join(target, EXE_NAME),
      cwd: target,
      description: 'Музыкальный плеер Nocta',
      // Значок явно: иначе Windows берёт его из кэша, а там мог остаться значок Electron от прошлой сборки.
      icon: path.join(target, EXE_NAME),
      iconIndex: 0,
      appUserModelId: 'com.nocta.player'
    })
    if (!ok) throw new Error(`Не удалось создать ярлык: ${file}`)
  }

  private async install(options: SetupOptions): Promise<void> {
    const target = normalizeTarget(options.dir)
    const { desktop, startMenu } = places()
    const source = path.dirname(process.execPath)

    if (!SANDBOX && existsSync(OLD_INSTALLER)) {
      this.send({ phase: 'prepare', done: 0, total: 1, file: 'Удаляем прошлую версию' })
      await run(OLD_INSTALLER, ['/S']).catch(() => {})
    }

    const previousManifest = await readManifest(target)
    const entries = await this.copyPayload(source, target)
    this.send({ phase: 'finish', done: 1, total: 1, file: 'Настраиваем систему' })

    const manifest: Manifest = { version: app.getVersion(), entries }
    await fs.writeFile(path.join(target, MANIFEST), JSON.stringify(manifest), 'utf8')

    await fs.mkdir(startMenu, { recursive: true })
    const menuLink = path.join(startMenu, `${APP_NAME}.lnk`)
    const desktopLink = path.join(desktop, `${APP_NAME}.lnk`)
    if (options.startMenu) this.shortcut(menuLink, target)
    else await fs.rm(menuLink, { force: true })
    if (options.desktop) {
      await fs.mkdir(desktop, { recursive: true })
      this.shortcut(desktopLink, target)
    } else if (previousManifest) {
      await fs.rm(desktopLink, { force: true })
    }
    // Обновить кэш значков: при установке поверх старой версии панель задач иначе показывает прежний значок.
    if (!SANDBOX) await run('ie4uinit.exe', ['-show']).catch(() => {})

    const { size } = await fs.stat(path.join(target, EXE_NAME))
    await this.registerApp(target, (await listFiles(target)).reduce((n, f) => n + f.size, size))

    if (!SANDBOX) app.setLoginItemSettings({ openAtLogin: options.startOnBoot, path: path.join(target, EXE_NAME) })
    // Тему установщик сохраняет только по щелчку на карточке (setTheme): обновление не сбрасывает выбранную в программе.
    await this.saveSettings({ startOnBoot: options.startOnBoot })
    this.installedTo = target
  }

  private launchInstalled(): void {
    if (!this.installedTo) return
    // Иначе установленная копия решит, что она снова установщик.
    const env = { ...process.env }
    for (const key of Object.keys(env)) {
      if (key.startsWith('PORTABLE_EXECUTABLE') || key === 'NOCTA_SETUP_SANDBOX') delete env[key]
    }
    const args = SANDBOX ? [`--user-data-dir=${app.getPath('userData')}`] : []
    // Копия из песочницы теста не забирает ссылки nocta:// у настоящей установки: папку потом удалят.
    if (SANDBOX) env.NOCTA_NO_LINKS = '1'
    spawn(path.join(this.installedTo, EXE_NAME), args, { detached: true, stdio: 'ignore', env }).unref()
  }

  /**
   * Запущенный exe не может удалить сам себя, поэтому хвост доделывает фоновый PowerShell.
   * Он ждёт выхода программы и повторяет удаление: вспомогательные процессы Chromium запущены
   * из того же exe и держат файлы ещё несколько мгновений. Удаляются только записи из манифеста.
   * EncodedCommand передаёт текст в UTF-16, поэтому кириллица в пути не ломается.
   */
  private async uninstall(removeData: boolean, targetDir?: string): Promise<void> {
    const runningDir = path.dirname(process.execPath)
    const dir = targetDir ? normalizeTarget(targetDir) : runningDir
    const selfUninstall = path.resolve(dir).toLowerCase() === path.resolve(runningDir).toLowerCase()
    const { desktop, startMenu, registryKey } = places()
    const manifest = await readManifest(dir)
    if (!manifest) throw new Error('Это не установленная копия Nocta.')

    if (!selfUninstall) {
      // Удаляем из внешнего установщика: убеждаемся заранее, что Nocta не запущена, прежде чем трогать файлы и ярлыки.
      const exePath = path.join(dir, EXE_NAME)
      if (existsSync(exePath)) {
        await whenFree(async () => {
          const handle = await fs.open(exePath, 'r+')
          await handle.close()
        })
      }
    }

    // Компонент доступа из версий до 0.17.0 лежит в Program Files: без удаления он остался бы в системе после программы.
    if (!SANDBOX) await removeLegacyAccess()

    await fs.rm(path.join(desktop, `${APP_NAME}.lnk`), { force: true })
    await fs.rm(path.join(startMenu, `${APP_NAME}.lnk`), { force: true })
    await run('reg', ['delete', registryKey, '/f']).catch(() => {})
    // Ссылки nocta://u/… программа регистрирует сама при запуске: после удаления им некуда вести.
    if (!SANDBOX) await run('reg', ['delete', 'HKCU\\Software\\Classes\\nocta', '/f']).catch(() => {})
    if (!SANDBOX) app.setLoginItemSettings({ openAtLogin: false, path: path.join(dir, EXE_NAME) })

    if (!selfUninstall) {
      await whenFree(() => removeEntries(dir, [...manifest.entries, MANIFEST]))
      const left = await fs.readdir(dir).catch(() => null)
      if (left && left.length === 0) await fs.rmdir(dir).catch(() => {})
      if (removeData) await fs.rm(app.getPath('userData'), { recursive: true, force: true }).catch(() => {})
      return
    }

    const quote = (s: string) => `'${s.replace(/'/g, "''")}'`
    const script = [
      `$target = ${quote(dir)}`,
      `$entries = @(${[...manifest.entries, MANIFEST].map(quote).join(',')})`,
      `while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 200 }`,
      'for ($i = 0; $i -lt 60; $i++) {',
      '  $left = @($entries | Where-Object { Test-Path -LiteralPath (Join-Path $target $_) })',
      '  if ($left.Count -eq 0) { break }',
      '  foreach ($e in $left) { Remove-Item -LiteralPath (Join-Path $target $e) -Recurse -Force -ErrorAction SilentlyContinue }',
      '  Start-Sleep -Milliseconds 500',
      '}',
      'if (-not (Get-ChildItem -LiteralPath $target -Force -ErrorAction SilentlyContinue)) {',
      '  Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue',
      '}',
      removeData ? `Remove-Item -LiteralPath ${quote(app.getPath('userData'))} -Recurse -Force -ErrorAction SilentlyContinue` : ''
    ].join('\n')

    // Прямой запуск не годится: с detached у PowerShell нет консоли и он не работает, а без detached
    // libuv кладёт процесс в job, который убивается вместе с родителем. Потомки в этот job не попадают,
    // поэтому короткий посредник запускает настоящий скрипт через Start-Process и сразу завершается.
    // Рабочая папка не должна лежать внутри удаляемой, иначе саму папку стереть нельзя.
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const launcher = `Start-Process -FilePath powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','${encoded}')`
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', launcher], {
      windowsHide: true,
      cwd: os.tmpdir()
    })
  }

  private registerIpc(): void {
    const handle = (name: string, fn: (...args: never[]) => unknown) => {
      ipcMain.handle(`setup:${name}`, async (_e, ...args) => {
        try {
          return { ok: true, value: await (fn as (...a: unknown[]) => unknown)(...args) }
        } catch (e) {
          return { ok: false, error: explain(e) }
        }
      })
    }
    handle('info', () => this.info())
    handle('chooseDir', async (current: string) => {
      const res = await dialog.showOpenDialog(this.window!, {
        title: 'Куда установить Nocta',
        defaultPath: current,
        properties: ['openDirectory', 'createDirectory']
      })
      return res.canceled || !res.filePaths[0] ? null : normalizeTarget(res.filePaths[0])
    })
    handle('setTheme', async (theme: ThemeId) => {
      // Установщик предлагает только эти три: другое значение из окна в настройки не пишется.
      if (theme !== 'system' && theme !== 'dark' && theme !== 'light') return
      this.window?.setBackgroundColor(themeBackground(resolveTheme(theme, nativeTheme.shouldUseDarkColors)))
      await this.saveSettings({ theme })
    })
    handle('install', (options: SetupOptions) => this.install(options))
    handle('uninstall', (removeData: boolean, targetDir?: string) => this.uninstall(removeData, targetDir))
    handle('finish', async (launch: boolean) => {
      if (launch) this.launchInstalled()
      setTimeout(() => app.quit(), 150)
    })
    ipcMain.on('setup:close', () => app.quit())
    ipcMain.on('setup:minimize', () => this.window?.minimize())
  }

  start(): void {
    process.noAsar = true
    this.registerIpc()
    const saved = mergeSettings(this.settingsFile.read())
    const theme = resolveTheme(saved.theme, nativeTheme.shouldUseDarkColors)
    this.window = new BrowserWindow({
      width: 820,
      height: 560,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      backgroundColor: themeBackground(theme, saved.customTheme),
      titleBarStyle: 'hidden',
      webPreferences: {
        preload: path.join(__dirname, '../preload/setup.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        webgl: false,
        devTools: !app.isPackaged
      }
    })
    this.window.once('ready-to-show', () => this.window?.show())
    this.window.on('closed', () => {
      this.window = null
    })
    if (process.env.ELECTRON_RENDERER_URL) {
      this.window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/setup.html`)
    } else {
      this.window.loadFile(path.join(__dirname, '../renderer/setup.html'))
    }
  }
}

export function startSetup(mode: SetupMode): void {
  new Installer(mode).start()
}
