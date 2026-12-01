/**
 * Сборка APK для Android. Запускать после `npm run android:sync` (или просто `npm run android`).
 *
 * CMake и Ninja из NDK не переносят кириллицу в пути («Рабочий стол»), поэтому Gradle запускается
 * через ASCII-ссылку (junction) на папку проекта. Файлы остаются на месте, ссылка только другое имя.
 * Готовый файл копируется в dist/Nocta-<версия>.apk.
 *
 * Нужны JDK 21 и Android SDK с platforms/android-36, build-tools/36.0.0, ndk/27.0.12077973, cmake/3.22.1
 * (путь берётся из ANDROID_HOME, иначе %LOCALAPPDATA%\Android\Sdk).
 * Аргумент --release собирает подписанную версию ключом из %USERPROFILE%\.nocta (создаётся при первой сборке).
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const release = process.argv.includes('--release')
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version

const sdk = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk')
const javaHome = process.env.JAVA_HOME_21 || ['C:/Program Files/Java/jdk-21', 'C:/Program Files/Eclipse Adoptium/jdk-21'].find((p) => fs.existsSync(p)) || process.env.JAVA_HOME
if (!fs.existsSync(path.join(sdk, 'platforms', 'android-36'))) throw new Error(`Нет Android SDK с android-36 в ${sdk}`)
if (!javaHome) throw new Error('Нужен JDK 21: укажите JAVA_HOME_21')

// Ссылка без кириллицы. Если она уже есть и ведёт сюда же, используем её.
const link = path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'NoctaBuild')
const target = fs.existsSync(link) ? fs.realpathSync(link) : null
if (target && path.resolve(target) !== root) fs.rmSync(link, { recursive: false, force: true })
if (!fs.existsSync(link)) fs.symlinkSync(root, link, 'junction')

const android = path.join(link, 'mobile', 'android')
fs.writeFileSync(path.join(root, 'mobile/android/local.properties'), `sdk.dir=${sdk.replace(/\\/g, '/')}\n`)

const env = { ...process.env, JAVA_HOME: javaHome, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk }
const gradle = ['/c', path.join(android, 'gradlew.bat'), '--no-daemon', '--console=plain']

if (release) {
  const dir = path.join(os.homedir(), '.nocta')
  const store = path.join(dir, 'nocta-release.jks')
  const passFile = path.join(dir, 'nocta-release.pass')
  if (!fs.existsSync(store)) {
    fs.mkdirSync(dir, { recursive: true })
    const pass = randomBytes(18).toString('base64url')
    fs.writeFileSync(passFile, pass, { mode: 0o600 })
    execFileSync(path.join(javaHome, 'bin', 'keytool.exe'), [
      '-genkeypair', '-keystore', store, '-alias', 'nocta', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '10000',
      '-storepass', pass, '-keypass', pass, '-dname', 'CN=Nocta'
    ], { stdio: 'inherit' })
    console.log(`Создан ключ подписи ${store}. Сохраните его: без него не выйдет обновить установленную программу.`)
  }
  const pass = fs.readFileSync(passFile, 'utf8').trim()
  execFileSync('cmd.exe', [...gradle, 'assembleRelease',
    `-Pandroid.injected.signing.store.file=${store}`,
    `-Pandroid.injected.signing.store.password=${pass}`,
    '-Pandroid.injected.signing.key.alias=nocta',
    `-Pandroid.injected.signing.key.password=${pass}`
  ], { cwd: android, env, stdio: 'inherit' })
} else {
  execFileSync('cmd.exe', [...gradle, 'assembleDebug'], { cwd: android, env, stdio: 'inherit' })
}

const kind = release ? 'release' : 'debug'
const built = path.join(root, 'mobile/android/app/build/outputs/apk', kind)
fs.mkdirSync(path.join(root, 'dist'), { recursive: true })
// arm64-v8a: основной файл для телефона; armeabi-v7a для старых, x86_64 для эмулятора.
for (const [abi, suffix] of [['arm64-v8a', ''], ['armeabi-v7a', '-armv7'], ['x86_64', '-x86_64']]) {
  const apk = path.join(built, `app-${abi}-${kind}.apk`)
  if (!fs.existsSync(apk)) continue
  const out = path.join(root, 'dist', `Nocta-${version}${suffix}${release ? '' : '-debug'}.apk`)
  fs.copyFileSync(apk, out)
  console.log(`${out} (${(fs.statSync(out).size / 1024 / 1024).toFixed(1)} МБ)`)
}
