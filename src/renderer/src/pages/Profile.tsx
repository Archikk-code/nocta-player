import { LoginPanel } from '../components/Account'
import { ArrowDown, ArrowUp, Camera, CircleAlert, Link2, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { BIO_MAX, NAME_MAX, type ImageKind } from '../../../../server/protocol'
import { parseLayout, STATUS_MAX, type ProfileBlock } from '../../../shared/friends'
import { ACCENT_PRESETS } from '../../../shared/profileStyle'
import type { LocalProfile } from '../../../shared/types'
import { BLOCK_TITLES } from '../components/ProfileBlocks'
import { IconButton, Toggle } from '../components/ui'
import { MOBILE, ON_THIS_DEVICE } from '../lib/platform'
import { playable } from '../lib/tracks'
import { prepareImage } from '../lib/image'
import { useFriends } from '../store/friends'
import { toast } from '../store/ui'
import { copyLink } from '../lib/profileLink'
import { ActivityPane } from './Activity'


/** Человек для шапки профиля: свой профиль или то, что прислал друг. Картинки только data:, сервера больше нет. */
export type ProfileUser = Pick<LocalProfile, 'nick' | 'name' | 'bio' | 'accent' | 'avatar' | 'banner' | 'status'>

export const displayName = (user: Pick<ProfileUser, 'name' | 'nick'>) => user.name || user.nick || 'Без имени'

export function Avatar({ user, size = 44, online }: { user: Pick<ProfileUser, 'name' | 'nick' | 'accent' | 'avatar'>; size?: number; online?: boolean }) {
  const style: CSSProperties = { width: size, height: size, fontSize: size * 0.42, background: user.accent || undefined }
  return (
    <span className="avatar" style={style}>
      {user.avatar ? <img src={user.avatar} alt="" draggable={false} /> : displayName(user).slice(0, 1).toUpperCase()}
      {online && <i className="avatar-online" aria-label="В сети" />}
    </span>
  )
}

function FormError({ text }: { text: string }) {
  if (!text) return null
  return (
    <p className="form-error" role="alert">
      <CircleAlert size={15} />
      {text}
    </p>
  )
}

export function ProfileHero({
  user,
  status,
  actions,
  editBanner,
  editAvatar
}: {
  user: ProfileUser
  status?: ReactNode
  actions?: ReactNode
  editBanner?: ReactNode
  editAvatar?: ReactNode
}) {
  const style = (user.accent ? { '--profile': user.accent } : {}) as CSSProperties
  return (
    <section className="profile-hero" style={style}>
      <div className="profile-banner">
        {user.banner && <img src={user.banner} alt="" draggable={false} />}
        {editBanner}
      </div>
      <div className="profile-head">
        <span className="profile-avatar">
          {user.status && (
            <span className="profile-note-wrap">
              <span className="profile-note" key={user.status}>
                {user.status}
              </span>
            </span>
          )}
          <Avatar user={user} size={MOBILE ? 96 : 116} />
          {editAvatar}
        </span>
        <div className="profile-names">
          <h1>{displayName(user)}</h1>
          {user.nick && <span>@{user.nick}</span>}
          {status && <small>{status}</small>}
        </div>
        {actions && <div className="profile-actions">{actions}</div>}
      </div>
      {user.bio && <p className="profile-bio">{user.bio}</p>}
    </section>
  )
}

function ImagePicker({ kind, label, className, onPick }: { kind: ImageKind; label: string; className: string; onPick(kind: ImageKind, bytes: Uint8Array): Promise<void> }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        data-kind={kind}
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          setBusy(true)
          try {
            await onPick(kind, await prepareImage(file, kind))
          } catch (err) {
            toast((err as Error).message, 'error')
          } finally {
            setBusy(false)
          }
        }}
      />
      <button type="button" className={className} aria-label={label} title={label} disabled={busy} onClick={() => input.current?.click()}>
        <Camera size={16} />
      </button>
    </>
  )
}

/** Строка с полем ввода: на телефоне поле встаёт под подпись (stack). */
function Field({ title, hint, stack = true, children }: { title: string; hint: ReactNode; stack?: boolean; children: ReactNode }) {
  return (
    <div className={stack ? 'setting-row setting-row-stack' : 'setting-row'}>
      <div className="setting-text">
        <span>{title}</span>
        <small>{hint}</small>
      </div>
      <div className="setting-control">{children}</div>
    </div>
  )
}

/** Свой профиль: его видят друзья, а с ником и в поиске, если он не скрыт в приватности. */
function ProfileEditor({ profile }: { profile: LocalProfile }) {
  const link = useFriends((s) => s.link)
  const save = useFriends((s) => s.updateProfile)
  const setImage = useFriends((s) => s.setProfileImage)
  const [nick, setNick] = useState(profile.nick)
  const [name, setName] = useState(profile.name)
  const [bio, setBio] = useState(profile.bio)
  const [status, setStatus] = useState(profile.status ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const changed = nick !== profile.nick || name !== profile.name || bio !== profile.bio || status !== (profile.status ?? '')
  const run = async (patch: Partial<LocalProfile>) => {
    setSaving(true)
    setError('')
    try {
      await save(patch)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const pick = (kind: ImageKind, bytes: Uint8Array) => setImage(kind, bytes)

  return (
    <>
      <ProfileHero
        user={{ ...profile, name, nick, bio, status }}
        status={`Профиль ${ON_THIS_DEVICE}, его видят друзья`}
        actions={
          link && (
            <button type="button" className="btn" onClick={() => void copyLink(link)}>
              <Link2 size={15} aria-hidden="true" />
              Скопировать ссылку
            </button>
          )
        }
        editBanner={<ImagePicker kind="banner" label="Изменить баннер" className="image-edit image-edit-banner" onPick={pick} />}
        editAvatar={<ImagePicker kind="avatar" label="Изменить аватар" className="image-edit image-edit-avatar" onPick={pick} />}
      />
      <section className="settings-group">
        <h2>Профиль</h2>
        <div className="settings-card">
          <Field title="Имя" hint="Его видят друзья. Можно на русском">
            <input value={name} maxLength={NAME_MAX} aria-label="Имя" onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field title="Никнейм" hint="Латиница, цифры и подчёркивание. По нему вас находят друзья">
            <input value={nick} maxLength={24} aria-label="Никнейм" onChange={(e) => setNick(e.target.value)} />
          </Field>
          <Field title="Статус" hint="Строка под именем: что сейчас на уме">
            <input value={status} maxLength={STATUS_MAX} aria-label="Статус" placeholder="Например, слушаю всё подряд" onChange={(e) => setStatus(e.target.value)} />
          </Field>
          <Field title="О себе" hint={`${[...bio].length} из ${BIO_MAX}`}>
            <textarea value={bio} maxLength={BIO_MAX} rows={3} aria-label="О себе" onChange={(e) => setBio(e.target.value)} />
          </Field>
          {(['avatar', 'banner'] as const).map(
            (kind) =>
              profile[kind] && (
                <Field key={kind} title={kind === 'avatar' ? 'Аватар' : 'Баннер'} hint="Друзья увидят изменение сразу" stack={false}>
                  <button type="button" className="btn" onClick={() => void setImage(kind, null)}>
                    Убрать
                  </button>
                </Field>
              )
          )}
        </div>
        <FormError text={error} />
        {changed && (
          <button type="button" className="btn btn-primary profile-save" disabled={saving} onClick={() => run({ name, nick, bio, status })}>
            {saving ? 'Сохраняем…' : 'Сохранить'}
          </button>
        )}
      </section>
      <StyleEditor profile={profile} onSave={run} />
      <PinnedEditor profile={profile} />
      <LayoutEditor profile={profile} />
    </>
  )
}

const failed = (e: Error) => toast(e.message, 'error')

/** Ряд цветов: готовые и свой через палитру. */
function ColorRow({ label, value, onPick }: { label: string; value?: string; onPick(color: string): void }) {
  const custom = value && !ACCENT_PRESETS.includes(value) ? value : ''
  return (
    <div className="accent-row" role="radiogroup" aria-label={label}>
      {ACCENT_PRESETS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color}
          className={value === color ? 'is-active' : ''}
          style={{ background: color }}
          onClick={() => onPick(color)}
        />
      ))}
      <label className={`accent-custom ${custom ? 'is-active' : ''}`} title="Свой цвет" style={custom ? { background: custom } : undefined}>
        <input type="color" aria-label={`${label}: свой цвет`} value={custom || value || '#a855f7'} onChange={(e) => onPick(e.target.value)} />
      </label>
    </div>
  )
}

/** Цвет профиля: шапка без баннера и аватар без картинки. */
function StyleEditor({ profile, onSave }: { profile: LocalProfile; onSave(patch: Partial<LocalProfile>): Promise<void> }) {
  // Палитра шлёт значение на каждое движение мыши: сохраняем, когда человек остановился.
  const timer = useRef(0)
  const later = (patch: Partial<LocalProfile>) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void onSave(patch), 250)
  }
  return (
    <section className="settings-group">
      <h2>Оформление</h2>
      <div className="settings-card">
        <div className="setting-row setting-row-wide">
          <div className="setting-text">
            <span>Цвет профиля</span>
            <small>Шапка без баннера и аватар без картинки</small>
          </div>
          <ColorRow label="Цвет профиля" value={profile.accent} onPick={(accent) => later({ accent })} />
        </div>
      </div>
    </section>
  )
}

function PinnedEditor({ profile }: { profile: LocalProfile }) {
  const save = useFriends((s) => s.updateProfile)
  const pinned = playable(profile.pinned ?? [])
  return (
    <section className="settings-group">
      <h2>Треки в профиле</h2>
      <div className="settings-card">
        {pinned.length ? (
          pinned.map((t, i) => (
            <div key={t.id} className="setting-row">
              <div className="setting-text">
                <span>{t.title}</span>
                <small>{t.artist}</small>
              </div>
              <div className="setting-control">
                <button
                  type="button"
                  className="btn btn-light"
                  aria-label={`Убрать из профиля: ${t.title}`}
                  onClick={() => void save({ pinned: (profile.pinned ?? []).filter((_, j) => j !== i) }).catch(failed)}
                >
                  <X size={15} />
                  Убрать
                </button>
              </div>
            </div>
          ))
        ) : (
          <p className="muted settings-empty">{MOBILE ? 'Откройте меню трека «⋯»' : 'Нажмите правой кнопкой на любой трек'} и выберите «Закрепить в профиле». До 5 треков.</p>
        )}
      </div>
    </section>
  )
}

function LayoutEditor({ profile }: { profile: LocalProfile }) {
  const save = useFriends((s) => s.updateProfile)
  const layout = parseLayout(profile.layout)
  const set = (order: ProfileBlock[], hidden: ProfileBlock[]) => void save({ layout: { order, hidden } }).catch(failed)
  const move = (i: number, by: number) => {
    const order = [...layout.order]
    const [item] = order.splice(i, 1)
    order.splice(i + by, 0, item)
    set(order, layout.hidden)
  }
  return (
    <section className="settings-group">
      <h2>Блоки профиля</h2>
      <div className="settings-card">
        {layout.order.map((block, i) => {
          const shown = !layout.hidden.includes(block)
          return (
            <div key={block} className="setting-row">
              <div className="setting-text">
                <span>{BLOCK_TITLES[block]}</span>
                <small>{shown ? 'Друзья видят' : 'Скрыто от друзей'}</small>
              </div>
              <div className="setting-control layout-controls">
                <IconButton label={`Выше: ${BLOCK_TITLES[block]}`} size="sm" disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp size={15} />
                </IconButton>
                <IconButton label={`Ниже: ${BLOCK_TITLES[block]}`} size="sm" disabled={i === layout.order.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown size={15} />
                </IconButton>
                <Toggle
                  label={`Показывать: ${BLOCK_TITLES[block]}`}
                  checked={shown}
                  onChange={(v) => set(layout.order, v ? layout.hidden.filter((b) => b !== block) : [...layout.hidden, block])}
                />
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

const PROFILE_TABS = [
  ['profile', 'Профиль'],
  ['activity', 'Активность']
] as const

export function ProfilePage() {
  const [tab, setTab] = useState<(typeof PROFILE_TABS)[number][0]>('profile')
  const profile = useFriends((s) => s.profile)
  const loadProfile = useFriends((s) => s.loadProfile)
  useEffect(() => void loadProfile(), [loadProfile])
  const signedIn = useFriends((s) => s.enabled || !s.ready)
  return (
    <div className="page profile-page">
      {/* Без аккаунта профиль живёт только на этом устройстве: вход отсюда, особенно на телефоне. */}
      {!signedIn && <LoginPanel compact />}
      <div className="tabs profile-tabs" role="tablist" aria-label="Разделы профиля">
        {PROFILE_TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'activity' ? <ActivityPane /> : profile && <ProfileEditor key={JSON.stringify([profile.nick, profile.name, profile.bio, profile.status])} profile={profile} />}
    </div>
  )
}
