/**
 * Проверка APK на эмуляторе или телефоне: ставит отладочную сборку, подключается к WebView приложения
 * через отладочный порт Chromium и проходит главное: Node.js в телефоне, поиск, звук, игра в фоне,
 * кнопки в шторке, кнопка «Назад».
 * Нужно: запущенный эмулятор (или телефон с отладкой по USB) и собранный `npm run android`.
 * Запуск: node tests/e2e/android-device.mjs [путь к apk]
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _android as android } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '../..')
const sdk = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk')
const adbPath = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
const adb = (...args) => execFileSync(adbPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const PKG = 'com.nocta.player'
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'nocta-device-'))

const abi = adb('shell', 'getprop', 'ro.product.cpu.abi').trim()
const suffix = abi === 'x86_64' ? '-x86_64' : abi === 'armeabi-v7a' ? '-armv7' : ''
const apk = process.argv[2] ?? path.join(root, 'dist', `Nocta-${version}${suffix}-debug.apk`)
// adb на Windows не открывает пути с кириллицей: копия во временную папку.
const tmpApk = path.join(os.tmpdir(), 'nocta-test.apk')
fs.copyFileSync(apk, tmpApk)
adb('install', '-r', tmpApk)
adb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS')
adb('shell', 'am', 'force-stop', PKG)
adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`)

const [device] = await android.devices()
if (!device) throw new Error('нет эмулятора или телефона в adb devices')
const webview = await device.webView({ pkg: PKG }, { timeout: 30000 })
const page = await webview.page()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))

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
const shot = (name) => {
  adb('shell', 'screencap', '-p', '/sdcard/nocta-shot.png')
  adb('pull', '/sdcard/nocta-shot.png', path.join(shots, `${name}.png`))
}
/** Внизу четыре вкладки и «Ещё»: остальные разделы открываются из шторки. */
const nav = async (label) => {
  const tab = page.locator('.rail').getByRole('button', { name: label, exact: true })
  if (await tab.count()) return tab.click()
  await page.locator('.rail').getByRole('button', { name: 'Ещё', exact: true }).click()
  await page.locator('.more-sheet').getByRole('button', { name: label, exact: true }).click()
}
// Плеер держит <audio> вне документа: элементы находим через запомненный движком список.
const audioState = () =>
  page.evaluate(() => {
    const els = window.__audios ?? []
    const a = els.find((x) => !x.paused) ?? els[0]
    return a ? { paused: a.paused, time: a.currentTime } : null
  })

try {
  await page.evaluate(() => {
    window.__audios = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (!window.__audios.includes(this)) window.__audios.push(this)
      return play.call(this)
    }
  })

  await check('Node.js в телефоне отвечает', async () => {
    const info = await page.evaluate(() => window.nocta.appInfo())
    if (info.version !== version) throw new Error(JSON.stringify(info))
    return info.userData
  })

  await check('главная загрузилась', async () => {
    await page.locator('.section .card').first().waitFor({ timeout: 60000 })
    await page.waitForTimeout(2000)
    shot('01-home')
  })

  await check('поиск и воспроизведение SoundCloud', async () => {
    await nav('Поиск')
    await page.locator('.search-bar input').fill('кино группа крови')
    const section = page.locator('.section').filter({ has: page.locator('h2', { hasText: 'SoundCloud' }) }).first()
    await section.locator('.card-button').first().waitFor({ timeout: 40000 })
    await section.locator('.card-button').first().click()
    await page.waitForFunction(() => (window.__audios ?? []).some((a) => !a.paused && a.currentTime > 2), null, { timeout: 60000 })
    shot('02-playing')
    return `${(await audioState()).time.toFixed(1)} с`
  })

  await check('уведомление с кнопками и медиасессия', async () => {
    await page.waitForTimeout(1500)
    const media = adb('shell', 'dumpsys', 'media_session')
    const own = media.slice(media.indexOf('package=com.nocta.player'))
    if (!/state=PlaybackState \{state=PLAYING/.test(own.slice(0, 1500))) throw new Error('медиасессия не в состоянии «играет»')
    if (!own.slice(0, 2000).includes('Группа крови')) throw new Error('в медиасессии нет названия трека')
    const notes = adb('shell', 'dumpsys', 'notification')
    if (!/pkg=com\.nocta\.player.*channel=playback.*FOREGROUND_SERVICE.*actions=3/.test(notes)) throw new Error('нет уведомления воспроизведения с тремя кнопками')
  })

  await check('музыка играет в фоне с выключенным экраном', async () => {
    const before = (await audioState()).time
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
    adb('shell', 'input', 'keyevent', 'KEYCODE_SLEEP')
    await new Promise((r) => setTimeout(r, 20000))
    const after = await audioState()
    adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
    adb('shell', 'wm', 'dismiss-keyguard')
    adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`)
    if (after.paused || after.time < before + 15) throw new Error(`было ${before.toFixed(1)}, стало ${after.time.toFixed(1)}, пауза ${after.paused}`)
    return `+${(after.time - before).toFixed(1)} с за 20 с`
  })

  await check('кнопка «Пауза» в шторке ставит на паузу', async () => {
    adb('shell', 'cmd', 'media_session', 'dispatch', 'pause')
    await page.waitForFunction(() => (window.__audios ?? []).every((a) => a.paused), null, { timeout: 10000 })
    adb('shell', 'cmd', 'media_session', 'dispatch', 'play')
    await page.waitForFunction(() => (window.__audios ?? []).some((a) => !a.paused), null, { timeout: 10000 })
  })

  await check('кнопка «Назад» Android: шаг по страницам', async () => {
    await nav('Настройки')
    await page.locator('.settings-page').waitFor()
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    await page.locator('.search-bar').waitFor({ timeout: 5000 })
    shot('03-back')
  })

  await check('профиль и друзья открываются', async () => {
    await nav('Друзья')
    await page.waitForTimeout(800)
    await nav('Профиль')
    await page.waitForTimeout(800)
    shot('04-profile')
  })

  await check('друзья: ключ создаётся, ретрансляторы на связи', async () => {
    let state = await page.evaluate(() => window.nocta.friendsEnable())
    for (let i = 0; i < 40 && !state.relays?.online; i++) {
      await page.waitForTimeout(500)
      state = await page.evaluate(() => window.nocta.friendsState())
    }
    if (!state.enabled || !state.relays?.online || !state.code) throw new Error(JSON.stringify({ enabled: state.enabled, relays: state.relays, code: state.code }))
    const rtc = await page.evaluate(() => typeof RTCPeerConnection === 'function')
    if (!rtc) throw new Error('в WebView нет WebRTC')
    return `ретрансляторов ${state.relays.online}/${state.relays.total}, код ${state.code}, ключ ${state.persistent ? 'сохранён' : 'не сохранён'}`
  })

  await check('нет ошибок страницы', async () => {
    if (errors.length) throw new Error(errors.join(' | '))
  })
} finally {
  await device.close().catch(() => {})
}

console.log(`снимки: ${shots}`)
console.log(failed ? `не прошло: ${failed}` : 'всё прошло')
process.exit(failed ? 1 : 0)
