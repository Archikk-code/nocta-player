// Режим «Друзья» без сервера: два настоящих плеера с отдельными данными и настоящие публичные ретрансляторы Nostr.
// Оба плеера на одной машине: прохождение NAT разных провайдеров этот тест не проверяет.
// Запуск: npm run build && node tests/e2e/friends.mjs [папка-для-скриншотов]
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SHOTS = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'nocta-shots'))
const WORK = mkdtempSync(path.join(tmpdir(), 'nocta-friends-'))
/** Ретрансляторы публичные и бывают медленными: заявка идёт через них в обе стороны. */
const RELAY_TIMEOUT = 45000
/** Прямой канал: «я в сети», звонок и ответ идут через ретрансляторы, плюс сбор адресов STUN. */
const DIRECT_TIMEOUT = 40000
/** NOCTA_FRIENDS_RELAY_ONLY=1: прямые каналы выключены, проверяется запасной путь через ретрансляторы. */
const RELAY_ONLY = process.env.NOCTA_FRIENDS_RELAY_ONLY === '1'
mkdirSync(SHOTS, { recursive: true })

const results = []
const pageErrors = []
const stamp = Date.now().toString(36)

async function check(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    results.push({ name, ok: true })
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - started} мс)`)
  } catch (e) {
    results.push({ name, ok: false })
    console.log(`  FAIL ${name}: ${e.message.split('\n')[0]}`)
  }
}

async function launch(label, data) {
  const app = await electron.launch({ args: [ROOT, `--user-data-dir=${data}`], cwd: ROOT, timeout: 30000 })
  const page = await app.firstWindow()
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(`${label}: ${m.text()}`))
  await page.waitForSelector('.rail', { timeout: 20000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true))
  return { app, page }
}

const nav = async (page, label) => {
  // Разделы, кроме главных, спрятаны под «Ещё» (с 0.13).
  const inRail = page.locator('nav.rail').getByRole('button', { name: label, exact: true })
  if (await inRail.count()) await inRail.click()
  else {
    await page.locator('nav.rail').getByRole('button', { name: 'Ещё', exact: true }).click()
    await page.locator('.more-pop, .more-sheet').getByRole('button', { name: label, exact: true }).click()
  }
  await page.waitForTimeout(350)
}

/** Профиль даёт имя и ник для заявки: без него друг увидел бы короткую метку ключа. */
async function profile(page, nick, name) {
  await page.evaluate(([n, display]) => window.nocta.friendsUpdateProfile({ nick: n, name: display }), [nick, name])
}

/** Картинка WebP нужного размера и цвета: окно само пережимает картинки профиля в WebP. */
async function setImage(page, kind, width, height, color) {
  await page.evaluate(
    async ([k, w, h, c]) => {
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = c
      ctx.fillRect(0, 0, w, h)
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
      await window.nocta.friendsProfileImage(k, new Uint8Array(await blob.arrayBuffer()))
    },
    [kind, width, height, color]
  )
}

async function main() {
  console.log(`Данные: ${WORK}\nСкриншоты: ${SHOTS}`)
  const a = await launch('A', path.join(WORK, 'a'))
  const b = await launch('B', path.join(WORK, 'b'))
  await profile(a.page, `anya_${stamp}`, 'Аня')
  await profile(b.page, `borya_${stamp}`, 'Боря')
  let codeA = ''

  await check('включение: ключ создаётся, свой код показывается и копируется', async () => {
    for (const p of [a.page, b.page]) {
      await nav(p, 'Друзья')
      await p.getByRole('button', { name: 'Создать новый' }).click()
      await p.locator('.friend-code code').waitFor({ timeout: 5000 })
    }
    codeA = await a.page.locator('.friend-code code').innerText()
    if (!/^nocta:\/\/u\/npub1[0-9a-z]+/.test(codeA)) throw new Error(codeA)
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus())
    await a.page.getByRole('button', { name: 'Скопировать' }).click()
    await a.page.getByRole('button', { name: 'Скопировано' }).waitFor({ timeout: 3000 })
    await a.page.screenshot({ path: path.join(SHOTS, 'friends-01-code.png') })
    return codeA.slice(0, 32)
  })

  await check('свой код и мусор вместо кода дают понятную ошибку', async () => {
    await a.page.getByLabel('Код друга').fill(codeA)
    await a.page.getByRole('button', { name: 'Добавить' }).click()
    await a.page.locator('.toast').filter({ hasText: 'ваш собственный код' }).waitFor({ timeout: 5000 })
    await a.page.getByLabel('Код друга').fill('просто текст')
    await a.page.getByRole('button', { name: 'Добавить' }).click()
    await a.page.locator('.toast').filter({ hasText: 'Код друга не найден' }).waitFor({ timeout: 5000 })
    await a.page.getByLabel('Код друга').fill('')
  })

  await check('заявка по коду доходит через ретрансляторы с именем и ником', async () => {
    const started = Date.now()
    await b.page.getByLabel('Код друга').fill(`Вот мой код:\n${codeA}`)
    await b.page.getByRole('button', { name: 'Добавить' }).click()
    await b.page.getByText('Ждут ответа').waitFor({ timeout: 15000 })
    const request = a.page.locator('.person-row').filter({ hasText: 'Боря' })
    await request.getByRole('button', { name: 'Принять' }).waitFor({ timeout: RELAY_TIMEOUT })
    const text = await request.innerText()
    if (!text.includes(`@borya_${stamp}`)) throw new Error(text)
    await a.page.screenshot({ path: path.join(SHOTS, 'friends-02-request.png') })
    return `${Date.now() - started} мс`
  })

  await check('принятие: оба видят друг друга в друзьях', async () => {
    const started = Date.now()
    await a.page.locator('.person-row').filter({ hasText: 'Боря' }).getByRole('button', { name: 'Принять' }).click()
    await a.page.getByText('Друзья: 1').waitFor({ timeout: 10000 })
    await b.page.getByText('Друзья: 1').waitFor({ timeout: RELAY_TIMEOUT })
    const seen = await b.page.locator('.person-row').filter({ hasText: 'Аня' }).innerText()
    if (await b.page.getByText('Ждут ответа').count()) throw new Error('заявка осталась в ожидании')
    await b.page.screenshot({ path: path.join(SHOTS, 'friends-03-friends.png') })
    return `${Date.now() - started} мс; у Бори: ${seen.replace(/\n/g, ' ')}`
  })

  const searchRow = (page, text) => page.locator('.person-row').filter({ hasText: text })
  const search = async (page, query) => {
    await nav(page, 'Друзья')
    await page.getByLabel('Поиск людей').fill('')
    await page.getByLabel('Поиск людей').fill(query)
  }

  await check('поиск по нику: друг находится по части ника, рядом «В друзьях» и метка ключа', async () => {
    const started = Date.now()
    await search(b.page, `anya_${stamp}`.slice(0, 12))
    const row = searchRow(b.page, 'ключ ').filter({ hasText: `@anya_${stamp}` })
    await row.waitFor({ timeout: RELAY_TIMEOUT })
    if (!(await row.innerText()).includes('В друзьях')) throw new Error(await row.innerText())
    await b.page.getByLabel('Поиск людей').fill('')
    return `${Date.now() - started} мс`
  })

  const directRow = (page, name) => page.locator('.person-row[data-via="direct"]').filter({ hasText: name })

  await check(RELAY_ONLY ? 'только ретрансляторы: прямой канал не открывается' : 'прямой канал открывается у обоих', async () => {
    const started = Date.now()
    if (RELAY_ONLY) {
      await a.page.waitForTimeout(15000)
      if (await directRow(a.page, 'Боря').count()) throw new Error('канал открылся при выключенных каналах')
      return 'за 15 с канала нет'
    }
    await directRow(a.page, 'Боря').waitFor({ timeout: DIRECT_TIMEOUT })
    await directRow(b.page, 'Аня').waitFor({ timeout: DIRECT_TIMEOUT })
    return `${Date.now() - started} мс`
  })

  const TRACK = { id: 'soundcloud:219590176', source: 'soundcloud', sourceId: '219590176', title: 'Трек проверки', artist: 'Исполнитель', filePath: 'C:\Users\secret\a.mp3' }
  const rowA = () => a.page.locator('.person-row').filter({ hasText: 'Боря' })

  await check('статус: смена трека видна у друга, путь к файлу не уходит', async () => {
    const started = Date.now()
    await b.page.evaluate((track) => window.nocta.setPlaybackState({ playing: true, track }), TRACK)
    await rowA().filter({ hasText: 'Слушает: Исполнитель — Трек проверки' }).waitFor({ timeout: 15000 })
    const took = Date.now() - started
    await a.page.locator('.listening-card').filter({ hasText: 'Трек проверки' }).waitFor({ timeout: 3000 })
    const heard = await rowA().getAttribute('data-heard')
    if (!RELAY_ONLY && heard !== 'direct') throw new Error(`статус пришёл не по каналу: ${heard}`)
    if (RELAY_ONLY && heard !== 'relay') throw new Error(`статус пришёл не через ретранслятор: ${heard}`)
    const state = await a.page.evaluate(() => window.nocta.friendsState())
    if (JSON.stringify(state).includes('secret')) throw new Error('путь к файлу дошёл до друга')
    await a.page.screenshot({ path: path.join(SHOTS, 'friends-04-listening.png') })
    return `${took} мс, путь: ${heard}`
  })

  await check('приватный режим: друг сразу видит «не в сети», после выключения снова в сети', async () => {
    let started = Date.now()
    await b.page.evaluate(() => window.nocta.setSettings({ privateMode: true }))
    await a.page.locator('.person-row:not([data-online])').filter({ hasText: 'Боря' }).waitFor({ timeout: 15000 })
    const hidden = Date.now() - started
    if (await a.page.locator('.listening-card').count()) throw new Error('трек виден в приватном режиме')
    started = Date.now()
    await b.page.evaluate(() => window.nocta.setSettings({ privateMode: false }))
    await a.page.locator('.person-row[data-online="true"]').filter({ hasText: 'Боря' }).waitFor({ timeout: 15000 })
    return `скрылся за ${hidden} мс, вернулся за ${Date.now() - started} мс`
  })

  await check(RELAY_ONLY ? 'профиль друга через ретрансляторы: «о себе» доходит, баннер нет' : 'профиль друга: «о себе», аватар и баннер на странице друга', async () => {
    await a.page.evaluate(() => window.nocta.friendsUpdateProfile({ bio: 'Слушаю всё подряд' }))
    await setImage(a.page, 'avatar', 400, 400, '#e0457b')
    await setImage(a.page, 'banner', 1500, 500, '#2b6cff')
    await b.page.locator('.person-row').filter({ hasText: 'Аня' }).locator('.person-main').click()
    await b.page.locator('.profile-bio').filter({ hasText: 'Слушаю всё подряд' }).waitFor({ timeout: RELAY_TIMEOUT })
    const banner = b.page.locator('.profile-banner img')
    if (RELAY_ONLY) {
      if (await banner.count()) throw new Error('баннер прошёл через ретрансляторы')
    } else {
      await banner.waitFor({ timeout: 10000 }).catch(async (e) => {
        const info = await b.page.evaluate(async () => {
          const st = await window.nocta.friendsState()
          return st.friends.map((f) => ({ via: f.via, connected: st.connected.length, card: Object.keys(f.card), profile: f.profile && Object.fromEntries(Object.entries(f.profile).map(([k, v]) => [k, typeof v === 'string' ? v.length : v])) }))
        })
        const mine = await a.page.evaluate(async () => {
          const p = await window.nocta.friendsProfile()
          return { avatar: p.avatar?.length, banner: p.banner?.length, bio: p.bio }
        })
        throw new Error(`${e.message.split(/\r?\n/)[0]} | у Бори: ${JSON.stringify(info)} | у Ани: ${JSON.stringify(mine)}`)
      })
      const size = await banner.evaluate((img) => [img.naturalWidth, img.naturalHeight])
      if (size[0] > 960) throw new Error(`баннер не уменьшен: ${size}`)
    }
    await b.page.screenshot({ path: path.join(SHOTS, 'friends-05-profile.png') })
    await nav(b.page, 'Друзья')
  })

  const likedTrack = { id: 'soundcloud:9001', source: 'soundcloud', sourceId: '9001', title: 'Тестовый лайк', artist: 'Исполнитель', cover: 'https://i1.sndcdn.com/x.jpg' }
  const listTrack = { ...likedTrack, id: 'soundcloud:9002', sourceId: '9002', title: 'Трек из плейлиста' }
  const openFriend = async (name) => {
    await nav(b.page, 'Друзья')
    await b.page.locator('.person-row').filter({ hasText: name }).locator('.person-main').click()
  }

  await check('профиль и любимое: статус, закреплённый трек, лайк и плейлист видны, скрытый плейлист нет', async () => {
    const library = await a.page.evaluate(() => window.nocta.loadLibrary())
    const now = Date.now()
    await a.page.evaluate(
      (data) => window.nocta.saveLibrary(data),
      {
        ...library,
        liked: [likedTrack],
        playlists: [
          { id: 'pl-open', name: 'Дорога', tracks: [listTrack], createdAt: now, updatedAt: now },
          { id: 'pl-secret', name: 'Тайный', tracks: [listTrack], hiddenFromFriends: true, createdAt: now, updatedAt: now }
        ]
      }
    )
    await a.page.evaluate((t) => window.nocta.friendsUpdateProfile({ status: 'Слушаю всё подряд', pinned: [t] }), { ...listTrack, id: 'soundcloud:9003', sourceId: '9003', title: 'Закреплённый трек' })
    await openFriend('Аня')
    await b.page.locator('.profile-note').filter({ hasText: 'Слушаю всё подряд' }).waitFor({ timeout: RELAY_TIMEOUT })
    const pinned = b.page.locator('.section').filter({ hasText: 'Треки в профиле' })
    await pinned.getByText('Закреплённый трек').waitFor({ timeout: 10000 })
    await b.page.locator('.section').filter({ hasText: 'Любимые треки' }).getByText('Тестовый лайк').waitFor({ timeout: RELAY_TIMEOUT })
    const playlists = b.page.locator('.section').filter({ hasText: 'Плейлисты' })
    await playlists.getByText('Дорога').waitFor({ timeout: 10000 })
    if (await playlists.getByText('Тайный').count()) throw new Error('скрытый плейлист виден другу')
    await b.page.screenshot({ path: path.join(SHOTS, 'friends-05b-shelf.png') })
    await playlists.getByText('Дорога').click()
    await b.page.getByText('Трек из плейлиста').waitFor({ timeout: RELAY_TIMEOUT })
    await b.page.getByRole('button', { name: 'Сохранить себе' }).waitFor({ timeout: 3000 })
  })

  await check('приватность: выключенные лайки друг видит как «Скрыто»', async () => {
    await a.page.evaluate(() => window.nocta.setSettings({ friendsShareLikes: false }))
    await openFriend('Аня')
    await b.page.locator('.section').filter({ hasText: 'Любимые треки' }).getByText('Скрыто настройками приватности').waitFor({ timeout: RELAY_TIMEOUT })
    await a.page.evaluate(() => window.nocta.setSettings({ friendsShareLikes: true }))
  })

  const chatOpen = async (page, name) => {
    await nav(page, 'Друзья')
    await page.locator('.person-row').filter({ hasText: name }).getByRole('button', { name: /Написать/ }).click()
    await page.locator('.chat-composer').waitFor({ timeout: 5000 })
  }
  const badgeOf = (page) => page.locator('nav.rail .rail-btn[aria-label="Ещё"] .rail-badge')

  await check('переписка: сообщение доходит, у друга уведомление и счётчик, у отправителя «доставлено»', async () => {
    const started = Date.now()
    await chatOpen(a.page, 'Боря')
    await a.page.getByLabel('Текст сообщения').fill('Привет, это проверка')
    await a.page.getByLabel('Текст сообщения').press('Enter')
    await b.page.locator('.toast').filter({ hasText: 'Аня: Привет, это проверка' }).waitFor({ timeout: RELAY_TIMEOUT })
    const badge = await badgeOf(b.page).innerText()
    await a.page.locator('.chat-msg.is-mine[data-status="delivered"]').filter({ hasText: 'Привет, это проверка' }).waitFor({ timeout: RELAY_TIMEOUT })
    const took = Date.now() - started
    await chatOpen(b.page, 'Аня')
    await b.page.locator('.chat-msg:not(.is-mine)').filter({ hasText: 'Привет, это проверка' }).waitFor({ timeout: 5000 })
    await b.page.waitForTimeout(800)
    if (await badgeOf(b.page).count()) throw new Error('счётчик не сбросился после прочтения')
    await b.page.getByLabel('Текст сообщения').fill('И тебе привет')
    await b.page.getByLabel('Текст сообщения').press('Enter')
    await a.page.locator('.chat-msg:not(.is-mine)').filter({ hasText: 'И тебе привет' }).waitFor({ timeout: RELAY_TIMEOUT })
    await a.page.screenshot({ path: path.join(SHOTS, 'friends-06-chat.png') })
    return `${took} мс до «доставлено», значок у Бори: ${badge}`
  })

  await check('уведомление Windows: сообщение, когда окно друга не в фокусе', async () => {
    // Настоящее уведомление тест не показывает: запоминаем его заголовок и текст.
    await b.app.evaluate(({ Notification, BrowserWindow }) => {
      globalThis.__notes = []
      Notification.prototype.show = function () {
        globalThis.__notes.push(`${this.title}: ${this.body}`)
      }
      BrowserWindow.getAllWindows()[0].blur()
    })
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus())
    const boryaKey = await a.page.evaluate(async () => (await window.nocta.friendsState()).friends[0].pubkey)
    await a.page.evaluate((key) => window.nocta.friendsSendChat(key, 'Ты тут?', undefined), boryaKey)
    let notes = []
    for (let i = 0; i < 60 && !notes.length; i++) {
      await a.page.waitForTimeout(500)
      notes = await b.app.evaluate(() => globalThis.__notes)
    }
    if (!notes.some((n) => n === 'Аня: Ты тут?')) throw new Error(JSON.stringify(notes))
    return notes[0]
  })

  await check('правый клик по другу: меню с действиями', async () => {
    await nav(b.page, 'Друзья')
    await b.page.locator('.person-row').filter({ hasText: 'Аня' }).first().click({ button: 'right' })
    const menu = b.page.getByRole('menu', { name: 'Аня' })
    for (const item of ['Написать', 'Профиль', 'Удалить из друзей']) await menu.getByRole('menuitem', { name: item }).waitFor({ timeout: 3000 })
    await b.page.keyboard.press('Escape')
    // Следующий шаг ждёт карточку трека в открытой переписке.
    await chatOpen(b.page, 'Аня')
  })

  await check('пересылка трека: из меню трека, у друга карточка, по ней трек включается', async () => {
    await nav(a.page, 'Поиск')
    await a.page.locator('.search-bar input').fill('lil peep star shopping')
    const card = a.page.locator('.section').filter({ has: a.page.locator('h2', { hasText: 'SoundCloud' }) }).locator('.card').first()
    await card.waitFor({ timeout: 25000 })
    const title = await card.locator('.card-text strong').innerText()
    await card.click({ button: 'right' })
    await a.page.getByText('Отправить другу').click()
    await a.page.locator('.modal .picker-item').filter({ hasText: 'Боря' }).click()
    await a.page.locator('.toast').filter({ hasText: 'Отправлено: Боря' }).waitFor({ timeout: 15000 })
    const bubble = b.page.locator('.chat-track').filter({ hasText: title })
    await bubble.waitFor({ timeout: RELAY_TIMEOUT })
    await bubble.click()
    await b.page.locator('.mini').filter({ hasText: title }).waitFor({ timeout: 15000 })
    await nav(a.page, 'Друзья')
    return title
  })

  let roomCode = ''
  /** «Войти» именно по коду: рядом может быть «Войти» к другу, который ведёт комнату. */
  const codeJoin = (page) => page.locator('.room-card').filter({ has: page.getByLabel('Код комнаты') }).getByRole('button', { name: 'Войти' })
  const posOf = (page) => page.evaluate(() => Number(document.querySelector('.slider-progress')?.value ?? NaN))
  const playing = (page) => page.evaluate(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Пауза')

  await check('комната: вход по коду, тот же трек, расхождение не больше 1,5 с, пауза и перемотка доходят', async () => {
    await nav(a.page, 'Комнаты')
    await a.page.getByLabel('Название комнаты').fill('Вечер')
    await a.page.getByRole('button', { name: 'Создать комнату' }).click()
    roomCode = (await a.page.locator('.room-code code').innerText({ timeout: 10000 })).trim()
    await nav(b.page, 'Комнаты')
    await b.page.getByLabel('Код комнаты').fill(roomCode)
    await codeJoin(b.page).click()
    await b.page.locator('.toast').filter({ hasText: 'Вы в комнате' }).waitFor({ timeout: RELAY_TIMEOUT })
    await a.page.locator('.room-member').filter({ hasText: 'Боря' }).waitFor({ timeout: RELAY_TIMEOUT })

    await nav(a.page, 'Поиск')
    await a.page.locator('.search-bar input').fill('lil peep star shopping')
    const card = a.page.locator('.section').filter({ has: a.page.locator('h2', { hasText: 'SoundCloud' }) }).locator('.card-button').first()
    await card.click({ timeout: 25000 })
    const title = await a.page.locator('.mini .mini-title').innerText({ timeout: 30000 }).catch(() => '')
    await a.page.waitForFunction(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Пауза', undefined, { timeout: 30000 })
    await b.page.waitForFunction(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Пауза', undefined, { timeout: 30000 })
    await a.page.waitForTimeout(8000)
    const [pa, pb] = [await posOf(a.page), await posOf(b.page)]
    const drift = Math.abs(pa - pb)
    if (!(drift <= 1.5)) throw new Error(`расхождение ${drift.toFixed(2)} с (${pa} и ${pb})`)

    let started = Date.now()
    await a.page.locator('.play-btn').first().click()
    await b.page.waitForFunction(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Играть', undefined, { timeout: 8000 })
    const pauseMs = Date.now() - started
    await a.page.locator('.slider-progress').first().evaluate((el) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      set.call(el, String(Number(el.max) * 0.6))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    })
    started = Date.now()
    await a.page.locator('.play-btn').first().click()
    await b.page.waitForFunction(() => document.querySelector('.play-btn')?.getAttribute('aria-label') === 'Пауза', undefined, { timeout: 8000 })
    await a.page.waitForTimeout(3000)
    const [qa, qb] = [await posOf(a.page), await posOf(b.page)]
    if (!(Math.abs(qa - qb) <= 1.5)) throw new Error(`после перемотки ${qa} и ${qb}`)
    if (!(await playing(b.page))) throw new Error('у Бори не играет')
    await b.page.screenshot({ path: path.join(SHOTS, 'friends-07-together.png') })
    return `${title}: расхождение ${drift.toFixed(2)} с, пауза дошла за ${pauseMs} мс, после перемотки ${Math.abs(qa - qb).toFixed(2)} с`
  })

  await check('комната: слушатель не переключает сам, его трек уходит в очередь ведущего', async () => {
    await b.page.locator('.play-btn').first().click()
    await b.page.locator('.toast').filter({ hasText: 'Треки переключает ведущий' }).waitFor({ timeout: 5000 })
    if (!(await playing(b.page))) throw new Error('пауза у слушателя сработала')
    await nav(b.page, 'Поиск')
    await b.page.locator('.search-bar input').fill('lil peep benz truck')
    const card = b.page.locator('.section').filter({ has: b.page.locator('h2', { hasText: 'SoundCloud' }) }).locator('.card').first()
    await card.waitFor({ timeout: 25000 })
    const title = await card.locator('.card-text strong').innerText()
    await card.click({ button: 'right' })
    await b.page.getByText('Добавить в очередь').click()
    await a.page.locator('.toast').filter({ hasText: 'в очереди' }).waitFor({ timeout: RELAY_TIMEOUT })
    await nav(a.page, 'Комнаты')
    await a.page.locator('.room-queue').filter({ hasText: title }).waitFor({ timeout: 5000 })
    await nav(b.page, 'Комнаты')
    await b.page.locator('.room-queue').filter({ hasText: title }).waitFor({ timeout: 15000 })
    await a.page.screenshot({ path: path.join(SHOTS, 'friends-08-room-host.png') })
    return title
  })

  await check('комната: войти может и не друг, ведущий удаляет и запрещает вход', async () => {
    const c = await launch('C', path.join(WORK, 'c'))
    try {
      await profile(c.page, `vika_${stamp}`, 'Вика')
      await nav(c.page, 'Комнаты')
      await c.page.getByRole('button', { name: 'Создать новый' }).click()
      await c.page.getByLabel('Код комнаты').fill(roomCode)
      await codeJoin(c.page).click()
      await c.page.locator('.toast').filter({ hasText: 'Вы в комнате' }).waitFor({ timeout: RELAY_TIMEOUT })
      await a.page.locator('.room-member').filter({ hasText: 'Вика' }).waitFor({ timeout: RELAY_TIMEOUT })
      await c.page.waitForFunction(() => Boolean(document.querySelector('.mini, .room-now strong')), undefined, { timeout: 30000 })
      const row = a.page.locator('.room-member').filter({ hasText: 'Вика' })
      await row.getByRole('button', { name: 'Удалить и запретить вход' }).click()
      await a.page.locator('.modal').getByRole('button', { name: 'Запретить' }).click()
      await c.page.locator('.toast').filter({ hasText: 'запретил входить' }).waitFor({ timeout: RELAY_TIMEOUT })
      await c.page.getByLabel('Код комнаты').fill(roomCode)
      await codeJoin(c.page).click()
      await c.page.locator('.toast').filter({ hasText: 'запрещён' }).waitFor({ timeout: RELAY_TIMEOUT })
    } finally {
      await c.app.close()
    }
  })

  await check('комната: выход слушателя и закрытие комнаты', async () => {
    await b.page.getByRole('button', { name: 'Выйти из комнаты' }).click()
    await a.page.locator('.toast').filter({ hasText: 'больше не в комнате' }).waitFor({ timeout: RELAY_TIMEOUT })
    await a.page.getByRole('button', { name: 'Закрыть комнату' }).click()
    await a.page.getByRole('button', { name: 'Создать комнату' }).waitFor({ timeout: 5000 })
    await nav(a.page, 'Друзья')
    await nav(b.page, 'Друзья')
  })

  await check('дружба и ключ переживают перезапуск', async () => {
    const boryaKey = await a.page.evaluate(async () => (await window.nocta.friendsState()).friends[0].pubkey)
    await b.app.close()
    // Друг не в сети: сообщение ждёт его на ретрансляторах.
    await a.page.evaluate((key) => window.nocta.friendsSendChat(key, 'Пока тебя не было', undefined), boryaKey)
    const again = await launch('B2', path.join(WORK, 'b'))
    b.app = again.app
    b.page = again.page
    await nav(b.page, 'Друзья')
    await b.page.getByText('Друзья: 1').waitFor({ timeout: 10000 })
    const code = await b.page.locator('.friend-code code').innerText()
    if (!code.startsWith('nocta://u/npub1')) throw new Error(code)
    await chatOpen(b.page, 'Аня')
    await b.page.locator('.chat-msg:not(.is-mine)').filter({ hasText: 'Пока тебя не было' }).waitFor({ timeout: RELAY_TIMEOUT })
    await nav(b.page, 'Друзья')
    if (RELAY_ONLY) return 'ключ и друг на месте'
    const started = Date.now()
    await directRow(b.page, 'Аня').waitFor({ timeout: DIRECT_TIMEOUT })
    await directRow(a.page, 'Боря').waitFor({ timeout: DIRECT_TIMEOUT })
    return `канал открылся заново за ${Date.now() - started} мс`
  })

  await check('друг принял заявку, а у нас он остался в «ждут ответа»: дружба и его сообщения восстанавливаются', async () => {
    const boryaKey = await a.page.evaluate(async () => (await window.nocta.friendsState()).friends[0].pubkey)
    const anyaKey = await b.page.evaluate(async () => (await window.nocta.friendsState()).friends[0].pubkey)
    await a.app.close()
    await b.page.evaluate((key) => window.nocta.friendsSendChat(key, 'Ты меня видишь?', undefined), anyaKey)
    // Файл как у пользователя 0.7.1: «принято» отброшено, Боря в исходящих, его сообщения уже помечены обработанными.
    const dir = path.join(WORK, 'a')
    const saved = JSON.parse(readFileSync(path.join(dir, 'friends.json'), 'utf8'))
    saved.friends = []
    saved.outgoing = [{ pubkey: boryaKey, card: { name: 'Боря' }, at: Date.now() }]
    delete saved.v
    writeFileSync(path.join(dir, 'friends.json'), JSON.stringify(saved))
    rmSync(path.join(dir, 'friends-chat.json'), { force: true })
    const started = Date.now()
    const again = await launch('A2', dir)
    a.app = again.app
    a.page = again.page
    await nav(a.page, 'Друзья')
    await a.page.getByText('Друзья: 1').waitFor({ timeout: RELAY_TIMEOUT })
    await chatOpen(a.page, 'Боря')
    for (const text of ['И тебе привет', 'Ты меня видишь?']) {
      await a.page.locator('.chat-msg:not(.is-mine)').filter({ hasText: text }).waitFor({ timeout: RELAY_TIMEOUT })
    }
    await nav(a.page, 'Друзья')
    if (await a.page.getByText('Ждут ответа').count()) throw new Error('заявка осталась в ожидании')
    return `${Date.now() - started} мс`
  })

  await check('удаление из друзей доходит до второго', async () => {
    const started = Date.now()
    await a.page.locator('.person-row').filter({ hasText: 'Боря' }).getByRole('button', { name: 'Удалить из друзей' }).click()
    await a.page.locator('.modal').getByRole('button', { name: 'Удалить' }).click()
    await a.page.getByText('Пока никого').waitFor({ timeout: 10000 })
    await b.page.getByText('Пока никого').waitFor({ timeout: RELAY_TIMEOUT })
    return `${Date.now() - started} мс`
  })

  await check('поиск по нику: заявка кнопкой «В друзья» доходит', async () => {
    await search(b.page, `anya_${stamp}`)
    const row = searchRow(b.page, `@anya_${stamp}`)
    await row.getByRole('button', { name: 'В друзья' }).click({ timeout: RELAY_TIMEOUT })
    await row.getByText('Заявка отправлена').waitFor({ timeout: 15000 })
    await nav(a.page, 'Друзья')
    await a.page.locator('.person-row').filter({ hasText: 'Боря' }).getByRole('button', { name: 'Принять' }).waitFor({ timeout: RELAY_TIMEOUT })
  })

  await check('скрытие из поиска: после выключения настройки человека не находят', async () => {
    await a.page.evaluate(() => window.nocta.setSettings({ friendsSearchable: false }))
    // Поиск держит каталог 15 секунд, чтобы не опрашивать ретрансляторы на каждую букву.
    await b.page.waitForTimeout(17000)
    await search(b.page, `anya_${stamp}`)
    await b.page.getByText('Никого не нашлось').waitFor({ timeout: RELAY_TIMEOUT })
  })

  await a.app.close()
  await b.app.close()

  // Переезд профиля на копии настоящего черновика: файл пользователя только читается.
  const realDraft = path.join(process.env.APPDATA ?? '', 'Nocta', 'online-draft.json')
  await check('переезд профиля из черновика: поля и картинки на месте, пароль не переносится', async () => {
    const dir = path.join(WORK, 'migrate')
    mkdirSync(dir, { recursive: true })
    const source = existsSync(realDraft) ? realDraft : null
    if (!source) return 'черновика на этой машине нет, проверка пропущена'
    copyFileSync(source, path.join(dir, 'online-draft.json'))
    const draft = JSON.parse(readFileSync(source, 'utf8'))
    const c = await launch('C', dir)
    const migrated = await c.page.evaluate(() => window.nocta.friendsProfile())
    await c.app.close()
    for (const key of ['nick', 'name', 'bio', 'accent', 'avatar', 'banner']) {
      if ((draft[key] || '') !== (migrated[key] || '')) throw new Error(`поле ${key} не совпало`)
    }
    const saved = readFileSync(path.join(dir, 'friends-profile.json'), 'utf8')
    if (saved.includes('password') || (draft.password && saved.includes(draft.password))) throw new Error('пароль переехал')
    if (!existsSync(path.join(dir, 'online-draft.json'))) throw new Error('черновик удалён')
    return `ник ${draft.nick ? 'есть' : 'пуст'}, аватар ${draft.avatar ? 'есть' : 'нет'}, баннер ${draft.banner ? 'есть' : 'нет'}`
  })

  const failed = results.filter((r) => !r.ok)
  console.log(`\nИтог: ${results.length - failed.length}/${results.length}`)
  if (pageErrors.length) console.log(`Ошибки страницы (${pageErrors.length}):\n${[...new Set(pageErrors)].join('\n')}`)
  rmSync(WORK, { recursive: true, force: true, maxRetries: 5 })
  process.exit(failed.length ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(2)
})
