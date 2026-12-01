// Память в фоне: главная с обложками, затем окно сворачивается. Сумма рабочих наборов всех процессов Nocta.
// Берётся копия library.json и settings.json из папки данных (по умолчанию %APPDATA%\Nocta), сами файлы только читаются.
// Запуск: npm run build && node tests/e2e/memory.mjs [папка-данных]
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SOURCE = path.resolve(process.argv[2] ?? path.join(process.env.APPDATA ?? '', 'Nocta'))
const WORK = mkdtempSync(path.join(tmpdir(), 'nocta-memory-'))

async function metrics(app) {
  const list = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => ({ type: m.type, ws: m.memory.workingSetSize, priv: m.memory.privateBytes ?? 0 })))
  const byType = {}
  for (const m of list) byType[m.type] = (byType[m.type] ?? 0) + m.ws
  const total = list.reduce((s, m) => s + m.ws, 0)
  return { total: Math.round(total / 1024), byType: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, Math.round(v / 1024)])) }
}

async function main() {
  for (const f of ['library.json', 'settings.json']) if (existsSync(path.join(SOURCE, f))) copyFileSync(path.join(SOURCE, f), path.join(WORK, f))
  // NOCTA_EXE: собранная программа (например, прошлая версия для сравнения), иначе код из out.
  const exe = process.env.NOCTA_EXE
  const app = await electron.launch(
    exe ? { executablePath: exe, args: [`--user-data-dir=${WORK}`], timeout: 30000 } : { args: [ROOT, `--user-data-dir=${WORK}`], cwd: ROOT, timeout: 30000 }
  )
  const page = await app.firstWindow()
  await page.waitForSelector('.rail', { timeout: 20000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true))
  // Главная с лентой и обложками, затем медиатека и поиск: как обычно пользуются окном.
  await page.waitForTimeout(15000)
  for (const label of ['Медиатека', 'Поиск', 'Главная']) {
    await page.getByRole('button', { name: label, exact: true }).first().click()
    await page.waitForTimeout(4000)
  }
  const shown = await metrics(app)
  console.log(`Окно открыто: ${shown.total} МБ`, shown.byType)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
  await page.waitForTimeout(20000)
  const hidden = await metrics(app)
  console.log(`Свёрнуто 20 с: ${hidden.total} МБ`, hidden.byType)
  await page.waitForTimeout(40000)
  const later = await metrics(app)
  console.log(`Свёрнуто 60 с: ${later.total} МБ`, later.byType)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore())
  await page.waitForSelector('.content .page', { timeout: 10000 })
  console.log('Окно вернулось, страница на месте')
  await app.close()
  rmSync(WORK, { recursive: true, force: true, maxRetries: 5 })
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
