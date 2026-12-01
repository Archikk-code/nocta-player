import { Check, CircleAlert, Copy, Disc3, Headphones, ListPlus, MessageCircle, Play, Search, UserMinus, UserPlus, Users, X } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import type { FriendCard } from '../../../shared/friends'
import type { FriendShelf, FriendView, PeopleResult, Track } from '../../../shared/types'
import { ProfileBlocks } from '../components/ProfileBlocks'
import { openFriendMenu } from '../components/FriendMenu'
import { TrackList } from '../components/Tracks'
import { withoutDisliked } from '../lib/dislikes'
import { useLibrary } from '../store/library'
import { CollectionHead } from './Library'
import type { Route } from '../store/ui'
import { RoomBar } from '../components/RoomBar'
import { LoginPanel } from '../components/Account'
import { CardSkeleton, Cover, EmptyState, IconButton, Mosaic, Section } from '../components/ui'
import { useRoom } from '../store/room'
import { ProfileHero } from './Profile'
import { lastSeenText } from '../lib/format'
import { cardName, shortKey, useFriends } from '../store/friends'
import { playable } from '../lib/tracks'
import { usePlayer } from '../store/player'
import { toast, useUi } from '../store/ui'

export function CardAvatar({ card, pubkey, size = 44, online }: { card: FriendCard; pubkey?: string; size?: number; online?: boolean }) {
  const style: CSSProperties = { width: size, height: size, fontSize: size * 0.42, background: card.accent || undefined }
  return (
    <span className="avatar" style={style}>
      {card.avatar ? <img src={card.avatar} alt="" draggable={false} /> : cardName(card, pubkey).slice(0, 1).toUpperCase()}
      {online && <i className="avatar-online" aria-label="В сети" />}
    </span>
  )
}

export function friendStatus(f: FriendView): string {
  const track = f.listening?.track
  if (track) return `${f.listening!.playing ? 'Слушает' : 'На паузе'}: ${track.artist ? `${track.artist} — ` : ''}${track.title}`
  if (f.online) return 'В сети'
  return f.lastSeen ? lastSeenText(f.lastSeen, Date.now()) : 'Не в сети'
}

function FriendRow({
  pubkey,
  card,
  status,
  online,
  via,
  heard,
  children
}: {
  pubkey: string
  card: FriendCard
  status: string
  online?: boolean
  via?: string
  heard?: string
  children?: ReactNode
}) {
  const navigate = useUi((s) => s.navigate)
  const open = () => navigate({ name: 'friend', pubkey })
  return (
    <div className="person-row" data-via={via} data-heard={heard} data-online={online ? 'true' : undefined} onContextMenu={(e) => openFriendMenu(e, pubkey)}>
      <button type="button" className="person-main" onClick={open}>
        <CardAvatar card={card} pubkey={pubkey} online={online} />
        <span className="person-text">
          <strong>{cardName(card, pubkey)}</strong>
          <small>{status}</small>
        </span>
      </button>
      {children}
    </div>
  )
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="friends-notice" role="status">
      <CircleAlert size={16} />
      <span>{children}</span>
    </p>
  )
}

function MyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast('Не удалось скопировать. Выделите код и скопируйте вручную.', 'error')
    }
  }
  return (
    <div className="friend-code">
      <code title={code}>{code}</code>
      <button type="button" className="btn" onClick={copy}>
        {copied ? <Check size={15} /> : <Copy size={15} />}
        {copied ? 'Скопировано' : 'Скопировать'}
      </button>
    </div>
  )
}

function AddFriend() {
  const add = useFriends((s) => s.add)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="input-row"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        if (await add(code)) {
          setCode('')
          toast('Заявка отправлена. Друг увидит её, когда откроет Nocta')
        }
        setBusy(false)
      }}
    >
      <input
        value={code}
        placeholder="Вставьте код друга: nocta-friend:…"
        aria-label="Код друга"
        onChange={(e) => setCode(e.target.value)}
      />
      <button type="submit" className="btn btn-primary" disabled={busy || !code.trim()}>
        <UserPlus size={15} />
        {busy ? 'Отправляем…' : 'Добавить'}
      </button>
    </form>
  )
}

const SEARCH_DEBOUNCE_MS = 400
const SEARCH_MIN = 2
/** Пусто: человек мог включить Nocta только что, его запись ещё в пути. Поиск повторяется, пока запрос в поле. */
const SEARCH_RETRY_MS = 8000
const RELATION_TEXT: Record<NonNullable<PeopleResult['relation']>, string> = {
  friend: 'В друзьях',
  outgoing: 'Заявка отправлена',
  incoming: 'Ждёт вашего ответа'
}

/** Поиск по нику: записи каталога на ретрансляторах. Ник не уникален, поэтому рядом метка ключа. */
function PeopleSearch() {
  const addKey = useFriends((s) => s.addKey)
  const friendsCount = useFriends((s) => s.friends.length + s.outgoing.length)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PeopleResult[] | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const q = query.trim()
    setError('')
    if (q.length < SEARCH_MIN) return setResults(null)
    let alive = true
    const timer = window.setTimeout(() => {
      window.nocta
        .friendsSearch(q)
        .then((list) => alive && setResults(list))
        .catch((e: Error) => alive && setError(e.message))
    }, retry ? 0 : SEARCH_DEBOUNCE_MS)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
    // Список пересчитывается и после новой заявки: кнопка сменится на «Заявка отправлена».
  }, [query, friendsCount, retry])

  useEffect(() => {
    if (!results || results.length) return
    const timer = window.setTimeout(() => setRetry((n) => n + 1), SEARCH_RETRY_MS)
    return () => window.clearTimeout(timer)
  }, [results])

  return (
    <>
      <div className="search-bar">
        <Search size={19} aria-hidden="true" />
        <input value={query} placeholder="Найти по нику или имени" aria-label="Поиск людей" onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <IconButton label="Очистить" size="sm" onClick={() => setQuery('')}>
            <X size={16} />
          </IconButton>
        )}
      </div>
      {error && <p className="muted">{error}</p>}
      {results && !results.length && <p className="muted">Никого не нашлось. Человек мог скрыть себя из поиска.</p>}
      {results && results.length > 0 && (
        <div className="person-list">
          {results.map((r) => (
            <FriendRow
              key={r.pubkey}
              pubkey={r.pubkey}
              card={r.card}
              status={[r.card.nick && `@${r.card.nick}`, `ключ ${shortKey(r.pubkey)}`].filter(Boolean).join(' · ')}
            >
              {r.relation ? (
                <span className="muted">{RELATION_TEXT[r.relation]}</span>
              ) : (
                <button type="button" className="btn" onClick={() => void addKey(r.pubkey, r.card.name || r.card.nick || '')}>
                  <UserPlus size={15} />
                  <span className="btn-text">В друзья</span>
                </button>
              )}
            </FriendRow>
          ))}
        </div>
      )}
    </>
  )
}

const since = (at: number) => new Date(at).toLocaleDateString('ru', { day: 'numeric', month: 'long' })

/** Что слушает друг: обложка включает тот же трек у себя. */
function ListeningCard({ friend }: { friend: FriendView }) {
  const playTracks = usePlayer((s) => s.playTracks)
  const track = friend.listening!.track!
  return (
    <div className="listening-card">
      <button type="button" className="listening-art" aria-label={`Включить: ${track.title}`} onClick={() => playTracks(playable([track]))}>
        <Cover src={track.cover} />
        <span className="listening-play">
          <Play size={20} fill="currentColor" strokeWidth={0} />
        </span>
      </button>
      <div className="listening-text">
        <CardAvatar card={friend.card} pubkey={friend.pubkey} size={26} />
        <span>
          <strong>{track.title}</strong>
          <small>{[cardName(friend.card, friend.pubkey), track.artist].filter(Boolean).join(' · ')}</small>
        </span>
      </div>
    </div>
  )
}

export function FriendsPage() {
  const state = useFriends()
  const askConfirm = useUi((s) => s.askConfirm)
  // Все хуки до ранних выходов: иначе при включении режима их число меняется, и React падает.
  const room = useRoom()

  if (!state.ready) return <div className="page" />
  if (!state.enabled) {
    return (
      <div className="page">
        <LoginPanel />
      </div>
    )
  }

  const noRelays = state.relays.total > 0 && state.relays.online === 0
  const navigate = useUi.getState().navigate
  const listening = state.friends.filter((f) => f.listening?.track && f.listening.playing)
  const friends = [...state.friends].sort((a, b) => Number(b.online) - Number(a.online))
  return (
    <div className="page friends-page">
      {!state.persistent && (
        <Notice>Шифрование Windows недоступно: ключ пропадёт после закрытия Nocta, и друзья увидят вас как нового человека.</Notice>
      )}
      {noRelays && <Notice>Нет связи с ретрансляторами: заявки и сообщения уйдут, когда связь вернётся.</Notice>}

      <Section title="Слушать вместе" hint="Комната: вы включаете треки, у друзей играет то же с той же секунды">
        {room.role ? (
          <RoomBar />
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => navigate({ name: 'room' })}>
            <Headphones size={15} />
            Комнаты
          </button>
        )}
      </Section>

      {listening.length > 0 && (
        <Section title="Сейчас слушают">
          <div className="listening-grid">
            {listening.map((f) => (
              <ListeningCard key={f.pubkey} friend={f} />
            ))}
          </div>
        </Section>
      )}

      <Section title="Ссылка на профиль" hint="Отправьте другу: по щелчку откроется Nocta, а ещё её можно вставить в «Добавить по коду»">
        {state.link && <MyCode code={state.link} />}
      </Section>

      <Section title="Найти по нику">
        <PeopleSearch />
      </Section>

      <Section title="Добавить по коду">
        <AddFriend />
      </Section>

      {state.incoming.length > 0 && (
        <Section title={`Заявки: ${state.incoming.length}`}>
          <div className="person-list">
            {state.incoming.map((r) => (
              <FriendRow key={r.pubkey} pubkey={r.pubkey} card={r.card} status={r.card.nick ? `@${r.card.nick}` : 'Хочет добавить вас'}>
                <button type="button" className="btn btn-primary" onClick={() => void state.answer(r.pubkey, true)}>
                  <Check size={15} />
                  <span className="btn-text">Принять</span>
                </button>
                <IconButton label="Отклонить" onClick={() => void state.answer(r.pubkey, false)}>
                  <X size={16} />
                </IconButton>
              </FriendRow>
            ))}
          </div>
        </Section>
      )}

      {state.outgoing.length > 0 && (
        <Section title="Ждут ответа">
          <div className="person-list">
            {state.outgoing.map((r) => (
              <FriendRow key={r.pubkey} pubkey={r.pubkey} card={r.card} status={`Заявка отправлена ${since(r.at)}`} />
            ))}
          </div>
        </Section>
      )}

      <Section title={state.friends.length ? `Друзья: ${state.friends.length}` : 'Друзья'}>
        {state.friends.length ? (
          <div className="person-list">
            {friends.map((f) => (
              <FriendRow
                key={f.pubkey}
                pubkey={f.pubkey}
                card={f.card}
                status={state.chats[f.pubkey]?.unread ? `Новое: ${state.chats[f.pubkey].last?.text ?? ''}` : friendStatus(f)}
                online={f.online}
                via={state.connected.includes(f.pubkey) ? 'direct' : undefined}
                heard={f.via}
              >
                {f.room && !room.role && (
                  <button type="button" className="btn btn-primary" onClick={() => room.join(f.pubkey, f.room!)}>
                    <Headphones size={15} />
                    <span className="btn-text">Присоединиться</span>
                  </button>
                )}
                <button type="button" className="btn chat-open" onClick={() => navigate({ name: 'chat', pubkey: f.pubkey })}>
                  <MessageCircle size={15} />
                  <span className="btn-text">Написать</span>
                  {state.chats[f.pubkey]?.unread ? <span className="chat-unread">{state.chats[f.pubkey].unread}</span> : null}
                </button>
                <IconButton
                  label="Удалить из друзей"
                  className="person-remove"
                  onClick={() =>
                    askConfirm({
                      title: 'Удалить из друзей?',
                      text: `${cardName(f.card, f.pubkey)} пропадёт из списка, и вы перестанете видеть друг друга.`,
                      action: 'Удалить',
                      onConfirm: () => void state.remove(f.pubkey)
                    })
                  }
                >
                  <UserMinus size={16} />
                </IconButton>
              </FriendRow>
            ))}
          </div>
        ) : (
          <p className="muted">Пока никого. Отправьте свой код другу или вставьте его код выше.</p>
        )}
      </Section>
    </div>
  )
}

/** Страница друга: профиль, который он прислал сам, и что он делает сейчас. */
export function FriendPage({ pubkey }: { pubkey: string }) {
  const friend = useFriends((s) => s.friends.find((f) => f.pubkey === pubkey))
  const remove = useFriends((s) => s.remove)
  const askConfirm = useUi((s) => s.askConfirm)
  const navigate = useUi((s) => s.navigate)
  if (!friend) {
    return (
      <div className="page">
        <EmptyState icon={<Users size={28} />} title="Этого человека нет в друзьях" text="Возможно, дружба отменена." />
      </div>
    )
  }
  const { card, profile } = friend
  const user = {
    id: friend.pubkey,
    nick: card.nick ?? '',
    name: cardName(card, friend.pubkey),
    bio: profile?.bio ?? '',
    status: profile?.status,
    accent: card.accent ?? '',
    avatar: profile?.avatar ?? card.avatar ?? null,
    banner: profile?.banner ?? null
  }
  return (
    <div className="page profile-page">
      <ProfileHero
        user={user}
        status={friendStatus(friend)}
        actions={
          <>
            <button type="button" className="btn btn-primary" onClick={() => navigate({ name: 'chat', pubkey: friend.pubkey })}>
              <MessageCircle size={15} />
              Написать
            </button>
          <IconButton
            label="Удалить из друзей"
            onClick={() =>
              askConfirm({
                title: 'Удалить из друзей?',
                text: `${user.name} пропадёт из списка, и вы перестанете видеть друг друга.`,
                action: 'Удалить',
                onConfirm: () => {
                  void remove(friend.pubkey)
                  navigate({ name: 'friends' })
                }
              })
            }
          >
            <UserMinus size={18} />
          </IconButton>
          </>
        }
      />
      {friend.listening?.track && (
        <Section title={friend.listening.playing ? 'Слушает сейчас' : 'На паузе'}>
          <div className="listening-grid">
            <ListeningCard friend={friend} />
          </div>
        </Section>
      )}
      <FriendShelfBlocks friend={friend} />
    </div>
  )
}

/** «Любимое» и галерея друга: спрашиваем при открытии и когда он появляется в сети или открывается канал. */
function FriendShelfBlocks({ friend }: { friend: FriendView }) {
  const pubkey = friend.pubkey
  const direct = useFriends((s) => s.connected.includes(pubkey))
  const navigate = useUi((s) => s.navigate)
  const [shelf, setShelf] = useState<FriendShelf | null>(null)
  useEffect(() => {
    let alive = true
    const read = (ask: boolean) =>
      window.nocta
        .friendsShelf(pubkey, ask)
        .then((s) => alive && s && setShelf(s))
        .catch(() => {})
    read(true)
    const off = window.nocta.onFriendsShelf((from) => from === pubkey && read(false))
    return () => {
      alive = false
      off()
    }
  }, [pubkey, friend.online, direct])
  const waiting = <p className="muted">{friend.online ? 'Загружаем…' : 'Видно, когда друг в сети'}</p>
  return (
    <ProfileBlocks
      data={{
        layout: friend.profile?.layout,
        pinned: friend.profile?.pinned,
        likes: shelf ? shelf.likes : undefined,
        playlists: shelf ? shelf.playlists : undefined
      }}
      waiting={waiting}
      onPlaylist={(p) => navigate({ name: 'friend-playlist', pubkey, pid: p.id, title: p.name })}
    />
  )
}

export function FriendPlaylistPage({ route }: { route: Extract<Route, { name: 'friend-playlist' }> }) {
  const [tracks, setTracks] = useState<Track[] | null>(null)
  const [error, setError] = useState('')
  const createPlaylist = useLibrary((s) => s.createPlaylist)
  const back = useUi((s) => s.back)
  useEffect(() => {
    let alive = true
    window.nocta
      .friendsPlaylist(route.pubkey, route.pid)
      .then((p) => {
        if (!alive) return
        if (!p.tracks) setError('Друг скрыл этот плейлист.')
        else setTracks(withoutDisliked(playable(p.tracks)))
      })
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [route.pubkey, route.pid])

  if (error) {
    return (
      <div className="page">
        <EmptyState
          icon={<Disc3 size={26} />}
          title={route.title}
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
  if (!tracks) {
    return (
      <div className="page">
        <CardSkeleton />
      </div>
    )
  }
  return (
    <div className="page">
      <CollectionHead cover={<Mosaic covers={tracks.map((t) => t.cover)} className="collection-cover" />} title={route.title} tracks={tracks}>
        <button
          type="button"
          className="btn"
          onClick={() => {
            createPlaylist(route.title, tracks)
            toast(`Сохранено себе: «${route.title}»`)
          }}
        >
          <ListPlus size={15} />
          Сохранить себе
        </button>
      </CollectionHead>
      <TrackList tracks={tracks} />
    </div>
  )
}
