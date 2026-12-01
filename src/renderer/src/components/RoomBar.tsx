import { ChevronRight, Headphones } from 'lucide-react'
import { memberName, useRoom } from '../store/room'
import { useUi } from '../store/ui'

/** Полоска «вы в комнате»: кто ведёт и сколько слушает, нажатие открывает комнату. */
export function RoomBar() {
  const role = useRoom((s) => s.role)
  const members = useRoom((s) => s.members)
  const name = useRoom((s) => s.options.name)
  const joining = useRoom((s) => s.joining)
  const navigate = useUi((s) => s.navigate)
  if (!role) return null
  const host = role === 'member' ? members[0] : null
  const text = joining
    ? 'Входим в комнату…'
    : role === 'host'
      ? members.length
        ? `Вы ведущий · слушают ${members.length}`
        : 'Вы ведущий · ждём слушателей'
      : `Ведёт ${host ? memberName(host) : 'ведущий'} · вас ${members.length + 1}`
  return (
    <button type="button" className="room-bar" data-role={role} onClick={() => navigate({ name: 'room' })}>
      <Headphones size={16} aria-hidden="true" />
      <span className="room-text">
        {name && <strong>{name}</strong>}
        {text}
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  )
}
