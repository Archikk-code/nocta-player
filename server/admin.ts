// Модерация с сервера. За чужие профили и комментарии отвечает владелец, поэтому убрать их нужно уметь сразу.
//   node server/admin.ts delete-user <никнейм>
//   node server/admin.ts list-comments <никнейм>
//   node server/admin.ts delete-comment <id>
import { createApp } from './app.ts'

const USAGE = 'Команды: delete-user <никнейм>, list-comments <никнейм>, delete-comment <id>'
const LISTED = 50

const [command, value] = process.argv.slice(2)
if (!value || !['delete-user', 'list-comments', 'delete-comment'].includes(command)) {
  console.log(USAGE)
  process.exit(1)
}

const app = createApp({ dataDir: process.env.NOCTA_DATA ?? 'data' })
const userId = (nick: string) =>
  (app.db.prepare('SELECT id FROM users WHERE nick_key = ?').get(nick.toLowerCase()) as { id: string } | undefined)?.id

if (command === 'delete-comment') {
  const { changes } = app.db.prepare('DELETE FROM track_comments WHERE id = ?').run(value)
  console.log(changes ? `Удалён комментарий: ${value}` : `Не найден: ${value}`)
} else {
  const id = userId(value)
  if (!id) {
    console.log(`Не найден: ${value}`)
  } else if (command === 'delete-user') {
    app.removeUser(id)
    console.log(`Удалён: ${value}`)
  } else {
    const rows = app.db
      .prepare('SELECT id, text FROM track_comments WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(id, LISTED) as unknown as { id: string; text: string }[]
    for (const row of rows) console.log(`${row.id}  ${row.text}`)
  }
}
app.db.close()
