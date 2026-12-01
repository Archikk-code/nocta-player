import { Fragment } from 'react'
import { splitArtists } from '../../../shared/recommend'
import { useUi } from '../store/ui'

/** Имена исполнителей ведут в их профили. Внутри кликабельной строки клик не должен запускать трек. */
export function ArtistLinks({ artist, fallback = 'Неизвестный исполнитель' }: { artist: string; fallback?: string }) {
  const navigate = useUi((s) => s.navigate)
  const names = splitArtists(artist)
  if (!names.length) return <>{fallback}</>
  return (
    <>
      {names.map((name, i) => (
        <Fragment key={name}>
          {i > 0 && ', '}
          {/* Не кнопка: кнопка в обрезаемой строке пропадала бы целиком, а длинное имя должно сокращаться многоточием. */}
          <span
            role="link"
            tabIndex={0}
            className="artist-link"
            title={`Открыть профиль: ${name}`}
            onClick={(e) => {
              e.stopPropagation()
              navigate({ name: 'artist', artist: name })
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.stopPropagation()
              navigate({ name: 'artist', artist: name })
            }}
          >
            {name}
          </span>
        </Fragment>
      ))}
    </>
  )
}
