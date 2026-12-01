import { Check, CheckCheck, Clock, MessageCircle, Play, RotateCw, Send, UserRound } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CHAT_TEXT_MAX } from '../../../shared/friends'
import type { ChatMessage } from '../../../shared/types'
import { Cover, EmptyState, IconButton } from '../components/ui'
import { playable } from '../lib/tracks'
import { cardName, useFriends } from '../store/friends'
import { usePlayer } from '../store/player'
import { toast, useUi } from '../store/ui'
import { CardAvatar, friendStatus } from './Friends'

const time = (at: number) => new Date(at).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
const day = (at: number) => new Date(at).toLocaleDateString('ru', { day: 'numeric', month: 'long' })

function Status({ message, onRetry }: { message: ChatMessage; onRetry(): void }) {
  if (!message.mine) return null
  if (message.status === 'failed') {
    return (
      <button type="button" className="chat-retry" onClick={onRetry}>
        <RotateCw size={12} />
        Не отправлено, повторить
      </button>
    )
  }
  const icon = message.status === 'delivered' ? <CheckCheck size={14} /> : message.status === 'sent' ? <Check size={14} /> : <Clock size={12} />
  const label = message.status === 'delivered' ? 'Доставлено' : message.status === 'sent' ? 'Отправлено' : 'Отправляется'
  return (
    <span className="chat-status" aria-label={label} title={label}>
      {icon}
    </span>
  )
}

function TrackBubble({ message }: { message: ChatMessage }) {
  const playTracks = usePlayer((s) => s.playTracks)
  const track = message.track!
  return (
    <button type="button" className="chat-track" aria-label={`Включить: ${track.title}`} onClick={() => playTracks(playable([track]))}>
      <Cover src={track.cover} />
      <span>
        <strong>{track.title}</strong>
        <small>{track.artist}</small>
      </span>
      <Play size={16} fill="currentColor" strokeWidth={0} />
    </button>
  )
}

export function ChatPage({ pubkey }: { pubkey: string }) {
  const friend = useFriends((s) => s.friends.find((f) => f.pubkey === pubkey))
  const stamp = useFriends((s) => s.chats[pubkey]?.stamp ?? 0)
  const navigate = useUi((s) => s.navigate)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [text, setText] = useState('')
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    void window.nocta.friendsChat(pubkey).then((m) => alive && setMessages(m))
    // Открытая переписка прочитана: и то, что было, и то, что приходит, пока она на экране.
    void window.nocta.friendsReadChat(pubkey)
    return () => {
      alive = false
    }
  }, [pubkey, stamp])

  useLayoutEffect(() => {
    const box = list.current?.closest('.content') ?? list.current
    box?.scrollTo({ top: box.scrollHeight })
  }, [messages.length])

  if (!friend) {
    return (
      <div className="page">
        <EmptyState icon={<MessageCircle size={28} />} title="Этого человека нет в друзьях" text="Переписка сохранилась бы, но писать можно только друзьям." />
      </div>
    )
  }

  const send = () => {
    const value = text.trim()
    if (!value) return
    setText('')
    window.nocta.friendsSendChat(pubkey, value, undefined).catch((e: Error) => {
      toast(e.message, 'error')
      setText(value)
    })
  }

  let lastDay = ''
  return (
    <div className="page chat-page">
      <header className="chat-head">
        <CardAvatar card={friend.card} pubkey={pubkey} online={friend.online} />
        <span className="person-text">
          <strong>{cardName(friend.card, pubkey)}</strong>
          <small>{friendStatus(friend)}</small>
        </span>
        <IconButton label="Профиль друга" onClick={() => navigate({ name: 'friend', pubkey })}>
          <UserRound size={18} />
        </IconButton>
      </header>

      <div ref={list} className="chat-list" aria-live="polite">
        {!messages.length && <p className="muted chat-empty">Напишите первым или перешлите трек из меню «Отправить другу».</p>}
        {messages.map((m) => {
          const d = day(m.at)
          const showDay = d !== lastDay
          lastDay = d
          return (
            <div key={m.id} className="chat-row">
              {showDay && <div className="chat-day">{d}</div>}
              <div className={`chat-msg ${m.mine ? 'is-mine' : ''}`} data-status={m.status}>
                {m.track && <TrackBubble message={m} />}
                {m.text && <p>{m.text}</p>}
                <span className="chat-meta">
                  {time(m.at)}
                  <Status message={m} onRetry={() => void window.nocta.friendsRetryChat(pubkey, m.id)} />
                </span>
              </div>
            </div>
          )
        })}
      </div>

      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <input value={text} maxLength={CHAT_TEXT_MAX} placeholder="Сообщение" aria-label="Текст сообщения" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn-primary" aria-label="Отправить" disabled={!text.trim()}>
          <Send size={16} />
        </button>
      </form>
    </div>
  )
}
