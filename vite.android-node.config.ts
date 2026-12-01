/** Главный процесс Nocta для nodejs-mobile (Node 18): один файл, electron заменён на src/android/node/electron.ts. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { buildDefines } from './build-env'

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'))

export default defineConfig({
  plugins: [
    {
      name: 'nodejs-package',
      // Плагин nodejs-mobile запускает то, что указано в main этого файла.
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'package.json', source: JSON.stringify({ name: 'nocta-node', version: pkg.version, main: 'main.js' }) })
      }
    }
  ],
  define: { __NOCTA_VERSION__: JSON.stringify(pkg.version), ...buildDefines(__dirname) },
  resolve: { alias: { electron: resolve(__dirname, 'src/android/node/electron.ts') } },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: resolve(__dirname, 'src/android/node/main.ts'),
    outDir: resolve(__dirname, 'mobile/www/nodejs'),
    emptyOutDir: true,
    target: 'node18',
    minify: true,
    rollupOptions: {
      // bridge встроен в nodejs-mobile, а ускорители ws необязательны.
      external: ['bridge', 'bufferutil', 'utf-8-validate'],
      output: { format: 'cjs', entryFileNames: 'main.js', codeSplitting: false }
    }
  }
})
