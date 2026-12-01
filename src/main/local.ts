import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { mediaUrl } from '../shared/media.ts'
import type { ScanProgress, Track } from '../shared/types'
import { localTrack } from './importers/parsers'
import { trackKey } from './match'
import { JsonFile } from './store'

export const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.webm'])
const CONCURRENCY = 6

interface IndexEntry {
  mtimeMs: number
  track: Track
}

const index = new JsonFile<Record<string, IndexEntry>>('local-index.json')
let entries: Record<string, IndexEntry> = {}
let byKey = new Map<string, Track>()

export function coversDir(): string {
  return path.join(app.getPath('userData'), 'covers')
}

function rebuildLookup(): void {
  byKey = new Map(Object.values(entries).map((e) => [trackKey(e.track), e.track]))
}

export function loadIndex(): void {
  entries = index.read() ?? {}
  rebuildLookup()
}

export function allTracks(): Track[] {
  return Object.values(entries)
    .map((e) => e.track)
    .sort((a, b) => a.artist.localeCompare(b.artist, 'ru') || a.title.localeCompare(b.title, 'ru'))
}

export function findLocal(t: { title: string; artist: string }): Track | undefined {
  return byKey.get(trackKey(t))
}

async function walk(dir: string, out: string[]): Promise<void> {
  let items: fs.Dirent[]
  try {
    items = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const item of items) {
    const full = path.join(dir, item.name)
    if (item.isDirectory()) await walk(full, out)
    else if (item.isFile() && AUDIO_EXTENSIONS.has(path.extname(item.name).toLowerCase())) out.push(full)
  }
}

async function saveCover(data: Uint8Array, format: string): Promise<string> {
  const ext = format.includes('png') ? 'png' : 'jpg'
  const name = `${createHash('sha1').update(data).digest('hex')}.${ext}`
  const file = path.join(coversDir(), name)
  if (!fs.existsSync(file)) {
    await fs.promises.mkdir(coversDir(), { recursive: true })
    await fs.promises.writeFile(file, data)
  }
  return mediaUrl('cover', `/${name}`)
}

export async function readTrack(filePath: string): Promise<Track> {
  const fallback = path.basename(filePath, path.extname(filePath))
  const dash = fallback.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  try {
    const { parseFile } = await import('music-metadata')
    const meta = await parseFile(filePath, { duration: false })
    const { common, format } = meta
    const picture = common.picture?.[0]
    return localTrack(
      filePath,
      common.title || (dash ? dash[2] : fallback),
      common.artist || common.albumartist || (dash ? dash[1] : ''),
      {
        album: common.album,
        durationMs: format.duration ? Math.round(format.duration * 1000) : undefined,
        cover: picture ? await saveCover(picture.data, picture.format) : undefined
      }
    )
  } catch {
    // Файл с битыми тегами всё равно должен попасть в медиатеку и играть.
    return localTrack(filePath, dash ? dash[2] : fallback, dash ? dash[1] : '')
  }
}

export async function scanFolders(folders: string[], onProgress: (p: ScanProgress) => void): Promise<Track[]> {
  onProgress({ phase: 'scanning', done: 0, total: 0 })
  const files: string[] = []
  for (const folder of folders) await walk(folder, files)

  const next: Record<string, IndexEntry> = {}
  let done = 0
  let cursor = 0
  const worker = async () => {
    while (cursor < files.length) {
      const file = files[cursor++]
      try {
        const { mtimeMs } = await fs.promises.stat(file)
        const known = entries[file]
        next[file] = known?.mtimeMs === mtimeMs ? known : { mtimeMs, track: await readTrack(file) }
      } catch {
        // Файл удалили во время сканирования: просто пропускаем.
      }
      done++
      if (done % 10 === 0 || done === files.length) {
        onProgress({ phase: 'scanning', done, total: files.length, current: path.basename(file) })
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  entries = next
  rebuildLookup()
  await index.write(entries)
  onProgress({ phase: 'done', done: files.length, total: files.length })
  return allTracks()
}
