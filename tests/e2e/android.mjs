/**
 * Проверка сборки для Android на компьютере: тот же бандл главного процесса (mobile/www/nodejs/main.js)
 * с поддельным модулем bridge и интерфейс Android в Chromium размером с телефон.
 * Сам телефон и Node 18 здесь не проверяются: для этого эмулятор (README, раздел Android).
 * Запуск: node tests/e2e/android.mjs  (снимки экрана в папке, которую он печатает)
 */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '../..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nocta-android-'))
const www = path.join(work, 'www')
const data = path.join(work, 'data')
const shots = path.join(work, 'shots')
fs.mkdirSync(data)
fs.mkdirSync(shots)

const vite = path.join(root, 'node_modules/vite/bin/vite.js')
execFileSync(process.execPath, [vite, 'build', '-c', 'vite.android-node.config.ts', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' })
execFileSync(process.execPath, [vite, 'build', '-c', 'vite.android.config.ts', '--logLevel', 'warn'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, NOCTA_HARNESS: www }
})

// NOCTA_NODE: путь к node.exe версии 18, как в nodejs-mobile; по умолчанию текущий Node.
// NOCTA_NODE_ARGS=--jitless: условия iPhone. Там Node.js без JIT, а значит без WebAssembly.
const nodeArgs = (process.env.NOCTA_NODE_ARGS ?? '').split(' ').filter(Boolean)
const node = spawn(process.env.NOCTA_NODE || process.execPath, [...nodeArgs, path.join(root, 'mobile/www/nodejs/main.js')], {
  cwd: root,
  // Поддельный модуль bridge лежит в tests/e2e/android/bridge: папка node_modules в репозиторий не попадает.
  env: { ...process.env, BRIDGE_DATA: data, NODE_PATH: path.join(root, 'tests/e2e/android') },
  stdio: ['ignore', 'pipe', 'pipe']
})
let nodeLog = ''
node.stdout.on('data', (d) => (nodeLog += d))
node.stderr.on('data', (d) => (nodeLog += d))

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = http.createServer((req, res) => {
  const file = path.join(www, decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (!file.startsWith(www) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const site = `http://localhost:${server.address().port}/index.html`

const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p))
const browser = await chromium.launch({ executablePath, args: ['--autoplay-policy=no-user-gesture-required'] })
const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' })
// Плеер держит <audio> вне документа: запоминаем элементы, которые запускались.
await context.addInitScript(() => {
  window.__audios = []
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function () {
    if (!window.__audios.includes(this)) window.__audios.push(this)
    return play.call(this)
  }
})
const page = await context.newPage()
const errors = []
const mediaRequests = []
page.on('request', (r) => r.url().startsWith('http://127.0.0.1:17863/') && mediaRequests.push(r.url()))
page.on('pageerror', (e) => errors.push(e.message))
if (process.env.DEBUG) page.on('console', (m) => console.log(`  [страница] ${m.text()}`))

let failed = 0
async function check(name, fn) {
  try {
    const note = await fn()
    console.log(`  ok  ${name}${note ? `: ${note}` : ''}`)
  } catch (e) {
    failed++
    console.log(`  ОШИБКА  ${name}: ${e.message.split('\n')[0]}`)
  }
}
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) })
/** Внизу четыре вкладки и «Ещё»: остальные разделы открываются из шторки. */
const nav = async (label) => {
  const tab = page.locator('.rail').getByRole('button', { name: label, exact: true })
  if (await tab.count()) return tab.click()
  await page.locator('.rail').getByRole('button', { name: 'Ещё', exact: true }).click()
  await page.locator('.more-sheet').getByRole('button', { name: label, exact: true }).click()
}

try {
  await page.goto(site)

  await check('интерфейс открылся, панель разделов внизу', async () => {
    await page.locator('.rail').waitFor({ timeout: 20000 })
    const rail = await page.locator('.rail').boundingBox()
    if (rail.y < 700) throw new Error(`панель на высоте ${rail.y}`)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth)
    if (wide > 393) throw new Error(`страница шире экрана: ${wide}`)
    return `платформа ${await page.evaluate(() => window.nocta.platform)}`
  })

  await check('главная загрузилась из Node', async () => {
    await page.locator('.section .card').first().waitFor({ timeout: 45000 })
    await page.waitForTimeout(2500)
    await shot('01-home')
  })

  await check('поиск находит трек SoundCloud', async () => {
    await nav('Поиск')
    await page.locator('.search-bar input').fill('кино группа крови')
    const section = page.locator('.section').filter({ has: page.locator('h2', { hasText: 'SoundCloud' }) }).first()
    await section.locator('.card-button').first().waitFor({ timeout: 30000 })
    await page.waitForTimeout(1500)
    await shot('02-search')
    return (await section.locator('.card').first().innerText()).replace(/\s+/g, ' ')
  })

  await check('трек играет через локальный сервер 127.0.0.1', async () => {
    await page.locator('.section').filter({ has: page.locator('h2', { hasText: 'SoundCloud' }) }).first().locator('.card-button').first().click()
    await page.waitForFunction(
      () => window.__audios.some((a) => !a.paused && a.currentTime > 1),
      null,
      { timeout: 45000 }
    )
    await page.locator('.mini').waitFor()
    await shot('03-mini')
    if (!mediaRequests.some((u) => u.includes('/remote/stream'))) throw new Error('звук шёл мимо локального сервера')
    return `${mediaRequests.length} запросов к локальному серверу`
  })

  await check('сервер звука отвечает только окну программы', async () => {
    // Порт виден всем программам телефона: без токена это чтение музыки из памяти и открытый прокси.
    const own = mediaRequests.find((u) => u.includes('/remote/stream'))
    if (!/^http:\/\/127\.0\.0\.1:17863\/[0-9a-f]{32}\//.test(own)) throw new Error('в адресе окна нет токена')
    const target = encodeURIComponent('https://example.com/')
    for (const url of [`http://127.0.0.1:17863/remote/stream?u=${target}`, `http://127.0.0.1:17863/${'0'.repeat(32)}/remote/stream?u=${target}`]) {
      const status = (await fetch(url)).status
      if (status !== 403) throw new Error(`чужой запрос получил ответ ${status}`)
    }
    return 'без токена и с чужим токеном 403'
  })

  await check('страница плеера', async () => {
    await nav('Плеер')
    await page.locator('.player-page').waitFor()
    await page.waitForTimeout(800)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth)
    if (wide > 393) throw new Error(`шире экрана: ${wide}`)
    await shot('04-player')
  })

  await check('кнопка «Назад» Android возвращает на прошлую страницу', async () => {
    const handled = await page.evaluate(() => {
      const e = new CustomEvent('nocta-back', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    })
    if (!handled) throw new Error('не обработана')
    await page.locator('.search-bar').waitFor({ timeout: 5000 })
  })

  for (const [label, file] of [
    ['Медиатека', '05-library'],
    ['Друзья', '07-friends'],
    ['Настройки', '08-settings']
  ]) {
    await check(`раздел «${label}»`, async () => {
      await nav(label)
      await page.waitForTimeout(900)
      const wide = await page.evaluate(() => document.documentElement.scrollWidth)
      if (wide > 393) throw new Error(`шире экрана: ${wide}`)
      await shot(file)
    })
  }

  await check('в настройках нет разделов только для Windows', async () => {
    // «Сеть» убрана в 0.17 на всех платформах.
    for (const hidden of ['Система', 'Клавиши', 'Сеть']) {
      if (await page.locator('.settings-nav').getByRole('button', { name: hidden }).count()) throw new Error(`есть «${hidden}»`)
    }
  })

  await check('профиль: открывается из «Ещё», без аккаунта есть вход', async () => {
    await nav('Профиль')
    await page.getByRole('button', { name: 'Войти в аккаунт' }).waitFor({ timeout: 5000 })
    await page.waitForTimeout(600)
    await shot('09-profile')
  })

  await check('нижняя панель: все вкладки на экране, без прокрутки', async () => {
    const boxes = await page.locator('.rail .rail-btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]))
    if (boxes.length !== 5) throw new Error(`вкладок ${boxes.length}`)
    if (boxes.some(([l, r]) => l < 0 || r > 393)) throw new Error(JSON.stringify(boxes))
    await page.locator('.rail').getByRole('button', { name: 'Ещё', exact: true }).click()
    const more = await page.locator('.more-sheet .rail-btn').count()
    await page.waitForTimeout(700)
    await shot('10-more')
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('nocta-back', { cancelable: true })))
    await page.locator('.more-sheet').waitFor({ state: 'detached', timeout: 3000 })
    return `в «Ещё» ${more} разделов, «Назад» закрывает шторку`
  })

  await check('нет ошибок страницы', async () => {
    if (errors.length) throw new Error(errors.join(' | '))
  })
} finally {
  await browser.close()
  server.close()
  node.kill()
}

const log = path.join(data, 'errors.log')
if (fs.existsSync(log)) console.log(`errors.log:\n${fs.readFileSync(log, 'utf8').slice(0, 2000)}`)
if (nodeLog.trim()) console.log(`вывод Node:\n${nodeLog.slice(0, 2000)}`)
console.log(`снимки: ${shots}`)
console.log(failed ? `не прошло: ${failed}` : 'всё прошло')
process.exit(failed ? 1 : 0)
