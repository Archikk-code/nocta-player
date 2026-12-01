// Замер рекомендаций на настоящей медиатеке: часть любимого прячется, и смотрим, что из спрятанного находит микс.
// Берётся копия library.json и settings.json из папки данных (по умолчанию %APPDATA%\Nocta), сам файл только читается.
// Запуск: npm run build && node tests/e2e/recommend-eval.mjs [папка-данных]
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'
import {
  artistKey,
  blendMix,
  buildSeeds,
  buildTrackSeeds,
  chartCandidates,
  mixKey,
  prioritizeRussian,
  rankCandidates,
  russianArtists,
  spreadArtists
} from '../../src/shared/recommend.ts'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SOURCE = path.resolve(process.argv[2] ?? path.join(process.env.APPDATA ?? '', 'Nocta'))
const WORK = mkdtempSync(path.join(tmpdir(), 'nocta-eval-'))
const MIX = 30
const ROUNDS = 3

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Что человек точно любит: лайки, плейлисты и треки, дослушанные хотя бы раз. */
function positives(lib) {
  const map = new Map()
  for (const t of [...lib.liked, ...lib.playlists.flatMap((p) => p.tracks)]) map.set(mixKey(t), t)
  for (const p of lib.plays ?? []) if (p.fraction >= 0.8 && !map.has(mixKey(p))) map.set(mixKey(p), { title: p.title, artist: p.artist })
  return map
}

function hide(lib, hidden) {
  const keep = (t) => !hidden.has(mixKey(t))
  return {
    ...lib,
    liked: lib.liked.filter(keep),
    playlists: lib.playlists.map((p) => ({ ...p, tracks: p.tracks.filter(keep) })),
    plays: (lib.plays ?? []).filter(keep),
    history: lib.history.filter(keep)
  }
}

function score(mix, hidden, tasteArtists, chartKeys) {
  const hiddenArtists = new Set([...hidden.values()].map((t) => artistKey(t.artist)))
  const covered = new Set(mix.map((t) => artistKey(t.artist)).filter((a) => hiddenArtists.has(a)))
  return {
    tracks: mix.filter((t) => hidden.has(mixKey(t))).length,
    hiddenArtists: covered.size / Math.max(1, hiddenArtists.size),
    taste: mix.filter((t) => tasteArtists.has(artistKey(t.artist))).length / Math.max(1, mix.length),
    chart: mix.filter((t) => chartKeys.has(mixKey(t))).length / Math.max(1, mix.length),
    artists: new Set(mix.map((t) => artistKey(t.artist))).size
  }
}

async function main() {
  for (const f of ['library.json', 'settings.json']) copyFileSync(path.join(SOURCE, f), path.join(WORK, f))
  const lib = JSON.parse(readFileSync(path.join(WORK, 'library.json'), 'utf8'))
  lib.plays ??= []
  const app = await electron.launch({ args: [ROOT, `--user-data-dir=${WORK}`], cwd: ROOT, timeout: 30000 })
  const page = await app.firstWindow()
  await page.waitForSelector('.rail', { timeout: 20000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true))
  const feed = await page.evaluate(() => window.nocta.home())
  const chartKeys = new Set(feed.chart.map(mixKey))
  const all = positives(lib)
  const tasteArtists = new Set([...all.values()].map((t) => artistKey(t.artist)))
  console.log(`Любимого: ${all.size} треков, ${tasteArtists.size} исполнителей. Чарт: ${feed.chart.length} (${feed.chartSource ?? 'нет'})`)

  const totals = { old: [], new: [] }
  for (let round = 0; round < ROUNDS; round++) {
    const random = rng(1000 + round)
    const hidden = new Map([...all.entries()].filter(() => random() < 0.3))
    const input = hide(lib, hidden)
    const now = Date.now()
    const base = { plays: input.plays, liked: input.liked, playlistTracks: input.playlists.flatMap((p) => p.tracks), now }
    const ctx = (seeds) => ({ seeds, plays: input.plays, liked: input.liked, now, salt: round, size: MIX * 2 })
    const known = russianArtists([...feed.chart, ...input.liked, ...input.history, ...base.playlistTracks])

    // Было: исполнители, похожие от случайных их треков, половина микса из чарта.
    const oldSeeds = buildSeeds(base, round)
    const oldCands = await page.evaluate((s) => window.nocta.mixCandidates(s), oldSeeds.map(({ key, ...rest }) => rest))
    const oldMix = spreadArtists(prioritizeRussian(blendMix(rankCandidates(oldCands, ctx(oldSeeds)), rankCandidates(chartCandidates(feed.chart), ctx(oldSeeds)), MIX * 2), known, MIX))

    // Стало: опорные треки, чарт немного и сначала близкий ко вкусу.
    const newSeeds = buildTrackSeeds({ ...base, history: input.history }, round)
    const newCands = await page.evaluate((s) => window.nocta.mixCandidates(s), newSeeds)
    const personal = rankCandidates(newCands, ctx(newSeeds))
    const near = new Set([...newCands.map((c) => artistKey(c.track.artist)), ...newSeeds.map((s) => artistKey(s.artist))])
    const chart = rankCandidates(chartCandidates(feed.chart), ctx(newSeeds))
    const popular = [...chart.filter((t) => near.has(artistKey(t.artist))), ...chart.filter((t) => !near.has(artistKey(t.artist)))]
    const share = personal.length >= MIX ? 0.15 : personal.length ? 0.4 : 1
    const newMix = spreadArtists(prioritizeRussian(blendMix(personal, popular, MIX * 2, share), known, MIX))

    const o = score(oldMix, hidden, tasteArtists, chartKeys)
    const n = score(newMix, hidden, tasteArtists, chartKeys)
    totals.old.push(o)
    totals.new.push(n)
    console.log(`\nРаунд ${round + 1}: спрятано ${hidden.size}, опорных было ${oldSeeds.length} исполнителей, стало ${newSeeds.length} треков`)
    console.log(`  было:  ${JSON.stringify(o)}`)
    console.log(`  стало: ${JSON.stringify(n)}`)
    if (round === 0) {
      console.log('  микс было:  ' + oldMix.slice(0, 12).map((t) => `${t.artist} — ${t.title}`).join(' | '))
      console.log('  микс стало: ' + newMix.slice(0, 12).map((t) => `${t.artist} — ${t.title}`).join(' | '))
    }
  }
  const avg = (list, key) => (list.reduce((s, x) => s + x[key], 0) / list.length).toFixed(2)
  console.log('\nСреднее за раунды (было → стало):')
  for (const key of ['tracks', 'hiddenArtists', 'taste', 'chart', 'artists']) console.log(`  ${key}: ${avg(totals.old, key)} → ${avg(totals.new, key)}`)
  await app.close()
  rmSync(WORK, { recursive: true, force: true, maxRetries: 5 })
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
