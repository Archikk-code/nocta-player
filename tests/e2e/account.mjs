// Аккаунт на двух устройствах: две настоящие копии Nocta с отдельными данными и настоящие публичные ретрансляторы.
// Вход по коду, перенос лайков, плейлистов, профиля и друзей, снятие лайка на втором устройстве, выход.
// Запуск: npm run build && node tests/e2e/account.mjs [папка-для-скриншотов]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'nocta-shots'))
const WORK = mkdtempSync(path.join(tmpdir(), 'nocta-account-'))
/** Синхронизация: правка ждёт 8 секунд, затем части уходят на ретрансляторы, другое устройство читает их по подписке. */
const SYNC_TIMEOUT = 75000
mkdirSync(SHOTS, { recursive: true })

const results = []
const pageErrors = []
const stamp = Date.now().toString(36)

async function check(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    results.push({ name, ok: true })
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - started} мс)`)
  } catch (e) {
    results.push({ name, ok: false })
    console.log(`  FAIL ${name}: ${e.message.split('\n')[0]}`)
  }
}

async function launch(label, data) {
  const app = await electron.launch({ args: [ROOT, `--user-data-dir=${data}`], cwd: ROOT, timeout: 30000 })
  const page = await app.firstWindow()
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(`${label}: ${m.text()}`))
  await page.waitForSelector('.rail', { timeout: 20000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true))
  return { app, page }
}

const nav = async (page, label) => {
  // Разделы, кроме главных, спрятаны под «Ещё» (с 0.13).
  const inRail = page.locator('nav.rail').getByRole('button', { name: label, exact: true })
  if (await inRail.count()) await inRail.click()
  else {
    await page.locator('nav.rail').getByRole('button', { name: 'Ещё', exact: true }).click()
    await page.locator('.more-pop, .more-sheet').getByRole('button', { name: label, exact: true }).click()
  }
  await page.waitForTimeout(350)
}

const track = (n) => ({ id: `external:t${n}-${stamp}`, source: 'external', sourceId: `t${n}-${stamp}`, title: `Песня ${n} ${stamp}`, artist: `Исполнитель ${n}` })

/** Медиатека устройства A до запуска: три лайка и плейлист. Без сети: проверяется только перенос. */
function seed(dir) {
  mkdirSync(dir, { recursive: true })
  const now = Date.now()
  writeFileSync(
    path.join(dir, 'library.json'),
    JSON.stringify({
      liked: [track(1), track(2), track(3)],
      playlists: [{ id: `pl${stamp}`, name: `Плейлист ${stamp}`, tracks: [track(4), track(5)], createdAt: now, updatedAt: now }],
      history: []
    })
  )
}

const library = (page) => page.evaluate(() => window.nocta.loadLibrary())

async function waitFor(fn, timeout, what) {
  const until = Date.now() + timeout
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > until) throw new Error(`не дождались: ${what}`)
    await new Promise((r) => setTimeout(r, 1000))
  }
}

async function main() {
  console.log(`Данные: ${WORK}\nСкриншоты: ${SHOTS}`)
  seed(path.join(WORK, 'a'))
  const a = await launch('A', path.join(WORK, 'a'))
  const b = await launch('B', path.join(WORK, 'b'))
  let code = ''
  let pubkey = ''

  await check('устройство A: создание аккаунта и профиль', async () => {
    await nav(a.page, 'Друзья')
    await a.page.getByRole('button', { name: 'Создать новый' }).click()
    await a.page.locator('.friend-code code').waitFor({ timeout: 8000 })
    await a.page.evaluate((nick) => window.nocta.friendsUpdateProfile({ nick, name: 'Аня' }), `anya_${stamp}`)
    pubkey = (await a.page.evaluate(() => window.nocta.friendsState())).me
    return pubkey.slice(0, 8)
  })

  await check('устройство B: «Войти в аккаунт» показывает код', async () => {
    await nav(b.page, 'Друзья')
    await b.page.getByRole('button', { name: 'Войти в аккаунт' }).click()
    const text = await b.page.locator('.login-code').innerText({ timeout: 5000 })
    code = text.trim()
    if (!/^[0-9A-Z]{5}-[0-9A-Z]{5}$/.test(code)) throw new Error(code)
    await b.page.screenshot({ path: path.join(SHOTS, 'account-01-code.png') })
    return code
  })

  await check('устройство A находит B по коду и подключает', async () => {
    await nav(a.page, 'Настройки')
    await a.page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
    await a.page.getByLabel('Код нового устройства').fill(code.toLowerCase())
    await a.page.getByRole('button', { name: 'Найти' }).click()
    await a.page.getByText('Войти в аккаунт на устройстве').waitFor({ timeout: 30000 })
    await a.page.screenshot({ path: path.join(SHOTS, 'account-02-approve.png') })
    await a.page.getByRole('button', { name: 'Подключить' }).click()
    await a.page.locator('.toast').filter({ hasText: 'входит в аккаунт' }).waitFor({ timeout: 20000 })
  })

  await check('B вошёл: тот же ключ', async () => {
    const state = await waitFor(async () => {
      const s = await b.page.evaluate(() => window.nocta.friendsState())
      return s.enabled && s.me ? s : null
    }, 45000, 'ключ на B')
    if (state.me !== pubkey) throw new Error(`другой ключ ${state.me}`)
  })

  await check('на B пришли лайки, плейлист и профиль A', async () => {
    const started = Date.now()
    const lib = await waitFor(async () => {
      const l = await library(b.page)
      return l.liked.length === 3 && l.playlists.length === 1 ? l : null
    }, SYNC_TIMEOUT, 'медиатека на B')
    if (lib.liked.map((t) => t.id).join() !== [1, 2, 3].map((n) => track(n).id).join()) throw new Error('порядок лайков другой')
    if (lib.playlists[0].tracks.length !== 2) throw new Error('треки плейлиста')
    const profile = await waitFor(() => b.page.evaluate(() => window.nocta.friendsProfile()).then((p) => (p.name === 'Аня' ? p : null)), SYNC_TIMEOUT, 'профиль на B')
    await nav(b.page, 'Медиатека')
    await b.page.screenshot({ path: path.join(SHOTS, 'account-03-synced.png') })
    return `${Date.now() - started} мс, ник ${profile.nick}`
  })

  await check('снятый на B лайк исчезает на A', async () => {
    await b.page.getByRole('tab', { name: 'Любимое' }).click().catch(() => b.page.getByRole('button', { name: 'Любимое' }).click())
    const row = b.page.locator('.track-row').filter({ hasText: track(2).title })
    await row.hover()
    await row.getByRole('button', { name: 'Убрать из любимых' }).click()
    const started = Date.now()
    await waitFor(async () => {
      const l = await library(a.page)
      return l.liked.length === 2 && !l.liked.some((t) => t.id === track(2).id)
    }, SYNC_TIMEOUT, 'снятие лайка на A')
    return `${Date.now() - started} мс`
  })

  await check('новый плейлист с A появляется на B', async () => {
    const lib = await library(a.page)
    // Плейлист через сохранение окна: так же, как его сохраняет медиатека.
    await a.page.evaluate(() => window.location.reload())
    await a.page.waitForSelector('.rail', { timeout: 20000 })
    const now = Date.now()
    lib.playlists.unshift({ id: `pl2${stamp}`, name: `Второй ${stamp}`, tracks: [track(6)], createdAt: now, updatedAt: now })
    await a.page.evaluate((data) => window.nocta.saveLibrary(data), lib)
    await a.page.evaluate(() => window.location.reload())
    await waitFor(async () => (await library(b.page)).playlists.some((p) => p.name === `Второй ${stamp}`), SYNC_TIMEOUT, 'плейлист на B')
  })

  await check('выход на B: ключ и друзья стёрты, медиатека осталась', async () => {
    const dir = path.join(WORK, 'b')
    await nav(b.page, 'Настройки')
    await b.page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
    await b.page.getByRole('button', { name: 'Выйти из аккаунта' }).click()
    await b.page.screenshot({ path: path.join(SHOTS, 'account-04-logout.png') })
    const closed = new Promise((resolve) => b.app.process().once('exit', resolve))
    await b.page.getByRole('button', { name: 'Выйти', exact: true }).click()
    await Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(new Error('программа не перезапустилась')), 20000))])
    const key = JSON.parse(readFileSync(path.join(dir, 'friends-key.json'), 'utf8'))
    if (key) throw new Error('ключ остался')
    if (existsSync(path.join(dir, 'friends.json'))) throw new Error('друзья остались')
    const lib = JSON.parse(readFileSync(path.join(dir, 'library.json'), 'utf8'))
    if (!lib.liked.length) throw new Error('медиатека стёрта без галочки')
  })

  // Перезапущенную копию B Playwright не видит: её процесс завершаем сами.
  await new Promise((r) => setTimeout(r, 4000))
  try {
    const { execFileSync } = await import('node:child_process')
    const dir = path.join(WORK, 'b')
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*${dir}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
    ], { stdio: 'ignore' })
  } catch {
    // Процесса могло и не остаться.
  }
  await a.app.close()

  const failed = results.filter((r) => !r.ok)
  console.log(`\nИтог: ${results.length - failed.length}/${results.length}`)
  if (pageErrors.length) console.log(`Ошибки страницы (${pageErrors.length}):\n${[...new Set(pageErrors)].join('\n')}`)
  rmSync(WORK, { recursive: true, force: true, maxRetries: 5 })
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(2)
})
