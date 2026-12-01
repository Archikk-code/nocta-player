import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { buildDefines } from './build-env'

const define = buildDefines(__dirname)

export default defineConfig({
  main: {
    define,
    // Минифицированный код: в установщике не лежит читаемый текст главного процесса.
    build: { externalizeDeps: true, minify: true }
  },
  preload: {
    build: {
      externalizeDeps: true,
      minify: true,
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts'), setup: resolve(__dirname, 'src/preload/setup.ts') }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    define,
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          setup: resolve(__dirname, 'src/renderer/setup.html')
        }
      }
    },
    plugins: [
      react(),
      {
        // В dev React Refresh вставляет инлайн-скрипт, строгая CSP нужна только в сборке.
        name: 'dev-csp',
        apply: 'serve',
        transformIndexHtml: (html) => html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/, '')
      }
    ]
  }
})
