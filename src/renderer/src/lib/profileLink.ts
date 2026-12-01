import { parseInvite } from '../../../shared/friends'
import { useFriends } from '../store/friends'
import { toast, useUi } from '../store/ui'

/**
 * Щелчок по ссылке nocta://u/…: свой профиль и друзья открываются сразу, остальным предлагается заявка.
 * Режим друзей включается по согласию, как при добавлении по коду.
 */
export function openProfileLink(link: string): void {
  let invite: { pubkey: string; name: string }
  try {
    invite = parseInvite(link)
  } catch (e) {
    toast((e as Error).message, 'error')
    return
  }
  const friends = useFriends.getState()
  const { navigate, askConfirm } = useUi.getState()
  if (invite.pubkey === friends.me) return navigate({ name: 'profile' })
  const friend = friends.friends.find((f) => f.pubkey === invite.pubkey)
  if (friend) return navigate({ name: 'friend', pubkey: friend.pubkey })
  const name = invite.name || 'Этот человек'
  askConfirm({
    title: 'Добавить в друзья?',
    text: `${name} поделился ссылкой на свой профиль в Nocta. Когда заявку примут, вы увидите профиль, лайки и плейлисты друг друга.`,
    action: 'Отправить заявку',
    tone: 'primary',
    onConfirm: async () => {
      const state = useFriends.getState()
      if (!state.enabled) await state.enable()
      if (await useFriends.getState().add(link)) toast(`Заявка отправлена: ${name}`)
      navigate({ name: 'friends' })
    }
  })
}

/** Копирует ссылку и говорит об этом: на телефоне выделить длинную строку пальцем неудобно. */
export async function copyLink(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast('Ссылка скопирована')
  } catch {
    toast('Не удалось скопировать ссылку.', 'error')
  }
}

