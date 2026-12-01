// Рисует иконку приложения без внешних зависимостей: полумесяц и точка на тёмном фоне.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const SIZES = [16, 24, 32, 48, 64, 128, 256]
/** Для аватарок: Discord принимает картинку 1024x1024 и сам обрезает её в круг. */
const LOGO_SIZE = 1024

const smooth = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function render(size, { square = false, zoom = 1, clear = false } = {}) {
  const px = Buffer.alloc(size * size * 4)
  const aa = 1.2 / size
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // zoom > 1 уменьшает рисунок к центру: передний слой адаптивной иконки Android обрезается по краям.
      const u = ((x + 0.5) / size - 0.5) * zoom + 0.5
      const v = ((y + 0.5) / size - 0.5) * zoom + 0.5

      const qx = Math.abs(u - 0.5) - 0.5 + 0.22
      const qy = Math.abs(v - 0.5) - 0.5 + 0.22
      const box = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 0.22
      const shape = square ? 1 : 1 - smooth(-aa, aa, box)

      const disc = Math.hypot(u - 0.47, v - 0.53) - 0.29
      const cut = Math.hypot(u - 0.62, v - 0.4) - 0.235
      const moon = (1 - smooth(-aa, aa, disc)) * smooth(-aa, aa, cut)
      const dot = 1 - smooth(-aa, aa, Math.hypot(u - 0.72, v - 0.3) - 0.075)

      const t = v
      let r = 22 - 8 * t
      let g = 22 - 8 * t
      let b = 28 - 8 * t
      r += (245 - r) * moon
      g += (245 - g) * moon
      b += (247 - b) * moon
      r += (168 - r) * dot
      g += (85 - g) * dot
      b += (247 - b) * dot

      const i = (y * size + x) * 4
      px[i] = r
      px[i + 1] = g
      px[i + 2] = b
      px[i + 3] = clear ? Math.max(moon, dot) * 255 : shape * 255
    }
  }
  return px
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function png(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const rows = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function ico(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const entries = Buffer.alloc(16 * images.length)
  let offset = 6 + entries.length
  images.forEach(({ size, data }, i) => {
    const at = i * 16
    entries[at] = size === 256 ? 0 : size
    entries[at + 1] = size === 256 ? 0 : size
    entries.writeUInt16LE(1, at + 4)
    entries.writeUInt16LE(32, at + 6)
    entries.writeUInt32LE(data.length, at + 8)
    entries.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, entries, ...images.map((i) => i.data)])
}

/** Заставка на время распаковки установщика: тот же полумесяц на тёмном фоне, 24-битный BMP. */
function splash(width, height) {
  const size = 150
  const icon = render(size)
  const rowSize = Math.ceil((width * 3) / 4) * 4
  const data = Buffer.alloc(rowSize * height)
  const left = (width - size) >> 1
  const top = (height - size) >> 1
  for (let y = 0; y < height; y++) {
    const row = (height - 1 - y) * rowSize
    for (let x = 0; x < width; x++) {
      let [r, g, b] = [8, 8, 10]
      const ix = x - left
      const iy = y - top
      if (ix >= 0 && iy >= 0 && ix < size && iy < size) {
        const i = (iy * size + ix) * 4
        const a = icon[i + 3] / 255
        r += (icon[i] - r) * a
        g += (icon[i + 1] - g) * a
        b += (icon[i + 2] - b) * a
      }
      data[row + x * 3] = b
      data[row + x * 3 + 1] = g
      data[row + x * 3 + 2] = r
    }
  }
  const header = Buffer.alloc(54)
  header.write('BM', 0)
  header.writeUInt32LE(54 + data.length, 2)
  header.writeUInt32LE(54, 10)
  header.writeUInt32LE(40, 14)
  header.writeInt32LE(width, 18)
  header.writeInt32LE(height, 22)
  header.writeUInt16LE(1, 26)
  header.writeUInt16LE(24, 28)
  header.writeUInt32LE(data.length, 34)
  return Buffer.concat([header, data])
}

mkdirSync('resources', { recursive: true })
mkdirSync('build', { recursive: true })
const images = SIZES.map((size) => ({ size, data: png(size, render(size)) }))
writeFileSync('resources/icon.png', images[images.length - 1].data)
writeFileSync('build/icon.ico', ico(images))
writeFileSync('build/splash.bmp', splash(420, 260))
writeFileSync('nocta-logo.png', png(LOGO_SIZE, render(LOGO_SIZE, { square: true })))
console.log('resources/icon.png, build/icon.ico, build/splash.bmp, nocta-logo.png')

/** Иконки и заставка Android, если проект Capacitor уже создан (npx cap add android). */
const RES = 'mobile/android/app/src/main/res'
if (existsSync(RES)) {
  const DENSITY = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
  for (const [name, k] of Object.entries(DENSITY)) {
    const dir = `${RES}/mipmap-${name}`
    writeFileSync(`${dir}/ic_launcher.png`, png(48 * k, render(48 * k)))
    writeFileSync(`${dir}/ic_launcher_round.png`, png(48 * k, render(48 * k)))
    writeFileSync(`${dir}/ic_launcher_foreground.png`, png(108 * k, render(108 * k, { square: true, zoom: 1.5, clear: true })))
  }
  writeFileSync(
    `${RES}/values/ic_launcher_background.xml`,
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#121216</color>
</resources>
`
  )
  // Заставка: тот же полумесяц посередине тёмного экрана, размеры берём у файлов Capacitor.
  for (const dir of readdirSync(RES).filter((d) => d.startsWith('drawable'))) {
    const file = `${RES}/${dir}/splash.png`
    if (!existsSync(file)) continue
    const head = readFileSync(file)
    const w = head.readUInt32BE(16)
    const h = head.readUInt32BE(20)
    writeFileSync(file, splashPng(w, h))
  }
  console.log('иконки и заставка Android')
}

function splashPng(width, height) {
  const size = Math.round(Math.min(width, height) * 0.28)
  const icon = render(size)
  const px = Buffer.alloc(width * height * 4)
  const left = (width - size) >> 1
  const top = (height - size) >> 1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let [r, g, b] = [8, 8, 10]
      const ix = x - left
      const iy = y - top
      if (ix >= 0 && iy >= 0 && ix < size && iy < size) {
        const i = (iy * size + ix) * 4
        const a = icon[i + 3] / 255
        r += (icon[i] - r) * a
        g += (icon[i + 1] - g) * a
        b += (icon[i + 2] - b) * a
      }
      const o = (y * width + x) * 4
      px[o] = r
      px[o + 1] = g
      px[o + 2] = b
      px[o + 3] = 255
    }
  }
  return pngRect(width, height, px)
}

function pngRect(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const rows = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}
