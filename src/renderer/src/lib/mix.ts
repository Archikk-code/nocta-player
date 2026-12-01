import {
  artistKey,
  blendMix,
  buildTrackSeeds,
  chartCandidates,
  mixKey,
  prioritizeRussian,
  rankCandidates,
  russianArtists,
  spreadArtists
} from '../../../shared/recommend'
import type { MixCache, Track } from '../../../shared/types'
import { withoutDisliked } from './dislikes'
import { useLibrary } from '../store/library'
import { useSettings } from '../store/settings'

const MIX_SIZE = 30
/** Материала берём с запасом: после приоритета русского лишнее отбрасывается. */
const POOL_SIZE = MIX_SIZE * 2
const MIX_VERSION = 4
/** Доля чарта, когда вкус уже известен: немного популярного, остальное от того, что человек слушает. */
const CHART_SHARE = 0.15
/** Две подборки: треки возвращаются не сразу, но и каталог не заканчивается. */
const SEEN_LIMIT = MIX_SIZE * 2
const MIX_TTL_MS = 6 * 3_600_000
/** После стольких новых прослушиваний вкус уже заметно уточнился. */
const REFRESH_AFTER_PLAYS = 8
const DAY_MS = 86_400_000

let building: Promise<MixCache> | null = null

export function mixIsStale(mix: MixCache | undefined, plays: number): boolean {
  if (!mix?.tracks.length || mix.version !== MIX_VERSION) return true
  if (Date.now() - mix.generatedAt > MIX_TTL_MS) return true
  return plays - mix.basedOnPlays >= REFRESH_AFTER_PLAYS
}

function shuffled(tracks: Track[]): Track[] {
  const out = [...tracks]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

async function build(fresh: boolean): Promise<MixCache> {
  const { plays, liked, history, playlists, mix: previous, setMix } = useLibrary.getState()
  const { russianFirst, sources } = useSettings.getState().settings
  const now = Date.now()
  // В течение дня подборка стабильна, кнопка «Обновить» даёт новый вариант.
  const salt = fresh ? now : Math.floor(now / DAY_MS)
  const seeds = buildTrackSeeds({ plays, liked, playlistTracks: playlists.flatMap((p) => p.tracks), history, now }, salt)
  const context = { seeds, plays, liked, now, salt, size: POOL_SIZE, avoid: new Set(previous?.seen) }

  const [feed, candidates] = await Promise.all([
    window.nocta.home(),
    seeds.length ? window.nocta.mixCandidates(seeds) : Promise.resolve([])
  ])
  // «Не нравится» отсеивается до смешивания: так микс остаётся полного размера.
  const personal = withoutDisliked(rankCandidates(candidates, context))
  // Из чарта сначала то, что ближе ко вкусу: исполнители, которых советуют похожие или которых человек слушает.
  const near = new Set([...candidates.map((c) => artistKey(c.track.artist)), ...seeds.map((s) => artistKey(s.artist))])
  const chart = withoutDisliked(rankCandidates(chartCandidates(feed.chart), context))
  const popular = [...chart.filter((t) => near.has(artistKey(t.artist))), ...chart.filter((t) => !near.has(artistKey(t.artist)))]
  // Мало своего материала (вкус почти неизвестен): чарта больше, чтобы микс не был пустым.
  const share = personal.length >= MIX_SIZE ? CHART_SHARE : personal.length ? 0.4 : 1
  const blended = blendMix(personal, popular, POOL_SIZE, share)
  const known = russianArtists([
    ...feed.chart,
    ...liked,
    ...history,
    ...playlists.flatMap((p) => p.tracks),
    ...candidates.map((c) => c.track)
  ])
  let tracks = russianFirst ? spreadArtists(prioritizeRussian(blended, known, MIX_SIZE)) : blended.slice(0, MIX_SIZE)
  // Русской подборки нет, а вкус пока неизвестен: остаются общие тренды с полными треками.
  if (!tracks.length) tracks = shuffled(withoutDisliked([...feed.soundcloud, ...feed.trending])).slice(0, MIX_SIZE)

  // Источник чарта включён, но не ответил: подборка считается устаревшей и при следующем открытии главной соберётся заново.
  const retry = !feed.chart.length && (sources.apple || sources.soundcloud)
  const seen = [...tracks.map(mixKey), ...(previous?.seen ?? [])].slice(0, SEEN_LIMIT)
  const mix: MixCache = {
    tracks,
    generatedAt: now,
    basedOnPlays: plays.length,
    cold: !personal.length,
    seen,
    version: retry ? undefined : MIX_VERSION
  }
  setMix(mix)
  return mix
}

export function buildMix(fresh = false): Promise<MixCache> {
  building ??= build(fresh).finally(() => {
    building = null
  })
  return building
}
