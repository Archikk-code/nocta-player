import { useMemo } from 'react'
import { dislikeFilter } from '../../../shared/recommend'
import type { Track } from '../../../shared/types'
import { useLibrary } from '../store/library'

/**
 * «Не нравится» скрывает трек везде, кроме поиска и своих плейлистов: в миксе, на главной, в похожих,
 * у исполнителя и в чужих подборках. Это проверка «оставить ли трек», пересчитывается при смене списка.
 */
export function useKeepFilter(): (track: Track) => boolean {
  const disliked = useLibrary((s) => s.disliked)
  return useMemo(() => dislikeFilter(disliked), [disliked])
}

/** Список без треков «Не нравится», для мест вне React (сборка микса, похожие). */
export function withoutDisliked(tracks: Track[]): Track[] {
  const { disliked } = useLibrary.getState()
  return disliked.length ? tracks.filter(dislikeFilter(disliked)) : tracks
}
