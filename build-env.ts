/**
 * Значения для сборки из `.env` в корне проекта или из переменных окружения (секреты GitHub Actions).
 * В репозитории их нет: шаблон в `.env.example`. Подключается во всех конфигах Vite через `define`.
 */
import { loadEnv } from 'vite'

export function buildDefines(root: string): Record<string, string> {
  const env = loadEnv('production', root, 'NOCTA_')
  return {
    __NOCTA_DISCORD_APP_ID__: JSON.stringify(env.NOCTA_DISCORD_APP_ID ?? ''),
    __NOCTA_DEVELOPER_PUBKEY__: JSON.stringify(env.NOCTA_DEVELOPER_PUBKEY ?? '')
  }
}
