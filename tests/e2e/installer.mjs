// Сквозная проверка установщика в песочнице: файлы, ярлыки и данные остаются во временной папке,
// в реестр пишется только тестовый ключ NoctaSandboxTest, который удаляется в конце.
// Запуск: npm run dist && node tests/e2e/installer.mjs [папка-для-скриншотов]
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'nocta-shots'))
const SANDBOX = mkdtempSync(path.join(tmpdir(), 'nocta-setup-'))
const DATA = path.join(SANDBOX, 'data')
const DIR = path.join(SANDBOX, 'Programs', 'Nocta')
// NOCTA_DIST: другая папка сборки, если dist занята запущенной программой.
const DIST = process.env.NOCTA_DIST ?? path.join(ROOT, 'dist')
const UNPACKED = path.join(DIST, 'win-unpacked/Nocta.exe')
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
const SETUP_EXE = path.join(DIST, `Nocta-Setup-${VERSION}.exe`)
const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NoctaSandboxTest'
mkdirSync(SHOTS, { recursive: true })

const results = []
let activePage = null

async function check(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    results.push(true)
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - started} мс)`)
  } catch (e) {
    results.push(false)
    console.log(`  FAIL ${name}: ${e.message.split('\n')[0]}`)
    await activePage?.screenshot({ path: path.join(SHOTS, `setup-fail-${results.length}.png`) }).catch(() => {})
  }
}

function regValue(name) {
  const out = execFileSync('reg', ['query', REG_KEY, '/v', name], { encoding: 'utf8' })
  return out.split('\n').find((l) => l.includes(name))?.trim().split(/\s{2,}/).pop()
}

function stopSandboxProcesses() {
  const root = SANDBOX.replace(/'/g, "''")
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Get-Process Nocta -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '${root}*' -or $_.Path -like '*\\NoctaSetup\\*' } | Stop-Process -Force -ErrorAction SilentlyContinue; exit 0`
  ])
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function regExists() {
  try {
    execFileSync('reg', ['query', REG_KEY], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

// NOCTA_NO_LINKS: копии из песочницы не перехватывают ссылки nocta:// у настоящей установки.
const env = { ...process.env, NOCTA_SETUP_SANDBOX: SANDBOX, NOCTA_NO_LINKS: '1' }
let nextPort = 9400
/**
 * С 0.99.99 у собранного exe выключен отладчик Node (Electron fuses), и Playwright _electron его не запустит.
 * Поэтому окно подключается по CDP, как настоящий Setup.exe ниже. app повторяет нужное от ElectronApplication.
 */
const launch = async (exe, extra = []) => {
  const port = nextPort++
  const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${DATA}`, ...extra], { env, stdio: 'ignore' })
  const end = Date.now() + 30000
  let browser = null
  while (!browser && Date.now() < end) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)
    if (!browser) await new Promise((r) => setTimeout(r, 400))
  }
  if (!browser) throw new Error(`окно ${path.basename(exe)} не открылось за 30 секунд`)
  let page = null
  while (!page && Date.now() < end + 15000) {
    page = browser.contexts().flatMap((c) => c.pages())[0] ?? null
    if (!page) await new Promise((r) => setTimeout(r, 200))
  }
  if (!page) throw new Error('нет окна')
  activePage = page
  await page.waitForSelector('.setup', { timeout: 20000 })
  const app = {
    process: () => child,
    close: async () => {
      await browser.close().catch(() => {})
      try {
        process.kill(child.pid)
      } catch {
        // Уже вышел.
      }
    }
  }
  return { app, page }
}

const tick = (page) => page.waitForTimeout(450)
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
const button = (page, name) => page.getByRole('button', { name, exact: true })

async function waitFor(fn, label, ms = 15000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (fn()) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`не дождались: ${label}`)
}

async function main() {
  console.log(`Песочница: ${SANDBOX}\nСкриншоты: ${SHOTS}`)
  let { app, page } = await launch(UNPACKED)

  await check('приветствие и шаги', async () => {
    await tick(page)
    await shot(page, '30-setup-welcome')
    const steps = await page.locator('.setup-steps li').allInnerTexts()
    if (steps.length !== 5) throw new Error(steps.join())
    if (await page.getByText('Запустить без установки').count()) throw new Error('кнопка запуска без установки на месте')
    return steps.map((s) => s.trim()).join(' → ')
  })

  await check('оформление: светлая и тёмная меняются сразу и сохраняются', async () => {
    await button(page, 'Продолжить').click()
    await tick(page)
    await page.getByRole('radio', { name: 'Светлая' }).click()
    await page.waitForTimeout(760)
    await shot(page, '31-setup-theme-light')
    const light = await page.evaluate(() => document.documentElement.dataset.kind)
    await page.getByRole('radio', { name: 'Тёмная' }).click()
    await page.waitForTimeout(760)
    await shot(page, '32-setup-theme-dark')
    const dark = await page.evaluate(() => document.documentElement.dataset.kind)
    await button(page, 'Светлая тема').click()
    await page.waitForTimeout(760)
    const toggled = await page.evaluate(() => document.documentElement.dataset.kind)
    if (light !== 'light' || dark !== 'dark' || toggled !== 'light') throw new Error(`${light} ${dark} ${toggled}`)
    return 'светлая → тёмная → светлая кнопкой'
  })

  await check('шаг назад и параметры', async () => {
    await button(page, 'Продолжить').click()
    await tick(page)
    await button(page, 'Назад').click()
    await tick(page)
    if (!(await page.getByRole('radio', { name: 'Светлая' }).count())) throw new Error('назад не сработал')
    await button(page, 'Продолжить').click()
    await tick(page)
    await page.getByRole('switch', { name: /Запускать вместе/ }).click()
    await shot(page, '33-setup-options')
    return await page.locator('.setup-path span').innerText()
  })

  await check('чужая папка с файлами не трогается', async () => {
    const foreign = path.join(SANDBOX, 'Foreign', 'Nocta')
    mkdirSync(foreign, { recursive: true })
    writeFileSync(path.join(foreign, 'мои-документы.txt'), 'важно')
    const error = await page.evaluate(
      (dir) =>
        window.noctaSetup
          .install({ dir, desktop: false, startMenu: false, startOnBoot: false, theme: 'dark' })
          .then(() => null, (e) => e.message),
      path.dirname(foreign)
    )
    if (!error?.includes('другие файлы')) throw new Error(`ошибки нет: ${error}`)
    if (readFileSync(path.join(foreign, 'мои-документы.txt'), 'utf8') !== 'важно') throw new Error('файл пострадал')
    if (readdirSync(foreign).length !== 1) throw new Error(readdirSync(foreign).join())
    return error
  })

  await check('установка: файлы, ярлыки, реестр, тема', async () => {
    await button(page, 'Установить').click()
    await page.waitForSelector('.setup-check', { timeout: 120000 })
    await tick(page)
    await shot(page, '34-setup-done')
    if (!existsSync(path.join(DIR, 'Nocta.exe'))) throw new Error('нет Nocta.exe')
    if (!existsSync(path.join(DIR, 'resources/app.asar'))) throw new Error('нет app.asar')
    if (existsSync(`${DIR}.installing`)) throw new Error('осталась временная папка')
    for (const link of ['Desktop/Nocta.lnk', 'StartMenu/Nocta.lnk']) {
      if (!existsSync(path.join(SANDBOX, link))) throw new Error(`нет ярлыка ${link}`)
    }
    const uninstall = regValue('UninstallString')
    if (!uninstall.includes('--uninstall') || !uninstall.includes('Nocta.exe')) throw new Error(uninstall)
    if (regValue('DisplayVersion') !== VERSION) throw new Error('версия в реестре')
    const settings = JSON.parse(readFileSync(path.join(DATA, 'settings.json'), 'utf8'))
    if (settings.theme !== 'light' || settings.startOnBoot !== true) throw new Error(JSON.stringify(settings).slice(0, 80))
    return `${readdirSync(DIR).length} записей, тема ${settings.theme}`
  })

  await check('запуск установленной программы, без режима установщика', async () => {
    await page.getByRole('switch', { name: /Запустить Nocta/ }).waitFor()
    const pid = app.process().pid
    await button(page, 'Готово').click()
    await waitFor(() => !isAlive(pid), 'выход установщика', 10000)
    const exe = path.join(DIR, 'Nocta.exe').toLowerCase()
    const list = () =>
      execFileSync('powershell', ['-NoProfile', '-Command', "Get-Process Nocta -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }"], {
        encoding: 'utf8'
      }).toLowerCase()
    await waitFor(() => list().includes(exe), 'процесс установленной Nocta')
    return 'процесс запущен из папки установки'
  })

  await check('обновление при запущенной программе останавливается до удаления файлов', async () => {
    await new Promise((r) => setTimeout(r, 1500))
    ;({ app, page } = await launch(UNPACKED))
    const count = readdirSync(DIR).length
    const error = await page.evaluate(
      (dir) =>
        window.noctaSetup
          .install({ dir, desktop: true, startMenu: true, startOnBoot: false, theme: 'dark' })
          .then(() => null, (e) => e.message),
      DIR
    )
    if (!error?.includes('запущена')) throw new Error(`ошибка: ${error}`)
    if (readdirSync(DIR).length !== count) throw new Error('файлы затронуты')
    return error
  })

  await check('обновление после закрытия программы', async () => {
    const exe = path.join(DIR, 'Nocta.exe').replace(/'/g, "''")
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Get-Process Nocta -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Force -ErrorAction SilentlyContinue; exit 0`
    ])
    await new Promise((r) => setTimeout(r, 1200))
    writeFileSync(path.join(DIR, 'мои-заметки.txt'), 'не трогать')
    const info = await page.evaluate(() => window.noctaSetup.info())
    if (info.existingVersion !== VERSION) throw new Error(`версия ${info.existingVersion}`)
    await page.evaluate(
      (dir) => window.noctaSetup.install({ dir, desktop: false, startMenu: true, startOnBoot: false, theme: 'dark' }),
      DIR
    )
    if (existsSync(path.join(SANDBOX, 'Desktop/Nocta.lnk'))) throw new Error('ярлык на столе не убран')
    if (!existsSync(path.join(DIR, 'мои-заметки.txt'))) throw new Error('чужой файл удалён')
    return 'обновлено, посторонний файл на месте'
  })

  await app.close().catch(() => {})

  await check('удаление: только наши файлы, данные и посторонний файл остаются', async () => {
    writeFileSync(path.join(DATA, 'library.json'), '{"playlists":[],"liked":[],"history":[]}')
    ;({ app, page } = await launch(path.join(DIR, 'Nocta.exe'), ['--uninstall']))
    await tick(page)
    await shot(page, '35-uninstall')
    await button(page, 'Удалить').click()
    await page.getByRole('heading', { name: 'Nocta удалена' }).waitFor({ timeout: 15000 })
    const pid = app.process().pid
    await page.locator('.setup-actions').getByRole('button', { name: 'Закрыть' }).click()
    await waitFor(() => !isAlive(pid), 'выход процесса', 10000)
    // Скрипт стирает записи по одной: судить можно о конце очистки, а не об очередном исчезнувшем файле.
    await waitFor(() => readdirSync(DIR).join() === 'мои-заметки.txt', 'конец очистки', 35000).catch(() => {
      throw new Error(`осталось: ${readdirSync(DIR).join()}`)
    })
    if (regExists()) throw new Error('ключ реестра остался')
    if (existsSync(path.join(SANDBOX, 'StartMenu/Nocta.lnk'))) throw new Error('ярлык остался')
    if (!existsSync(path.join(DATA, 'library.json'))) throw new Error('данные удалены без спроса')
    return 'файлы программы и реестр удалены'
  })

  await check('настоящий Setup.exe: распаковка, заставка, полная установка', async () => {
    stopSandboxProcesses()
    await new Promise((r) => setTimeout(r, 1000))
    rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
    const port = 9377
    const child = spawn(SETUP_EXE, [`--remote-debugging-port=${port}`, `--user-data-dir=${DATA}`], {
      env,
      detached: true,
      stdio: 'ignore'
    })
    child.unref()
    let browser = null
    const end = Date.now() + 45000
    while (!browser && Date.now() < end) {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)
      if (!browser) await new Promise((r) => setTimeout(r, 500))
    }
    if (!browser) throw new Error('установщик не открылся за 45 секунд')
    const started = Date.now()
    let setup = null
    while (!setup && Date.now() - started < 15000) {
      setup = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('setup.html'))
      if (!setup) await new Promise((r) => setTimeout(r, 200))
    }
    if (!setup) throw new Error('нет окна установщика')
    activePage = setup
    await setup.waitForSelector('.setup')
    await button(setup, 'Продолжить').click()
    await tick(setup)
    await button(setup, 'Продолжить').click()
    await tick(setup)
    await setup.getByRole('switch', { name: /Ярлык на рабочем/ }).click()
    await button(setup, 'Установить').click()
    await setup.waitForSelector('.setup-check', { timeout: 120000 })
    await tick(setup)
    await setup.getByRole('switch', { name: /Запустить Nocta/ }).click()
    await button(setup, 'Готово').click().catch(() => {})
    await browser.close().catch(() => {})
    if (!existsSync(path.join(DIR, 'resources/app.asar'))) throw new Error('файлы не скопированы')
    const manifest = JSON.parse(readFileSync(path.join(DIR, 'nocta-install.json'), 'utf8'))
    if (manifest.version !== VERSION) throw new Error(manifest.version)
    return `установлено из ${path.basename(SETUP_EXE)}, версия ${manifest.version}`
  })

  await check('полное удаление вместе с данными и самой папкой', async () => {
    stopSandboxProcesses()
    await new Promise((r) => setTimeout(r, 1500))
    ;({ app, page } = await launch(path.join(DIR, 'Nocta.exe'), ['--uninstall']))
    await page.getByRole('switch', { name: /Удалить и мои данные/ }).click()
    await button(page, 'Удалить').click()
    await page.getByRole('heading', { name: 'Nocta удалена' }).waitFor({ timeout: 15000 })
    const pid = app.process().pid
    await page.locator('.setup-actions').getByRole('button', { name: 'Закрыть' }).click()
    await waitFor(() => !isAlive(pid), 'выход процесса', 10000)
    await waitFor(() => !existsSync(DIR), 'удаление папки программы', 30000)
    await waitFor(() => !existsSync(DATA), 'удаление данных', 15000)
    return 'папка программы и данные удалены'
  })

  try {
    execFileSync('reg', ['delete', REG_KEY, '/f'], { stdio: 'ignore' })
  } catch {
    // Ключа уже нет.
  }
  const failed = results.filter((ok) => !ok).length
  console.log(`\nИтог: ${results.length - failed}/${results.length}`)
  stopSandboxProcesses()
  await new Promise((r) => setTimeout(r, 2500))
  try {
    rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  } catch (e) {
    console.log(`Песочница удалена не полностью: ${e.message}`)
  }
  process.exit(failed ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(2)
})
