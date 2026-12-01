import { Check, Disc3, ListPlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ParsedPlaylist } from '../../../shared/types'
import { CardSkeleton, EmptyState, Mosaic } from '../components/ui'
import { TrackList } from '../components/Tracks'
import { useKeepFilter } from '../lib/dislikes'
import { useLibrary } from '../store/library'
import { toast, useUi } from '../store/ui'
import { CollectionHead } from './Library'

const loaded = new Map<string, ParsedPlaylist>()

export function CollectionPage({ url, title }: { url: string; title?: string }) {
  const [collection, setCollection] = useState(loaded.get(url) ?? null)
  const [error, setError] = useState('')
  const back = useUi((s) => s.back)
  const saved = useLibrary((s) => s.playlists.some((p) => p.origin === url))
  const addImported = useLibrary((s) => s.addImported)
  const keep = useKeepFilter()

  useEffect(() => {
    if (loaded.has(url)) return
    let alive = true
    window.nocta
      .importUrl(url)
      .then(({ playlists: [first] }) => {
        if (!alive) return
        if (!first?.tracks.length) throw new Error('Здесь нет треков, которые можно воспроизвести.')
        loaded.set(url, first)
        setCollection(first)
        if (first.warning) toast(first.warning)
      })
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [url])

  if (error) {
    return (
      <div className="page">
        <EmptyState
          icon={<Disc3 size={26} />}
          title={title ?? 'Не удалось открыть'}
          text={error}
          action={
            <button type="button" className="btn" onClick={back}>
              Назад
            </button>
          }
        />
      </div>
    )
  }
  if (!collection) {
    return (
      <div className="page">
        <CardSkeleton />
      </div>
    )
  }

  const { cover, name } = collection
  // Чужая подборка без «Не нравится». В медиатеку сохраняется целиком: свой плейлист показывает всё.
  const tracks = collection.tracks.filter(keep)
  return (
    <div className="page">
      <CollectionHead
        cover={<Mosaic main={cover} covers={tracks.map((t) => t.cover)} className="collection-cover" />}
        title={name || title || 'Коллекция'}
        tracks={tracks}
      >
        <button
          type="button"
          className="btn"
          disabled={saved}
          onClick={() => {
            addImported([{ ...collection, origin: url }])
            toast('Сохранено в медиатеку')
          }}
        >
          {saved ? <Check size={15} /> : <ListPlus size={15} />}
          {saved ? 'В медиатеке' : 'В медиатеку'}
        </button>
      </CollectionHead>
      <TrackList tracks={tracks} />
    </div>
  )
}
