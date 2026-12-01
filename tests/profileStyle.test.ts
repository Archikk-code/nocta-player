import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCard, parseFriendMessage } from '../src/shared/friends.ts'
import { withoutLegacyStyle } from '../src/shared/profileStyle.ts'

const base = { id: 'a1b2c3d4e5f60718', at: Date.now() }

test('карточка друга: эмодзи-статус старых версий отбрасывается', () => {
  const card = parseCard({ name: 'Аня', emoji: 'fire', accent: '#112233' })!
  assert.equal('emoji' in card, false)
  assert.equal(card.accent, '#112233')
})

test('профиль друга: второй цвет и узор старых версий отбрасываются', () => {
  const m = parseFriendMessage({ ...base, t: 'profile', profile: { name: 'Аня', bio: 'привет', accent2: '#112233', pattern: 'notes', emoji: 'fire' } })
  assert.ok(m && m.t === 'profile')
  assert.equal(m.profile.bio, 'привет')
  for (const field of ['accent2', 'pattern', 'emoji']) assert.equal(field in m.profile, false, field)
})

test('свой профиль: старые поля оформления и галерея убираются, остальное на месте', () => {
  const clean = withoutLegacyStyle({ name: 'Аня', accent: '#a855f7', emoji: 'fire', accent2: '#3b82f6', pattern: 'notes', gallery: ['data:image/webp;base64,AAAA'] })
  assert.deepEqual(clean, { name: 'Аня', accent: '#a855f7' })
  const same = { name: 'Аня' }
  assert.equal(withoutLegacyStyle(same), same)
})
