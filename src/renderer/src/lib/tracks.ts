import { publicTrack } from '../../../../server/protocol'
import type { Track } from '../../../shared/types'

/** Трек от другого человека: только проверенные поля, без пути к файлу. */
export function playable(tracks: unknown[]): Track[] {
  return tracks.flatMap((t) => (publicTrack(t) as Track | null) ?? [])
}
