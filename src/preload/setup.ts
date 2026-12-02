import { contextBridge, ipcRenderer } from 'electron'
import type { SetupApi, SetupProgress } from '../shared/setup'

async function call<T>(name: string, ...args: unknown[]): Promise<T> {
  const res = await ipcRenderer.invoke(`setup:${name}`, ...args)
  if (!res.ok) throw new Error(res.error)
  return res.value as T
}

const api: SetupApi = {
  info: () => call('info'),
  chooseDir: (current) => call('chooseDir', current),
  setTheme: (theme) => call('setTheme', theme),
  install: (options) => call('install', options),
  uninstall: (removeData, targetDir) => call('uninstall', removeData, targetDir),
  finish: (launch) => call('finish', launch),
  close: () => ipcRenderer.send('setup:close'),
  minimize: () => ipcRenderer.send('setup:minimize'),
  onProgress: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, progress: SetupProgress) => cb(progress)
    ipcRenderer.on('setup:progress', handler)
    return () => ipcRenderer.removeListener('setup:progress', handler)
  }
}

contextBridge.exposeInMainWorld('noctaSetup', api)
