// Работа при блокировке. Настоящий российский провайдер здесь не участвует: Chromium направляет заблокированные
// адреса на локальный сервер, который принимает соединение и молчит, как фильтр у провайдера.
// Обхода блокировок в программе нет с 0.17: проверяется, что она быстро отказывает и играет превью.
// Запуск: npm run build && node tests/e2e/russia.mjs [папка-для-скриншотов]
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'nocta-shots'))
const DATA = mkdtempSync(path.join(tmpdir(), 'nocta-russia-'))
const BLOCKED = ['soundcloud.com', '*.soundcloud.com', '*.soundcloud.cloud', '*.sndcdn.com', '*.deezer.com', 'api.audius.co', 'lrclib.net']
/** Таймаут заблокированного источника 7 секунд: первый трек терпит одно ожидание, а дальше задержки быть не должно. */
const FIRST_LIMIT_MS = 12000
const NEXT_LIMIT_MS = 5000
mkdirSync(SHOTS, { recursive: true })

const results = []

async function check(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    results.push(true)
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - started} мс)`)
  } catch (e) {
    results.push(false)
    console.log(`  FAIL ${name}: ${e.message.split('\n')[0]}`)
  }
}

const track = (fields) => ({ id: `test:${fields.title}`, sourceId: 'test', artist: 'Daft Punk', title: 'Get Lucky', durationMs: 248000, ...fields })

async function main() {
  const hole = createServer((socket) => socket.on('error', () => {}))
  await new Promise((resolve) => hole.listen(0, '127.0.0.1', resolve))
  const rules = BLOCKED.map((host) => `MAP ${host} 127.0.0.1:${hole.address().port}`).join(', ')

  const app = await electron.launch({
    args: [ROOT, `--user-data-dir=${DATA}`, `--host-resolver-rules=${rules}`],
    cwd: ROOT,
    env: { ...process.env, NOCTA_DISCORD_APP_ID: '1000000000000000000', DISCORD_INSTANCE_ID: '7' },
    timeout: 30000
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.rail', { timeout: 20000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true))

  const resolve = (t) =>
    page.evaluate(async (item) => {
      const started = Date.now()
      const stream = await window.nocta.resolve(item)
      return { ...stream, ms: Date.now() - started }
    }, t)

  await check('SoundCloud недоступен: Nocta ничего не ставит и не предлагает (настройка доступа убрана в 0.17)', async () => {
    // Раньше окно появлялось после повторной проверки через 15 секунд.
    await page.waitForTimeout(20000)
    const dialogs = await page.getByRole('dialog').count()
    if (dialogs) throw new Error(`открыто окон: ${dialogs}`)
    return 'окон нет'
  })

  await check('тексты: LRCLIB недоступен, текст приходит из запасного источника, а не ошибкой', async () => {
    const lyrics = await page.evaluate(() => window.nocta.lyrics({ title: 'Never Broke Again', artist: 'xxxmanera' }))
    if (!lyrics.synced?.length || lyrics.source !== 'NetEase') throw new Error(JSON.stringify(lyrics).slice(0, 120))
    const credits = lyrics.synced.filter((line) => /作词|作曲|编曲/.test(line.text))
    if (credits.length) throw new Error(`титры в тексте: ${credits[0].text}`)
    return `${lyrics.synced.length} строк из ${lyrics.source}`
  })

  await check('главная открывается и показывает чарт из Apple', async () => {
    await page.waitForSelector('.card-button, .track-card, .mix-hero', { timeout: 30000 })
    return page.locator('.titlebar-title').innerText()
  })

  await check('импортированный трек: Deezer недоступен, звук приходит превью Apple', async () => {
    const first = await resolve(track({ source: 'external', title: 'Get Lucky' }))
    if (first.via !== 'apple' || first.quality !== 'preview') throw new Error(JSON.stringify(first))
    if (first.ms > FIRST_LIMIT_MS) throw new Error(`первый трек ждал ${first.ms} мс`)
    return `${first.ms} мс`
  })

  await check('плеер объясняет, что случилось, один раз', async () => {
    const text = (await page.locator('.toast').allInnerTexts()).join(' | ')
    if (!text.includes('не отвечает из вашей сети')) throw new Error(`сообщения: ${text || 'нет'}`)
    await page.screenshot({ path: path.join(SHOTS, 'russia-01-message.png') })
    return text.slice(0, 90)
  })

  await check('следующий трек не ждёт недоступные источники', async () => {
    const next = await resolve(track({ source: 'external', title: 'Instant Crush', artist: 'Daft Punk', durationMs: 337000 }))
    if (next.ms > NEXT_LIMIT_MS) throw new Error(`ждал ${next.ms} мс`)
    return `${next.ms} мс, ${next.via}`
  })

  await check('трек с SoundCloud играет отрывком', async () => {
    const stream = await resolve(track({ source: 'soundcloud', sourceId: '1', title: 'Get Lucky' }))
    if (stream.via !== 'apple' || stream.quality !== 'preview') throw new Error(JSON.stringify(stream))
    return `${stream.ms} мс`
  })

  await check('трек из плейлиста Deezer играет отрывком', async () => {
    const stream = await resolve(track({ source: 'deezer', sourceId: '1', title: 'Get Lucky' }))
    if (stream.via !== 'apple' || stream.quality !== 'preview') throw new Error(JSON.stringify(stream))
    return `${stream.ms} мс`
  })

  await check('поиск работает, а недоступный источник назван', async () => {
    const started = Date.now()
    const sections = await page.evaluate(() => window.nocta.search('daft punk get lucky'))
    const apple = sections.find((s) => s.source === 'apple')
    const blocked = sections.find((s) => s.source === 'soundcloud')
    if (!apple?.tracks.length) throw new Error('Apple ничего не нашёл')
    if (!blocked?.error?.includes('нет соединения')) throw new Error(`SoundCloud: ${JSON.stringify(blocked)}`)
    if (Date.now() - started > NEXT_LIMIT_MS) throw new Error(`поиск ждал ${Date.now() - started} мс`)
    return `Apple ${apple.tracks.length}`
  })

  await check('в настройках нет раздела «Сеть»', async () => {
    await page.locator('nav.rail').getByRole('button', { name: 'Ещё', exact: true }).click()
    await page.locator('.more-pop').getByRole('button', { name: 'Настройки', exact: true }).click()
    await page.waitForSelector('.settings-nav')
    const tabs = await page.locator('.settings-nav button').allInnerTexts()
    if (tabs.some((t) => t.includes('Сеть'))) throw new Error(tabs.join(', '))
    await page.screenshot({ path: path.join(SHOTS, 'russia-02-settings.png') })
    return tabs.join(', ')
  })

  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
  try {
    app.process().kill()
  } catch {
    // Процесс уже завершился.
  }
  hole.close()
  await new Promise((r) => setTimeout(r, 1000))
  try {
    rmSync(DATA, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
  } catch {
    // Папка временная, система уберёт её сама.
  }

  const passed = results.filter(Boolean).length
  console.log(`\nИтог: ${passed}/${results.length}`)
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
