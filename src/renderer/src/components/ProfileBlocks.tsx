import { Heart, ListMusic, Lock, Pin } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { PROFILE_BLOCKS, type ProfileBlock, type ProfileLayout, type SharedPlaylistInfo } from '../../../shared/friends'
import type { Track } from '../../../shared/types'
import { tracksLabel } from '../lib/format'
import { playable } from '../lib/tracks'
import { CardGrid, TrackList } from './Tracks'
import { Mosaic, Section } from './ui'

export const BLOCK_TITLES: Record<ProfileBlock, string> = {
  pinned: 'Треки в профиле',
  likes: 'Любимые треки',
  playlists: 'Плейлисты'
}

const ICONS: Record<ProfileBlock, ReactNode> = {
  pinned: <Pin size={17} />,
  likes: <Heart size={17} />,
  playlists: <ListMusic size={17} />
}

/** Сколько лайков видно сразу: длинный список раскрывается кнопкой. */
const LIKES_SHOWN = 10

export interface BlocksData {
  layout?: ProfileLayout
  pinned?: unknown[]
  /** null: человек скрыл; undefined: ещё не пришло. */
  likes?: unknown[] | null
  playlists?: SharedPlaylistInfo[] | null
}

function Hidden() {
  return (
    <p className="muted profile-block-hidden">
      <Lock size={14} />
      Скрыто настройками приватности
    </p>
  )
}

function Likes({ tracks }: { tracks: Track[] }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <TrackList tracks={all ? tracks : tracks.slice(0, LIKES_SHOWN)} />
      {!all && tracks.length > LIKES_SHOWN && (
        <button type="button" className="btn btn-light profile-more" onClick={() => setAll(true)}>
          Показать все: {tracks.length}
        </button>
      )}
    </>
  )
}

/** Блоки профиля в порядке, который выбрал владелец. Пустые и скрытые блоки не показываются. */
export function ProfileBlocks({ data, onPlaylist, waiting }: { data: BlocksData; onPlaylist?(p: SharedPlaylistInfo): void; waiting?: ReactNode }) {
  const order = data.layout?.order ?? PROFILE_BLOCKS
  const hidden = new Set(data.layout?.hidden ?? [])
  const blocks = order.flatMap((block) => {
    if (hidden.has(block)) return []
    let body: ReactNode = null
    if (block === 'pinned') {
      const tracks = playable(data.pinned ?? [])
      if (tracks.length) body = <TrackList tracks={tracks} />
    } else if (block === 'likes') {
      if (data.likes === null) body = <Hidden />
      else if (data.likes === undefined) body = waiting
      else if (data.likes.length) body = <Likes tracks={playable(data.likes)} />
    } else if (data.playlists === null) body = <Hidden />
    else if (data.playlists === undefined) body = waiting
    else if (data.playlists.length) {
      body = (
        <CardGrid>
          {data.playlists.map((p) => (
            <button key={p.id} type="button" className="playlist-card" onClick={() => onPlaylist?.(p)}>
              <Mosaic covers={p.covers} className="card-cover" />
              <strong title={p.name}>{p.name}</strong>
              <span>{tracksLabel(p.count)}</span>
            </button>
          ))}
        </CardGrid>
      )
    }
    if (!body) return []
    return [
      <Section key={block} title={BLOCK_TITLES[block]} icon={ICONS[block]}>
        {body}
      </Section>
    ]
  })
  return <>{blocks}</>
}
