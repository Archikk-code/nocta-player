import { MessageCircle, Music, UserMinus, UserRound } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { create } from 'zustand'
import { cardName, useFriends } from '../store/friends'
import { usePlayer } from '../store/player'
import { toast, useUi } from '../store/ui'

interface MenuState {
  open: { x: number; y: number; pubkey: string } | null
}

const useFriendMenu = create<MenuState>(() => ({ open: null }))

/** Правый клик по другу: меню только для друзей, у заявок и поиска его нет. */
export function openFriendMenu(e: MouseEvent, pubkey: string): void {
  if (!useFriends.getState().friends.some((f) => f.pubkey === pubkey)) return
  e.preventDefault()
  useFriendMenu.setState({ open: { x: e.clientX, y: e.clientY, pubkey } })
}

export function FriendContextMenu() {
  const open = useFriendMenu((s) => s.open)
  const friend = useFriends((s) => (open ? s.friends.find((f) => f.pubkey === open.pubkey) : undefined))
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const close = () => useFriendMenu.setState({ open: null })

  // Escape и кнопка «Назад» телефона закрывают меню, как и другие всплывающие окна.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    const onBack = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('nocta-back', onBack, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('nocta-back', onBack, true)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open || !box.current) return
    const { width, height } = box.current.getBoundingClientRect()
    setPosition({
      left: Math.max(12, Math.min(open.x, window.innerWidth - width - 12)),
      top: Math.max(12, Math.min(open.y, window.innerHeight - height - 12))
    })
  }, [open])

  if (!open || !friend) return null
  const { navigate, askConfirm } = useUi.getState()
  const name = cardName(friend.card, friend.pubkey)
  const current = usePlayer.getState().queue[usePlayer.getState().index]
  const item = (icon: ReactNode, label: string, action: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      className={danger ? 'menu-danger' : undefined}
      onClick={() => {
        close()
        action()
      }}
    >
      {icon}
      {label}
    </button>
  )
  return (
    <div className="menu-backdrop" onClick={close} onContextMenu={(e) => (e.preventDefault(), close())}>
      <div ref={box} className="menu" role="menu" aria-label={name} style={position} onClick={(e) => e.stopPropagation()}>
        {item(<MessageCircle size={15} />, 'Написать', () => navigate({ name: 'chat', pubkey: friend.pubkey }))}
        {item(<UserRound size={15} />, 'Профиль', () => navigate({ name: 'friend', pubkey: friend.pubkey }))}
        {current &&
          item(<Music size={15} />, 'Отправить то, что играет', () =>
            window.nocta
              .friendsSendChat(friend.pubkey, undefined, current)
              .then(() => toast(`Отправлено: ${name}`))
              .catch((e: Error) => toast(e.message, 'error'))
          )}
        <hr />
        {item(
          <UserMinus size={15} />,
          'Удалить из друзей',
          () =>
            askConfirm({
              title: 'Удалить из друзей?',
              text: `${name} пропадёт из списка, и вы перестанете видеть друг друга.`,
              action: 'Удалить',
              onConfirm: () => void useFriends.getState().remove(friend.pubkey)
            }),
          true
        )}
      </div>
    </div>
  )
}
