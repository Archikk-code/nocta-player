import { CircleAlert, MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SOURCE_META, type SourceComment } from '../../../shared/types'
import { formatTime } from '../lib/format'
import { usePlayer } from '../store/player'
import { Cover } from './ui'

function commentTime(at: number): string {
  return new Date(at).toLocaleString('ru', { day: 'numeric', month: 'short', year: 'numeric' })
}

function CommentRow({ comment, onSeek }: { comment: SourceComment; onSeek(sec: number): void }) {
  const { atSec } = comment
  return (
    <article className="comment">
      <span className="comment-author">
        <Cover src={comment.avatar} round />
      </span>
      <div className="comment-body">
        <header>
          <span>{comment.author}</span>
          {atSec !== undefined && (
            <button type="button" className="comment-at" title="Перейти к этому моменту" onClick={() => onSeek(atSec)}>
              {formatTime(atSec)}
            </button>
          )}
          {comment.createdAt > 0 && <time>{commentTime(comment.createdAt)}</time>}
        </header>
        <p>{comment.text}</p>
      </div>
    </article>
  )
}

/**
 * Комментарии звучащей версии на SoundCloud: если трек из Spotify играет с SoundCloud, комментарии оттуда.
 * Только чтение: оставить комментарий на SoundCloud можно лишь из личного аккаунта.
 */
export function CommentsPanel() {
  const via = usePlayer((s) => s.stream?.via)
  const versionId = usePlayer((s) => s.stream?.versionId)
  const seek = usePlayer((s) => s.seek)
  const [comments, setComments] = useState<SourceComment[] | null>(null)
  const [error, setError] = useState('')
  const onSoundcloud = via === 'soundcloud' && Boolean(versionId)

  useEffect(() => {
    setComments(null)
    setError('')
    if (!onSoundcloud || !versionId) return
    let alive = true
    window.nocta
      .trackComments('soundcloud', versionId)
      .then((list) => alive && setComments(list))
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [onSoundcloud, versionId])

  let body
  if (!via) body = <p className="muted">Ищем звук…</p>
  else if (!onSoundcloud) {
    body = (
      <div className="panel-empty">
        <MessageCircle size={24} />
        <span>
          <strong>Комментарии есть только у треков SoundCloud</strong>
          <small>Сейчас звук идёт с {SOURCE_META[via].name}. Версию можно сменить в выборе источника</small>
        </span>
      </div>
    )
  } else if (error) {
    body = (
      <p className="form-error" role="alert">
        <CircleAlert size={15} />
        {error}
      </p>
    )
  } else if (!comments) body = <p className="muted">Загружаем комментарии…</p>
  else if (!comments.length) body = <p className="muted">Под этим треком на SoundCloud пока никто не писал.</p>
  else {
    body = (
      <div className="comment-list">
        {comments.map((c) => (
          <CommentRow key={c.id} comment={c} onSeek={seek} />
        ))}
      </div>
    )
  }

  return (
    <section className="panel" aria-label="Комментарии">
      <header className="panel-head">
        <h2>
          <MessageCircle size={17} />
          Комментарии
        </h2>
        {onSoundcloud && <small className="muted">SoundCloud · только чтение</small>}
      </header>
      {body}
    </section>
  )
}
