// Запуск: node server/index.ts
// Настройки: PORT, HOST или IP, NOCTA_DATA (папка с базой и картинками), TRUST_PROXY=1 (за обратным прокси).
import { createApp } from './app.ts'

const port = Number(process.env.PORT ?? 8787)
// Хостинги вроде alwaysdata задают адрес в HOST или IP, а снаружи пускают через свой прокси.
const host = process.env.HOST ?? process.env.IP ?? '127.0.0.1'
const app = createApp({ dataDir: process.env.NOCTA_DATA ?? 'data', trustProxy: process.env.TRUST_PROXY === '1' })

app.server.listen(port, host, () => console.log(`Сервер Nocta: http://${host}:${port}`))

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void app.close().then(() => process.exit(0)))
}
