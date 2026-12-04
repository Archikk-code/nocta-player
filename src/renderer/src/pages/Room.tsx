import { Ban, Check, Copy, Crown, DoorClosed, DoorOpen, Headphones, ListMusic, LogIn, LogOut, Pencil, Plus, Send, UserMinus } from 'lucide-react'
import { useState } from 'react'
import { formatLoginCode } from '../../../shared/sync'
import type { RoomMember } from '../../../shared/friends'
import { LoginPanel } from '../components/Account'
import { Cover, EmptyState, IconButton, Section } from '../components/ui'
import { cardName, useFriends } from '../store/friends'
import { usePlayer } from '../store/player'
import { dismissInvite, memberName, useRoom, useRoomInvites } from '../store/room'
import { useUi } from '../store/ui'

function MemberAvatar({ member, size = 36 }: { member: RoomMember; size?: number }) {
  const friend = useFriends((s) => s.friends.find((f) => f.pubkey === member.pubkey))
  const own = useFriends((s) => (s.me === member.pubkey ? s.profile : null))
  const name = own?.name || own?.nick || memberName(member)
  const avatar = own?.avatar ?? friend?.card.avatar
  const accent = own?.accent || friend?.card.accent || member.accent || '#6b7280'
  return (
    <span className="room-avatar" style={{ width: size, height: size, background: avatar ? undefined : accent }} aria-hidden="true">
      {avatar ? <img src={avatar} alt="" /> : [...name][0]?.toUpperCase()}
    </span>
  )
}

/** Не в комнате: создать свою, войти по коду или по приглашению друга. */
function RoomStart() {
  const create = useRoom((s) => s.create)
  const joinByCode = useRoom((s) => s.joinByCode)
  const join = useRoom((s) => s.join)
  const joining = useRoom((s) => s.joining)
  const invites = useRoomInvites((s) => s.list)
  const friends = useFriends((s) => s.friends)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const open = friends.filter((f) => f.online && f.room)

  return (
    <>
      {invites.length > 0 && (
        <Section title="Приглашения">
          <div className="person-list">
            {invites.map((inv) => (
              <div key={inv.from} className="room-invite">
                <Headphones size={18} aria-hidden="true" />
                <span>
                  <strong>{inv.name}</strong> зовёт слушать вместе{inv.title ? `: «${inv.title}»` : ''}
                </span>
                <button type="button" className="btn" onClick={() => dismissInvite(inv.from)}>
                  Не сейчас
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    dismissInvite(inv.from)
                    join(inv.from, inv.room, inv.code)
                  }}
                >
                  <LogIn size={15} />
                  Войти
                </button>
              </div>
            ))}
          </div>
        </Section>
      )}

      <div className="room-start">
        <form
          className="room-card"
          onSubmit={(e) => {
            e.preventDefault()
            void create(name)
          }}
        >
          <Headphones size={26} aria-hidden="true" />
          <h3>Своя комната</h3>
          <p className="muted">Вы включаете треки, у слушателей играет то же с той же секунды. Позвать можно кодом или из друзей.</p>
          <input value={name} maxLength={40} placeholder="Название, необязательно" aria-label="Название комнаты" onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn btn-primary">
            <Plus size={15} />
            Создать комнату
          </button>
        </form>
        <form
          className="room-card"
          onSubmit={(e) => {
            e.preventDefault()
            void joinByCode(code)
          }}
        >
          <LogIn size={26} aria-hidden="true" />
          <h3>Войти по коду</h3>
          <p className="muted">Код из 10 знаков даёт ведущий. Войти может любой, у кого он есть, даже не из друзей.</p>
          <input
            className="room-code-input"
            value={code}
            maxLength={14}
            placeholder="XXXXX-XXXXX"
            aria-label="Код комнаты"
            autoComplete="off"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <button type="submit" className="btn btn-primary" disabled={joining || code.replace(/[\s-]/g, '').length < 10}>
            {joining ? 'Ищем комнату…' : 'Войти'}
          </button>
        </form>
      </div>

      {open.length > 0 && (
        <Section title="Друзья сейчас в комнатах">
          <div className="person-list">
            {open.map((f) => (
              <div key={f.pubkey} className="room-invite">
                <Headphones size={18} aria-hidden="true" />
                <span>
                  <strong>{cardName(f.card, f.pubkey)}</strong> ведёт комнату
                </span>
                <button type="button" className="btn btn-primary" onClick={() => join(f.pubkey, f.room!)}>
                  <LogIn size={15} />
                  Войти
                </button>
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  )
}

function NowPlaying() {
  const track = usePlayer((s) => s.queue[s.index])
  const playing = usePlayer((s) => s.playing)
  if (!track) return <p className="muted">Пока ничего не играет.</p>
  return (
    <div className="room-now">
      <Cover src={track.cover} />
      <span>
        <small>{playing ? 'Сейчас играет' : 'На паузе'}</small>
        <strong>{track.title}</strong>
        <span>{track.artist}</span>
      </span>
    </div>
  )
}

function Upcoming() {
  const role = useRoom((s) => s.role)
  const upcoming = useRoom((s) => s.upcoming)
  const allowAdd = useRoom((s) => s.options.allowAdd)
  const playAt = usePlayer((s) => s.playAt)
  const index = usePlayer((s) => s.index)
  return (
    <Section
      title="Дальше"
      icon={<ListMusic size={18} />}
      hint={
        role === 'host'
          ? 'Это ваша очередь: добавляйте треки как обычно'
          : allowAdd
            ? 'Добавить: меню трека → «В очередь», трек уйдёт ведущему'
            : 'Ведущий не разрешил добавлять треки'
      }
    >
      {upcoming.length ? (
        <ol className="room-queue">
          {upcoming.map((t, i) => (
            <li key={`${t.id}-${i}`}>
              {role === 'host' ? (
                <button type="button" onClick={() => playAt(index + 1 + i)} title="Включить сейчас">
                  <Cover src={t.cover} />
                  <span>
                    <strong>{t.title}</strong>
                    <small>{t.artist}</small>
                  </span>
                </button>
              ) : (
                <div>
                  <Cover src={t.cover} />
                  <span>
                    <strong>{t.title}</strong>
                    <small>{t.artist}</small>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">Очередь пуста.</p>
      )}
    </Section>
  )
}

function InviteFriends() {
  const friends = useFriends((s) => s.friends)
  const members = useRoom((s) => s.members)
  const invite = useRoom((s) => s.invite)
  const [sent, setSent] = useState<string[]>([])
  const list = friends.filter((f) => f.online && !members.some((m) => m.pubkey === f.pubkey))
  if (!list.length) return null
  return (
    <Section title="Позвать друзей" hint="Друзья в сети">
      <div className="room-friends">
        {list.map((f) => (
          <button
            key={f.pubkey}
            type="button"
            className="btn"
            disabled={sent.includes(f.pubkey)}
            onClick={() => {
              invite(f.pubkey)
              setSent([...sent, f.pubkey])
            }}
          >
            {sent.includes(f.pubkey) ? <Check size={15} /> : <Send size={15} />}
            {cardName(f.card, f.pubkey)}
          </button>
        ))}
      </div>
    </Section>
  )
}

function RoomView() {
  const room = useRoom()
  const me = useFriends((s) => s.me)
  const profile = useFriends((s) => s.profile)
  const askConfirm = useUi((s) => s.askConfirm)
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(room.options.name)
  const host = room.role === 'host'
  type Row = RoomMember & { host?: boolean; self?: boolean }
  const self: Row = { pubkey: me!, name: profile?.name || profile?.nick || 'Вы', host, self: true }
  const everyone: Row[] = host ? [self, ...room.members] : [...room.members.map((m, i): Row => ({ ...m, host: i === 0 })), self]

  return (
    <>
      <div className="room-head">
        <div className="room-title">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                room.setOptions({ name: title.trim().slice(0, 40) })
                setEditing(false)
              }}
            >
              <input autoFocus value={title} maxLength={40} aria-label="Название комнаты" onChange={(e) => setTitle(e.target.value)} onBlur={() => setEditing(false)} />
            </form>
          ) : (
            <h2>
              {room.options.name || (host ? 'Ваша комната' : 'Комната')}
              {host && (
                <IconButton label="Переименовать" size="sm" onClick={() => setEditing(true)}>
                  <Pencil size={14} />
                </IconButton>
              )}
            </h2>
          )}
          <p className="muted">{host ? 'Вы ведущий: вы включаете треки, у всех играет то же.' : 'Треки переключает ведущий, у вас играет то же с той же секунды.'}</p>
        </div>
        {room.code && (
          <div className="room-code">
            <small>Код комнаты</small>
            <code>{formatLoginCode(room.code)}</code>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void navigator.clipboard?.writeText(room.code!).catch(() => {})
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1500)
              }}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Скопировано' : 'Скопировать'}
            </button>
          </div>
        )}
      </div>

      <Section title="Играет">
        <NowPlaying />
      </Section>

      <Upcoming />

      <Section title={`Слушают · ${everyone.length}`}>
        <div className="person-list">
          {everyone.map((m) => (
            <div key={m.pubkey} className="room-member">
              <MemberAvatar member={m} />
              <span className="room-member-name">
                <strong>{m.self ? 'Вы' : memberName(m)}</strong>
                {m.host && (
                  <small>
                    <Crown size={12} /> ведущий
                  </small>
                )}
              </span>
              {host && !m.self && (
                <span className="room-member-actions">
                  <button type="button" className="btn" onClick={() => room.passHost(m.pubkey)} title="Передать управление">
                    <Crown size={15} />
                    Ведущим
                  </button>
                  <IconButton label="Удалить из комнаты" onClick={() => room.kick(m.pubkey, false)}>
                    <UserMinus size={16} />
                  </IconButton>
                  <IconButton
                    label="Удалить и запретить вход"
                    onClick={() =>
                      askConfirm({
                        title: 'Запретить вход?',
                        text: `${memberName(m)} не сможет вернуться в эту комнату.`,
                        action: 'Запретить',
                        onConfirm: () => room.kick(m.pubkey, true)
                      })
                    }
                  >
                    <Ban size={16} />
                  </IconButton>
                </span>
              )}
            </div>
          ))}
        </div>
      </Section>

      {host && (
        <Section title="Правила">
          <div className="room-rules">
            <button type="button" className="setting-row" role="switch" aria-checked={room.options.allowAdd} onClick={() => room.setOptions({ allowAdd: !room.options.allowAdd })}>
              <span className="setting-text">
                <span>Слушатели добавляют треки</span>
                <small>Их треки играют сразу после текущего, по порядку</small>
              </span>
              <span className={`toggle ${room.options.allowAdd ? 'is-on' : ''}`} aria-hidden="true">
                <span />
              </span>
            </button>
            <button type="button" className="setting-row" role="switch" aria-checked={room.options.locked} onClick={() => room.setOptions({ locked: !room.options.locked })}>
              <span className="setting-text">
                <span>
                  {room.options.locked ? <DoorClosed size={14} /> : <DoorOpen size={14} />} Закрыть вход
                </span>
                <small>Кто уже в комнате, остаётся. Новые по коду не войдут</small>
              </span>
              <span className={`toggle ${room.options.locked ? 'is-on' : ''}`} aria-hidden="true">
                <span />
              </span>
            </button>
          </div>
        </Section>
      )}

      {host && <InviteFriends />}

      <button type="button" className="btn btn-danger-quiet room-leave" onClick={room.leave}>
        <LogOut size={15} />
        {host ? 'Закрыть комнату' : 'Выйти из комнаты'}
      </button>
    </>
  )
}

export function RoomPage() {
  const enabled = useFriends((s) => s.enabled)
  const ready = useFriends((s) => s.ready)
  const role = useRoom((s) => s.role)
  if (!ready) return <div className="page" />
  return (
    <div className="page room-page">
      {!enabled ? (
        <>
          <EmptyState icon={<Headphones size={26} />} title="Комнаты" text="Слушать музыку вместе можно с аккаунтом: по нему вас узнают ведущий и слушатели." />
          <LoginPanel />
        </>
      ) : role ? (
        <RoomView />
      ) : (
        <RoomStart />
      )}
    </div>
  )
}

