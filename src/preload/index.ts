import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import { buildApi } from './api'

const api = buildApi({
  platform: process.platform === 'linux' ? 'linux' : 'windows',
  invoke: (name, args) => ipcRenderer.invoke(`nocta:${name}`, ...args),
  on: (channel, cb) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: unknown) => cb(payload)
    ipcRenderer.on(channel, handler)
    return () => ipcRenderer.removeListener(channel, handler)
  },
  send: (channel, args) => ipcRenderer.send(channel, ...args),
  setZoom: (factor) => webFrame.setZoomFactor(factor),
  clearCache: () => {
    webFrame.clearCache()
    // Окно и главный процесс собирают мусор: окно спит, память нужнее.
    ;(globalThis as { gc?: () => void }).gc?.()
    ipcRenderer.send('window-asleep')
  },
  pathForFile: (file) => webUtils.getPathForFile(file)
})

contextBridge.exposeInMainWorld('nocta', api)
