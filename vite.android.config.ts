/**
 * Сборка Nocta для Android: интерфейс тот же, что в Electron, плюс мост window.nocta (src/android/web/bridge.ts),
 * а главный процесс собирается отдельно (vite.android-node.config.ts) в mobile/www/nodejs.
 */
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { buildDefines } from './build-env'

/** Проверка на компьютере (tests/e2e/android.mjs): вместо плагина Node.js канал через WebSocket. */
const harness = Boolean(process.env.NOCTA_HARNESS)

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  resolve: harness ? { alias: { '@capawesome/capacitor-nodejs': resolve(__dirname, 'tests/e2e/android/nodejs-shim.ts') } } : {},
  base: './',
  define: buildDefines(__dirname),
  plugins: [
    react(),
    {
      name: 'android-bridge',
      // Мост первым импортом main.tsx: window.nocta должен появиться раньше любого модуля интерфейса.
      transform: (code, id) => (id.replace(/\\/g, '/').endsWith('/src/renderer/src/main.tsx') ? `import '../../android/web/bridge'\n${code}` : undefined),
      transformIndexHtml: (html) => (harness ? html.replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>\s*/, '') : html)
    }
  ],
  build: {
    outDir: harness ? process.env.NOCTA_HARNESS! : resolve(__dirname, 'mobile/www'),
    emptyOutDir: false,
    target: 'chrome110',
    rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') }
  }
})
