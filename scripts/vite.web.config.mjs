import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'

// Сборка окна как обычного сайта: для оболочки Android (WebView) и будущей веб-версии.
export default {
  root: resolve(import.meta.dirname, '../src/renderer'),
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, '../out/web'),
    emptyOutDir: true,
    rollupOptions: { input: { index: resolve(import.meta.dirname, '../src/renderer/index.html') } }
  }
}
