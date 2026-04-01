import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type {
  DesktopSnapshot,
  RadioDesktopApi,
  SaveCustomPresetInput,
  SaveSettingsInput,
  WindowState
} from '../shared/contracts'

const radioApi: RadioDesktopApi = {
  getSnapshot: () => ipcRenderer.invoke('radio:getSnapshot'),
  refreshStations: () => ipcRenderer.invoke('radio:refreshStations'),
  playStation: (frequency: string) => ipcRenderer.invoke('radio:playStation', frequency),
  playRelative: (offset: number) => ipcRenderer.invoke('radio:playRelative', offset),
  stopPlayback: () => ipcRenderer.invoke('radio:stopPlayback'),
  retryPlayback: () => ipcRenderer.invoke('radio:retryPlayback'),
  setPlayerVolume: (volume: number) => ipcRenderer.invoke('radio:setPlayerVolume', volume),
  toggleFavorite: (frequency: string) => ipcRenderer.invoke('radio:toggleFavorite', frequency),
  saveSettings: (input: SaveSettingsInput) => ipcRenderer.invoke('radio:saveSettings', input),
  setVisualizerEnabled: (enabled: boolean) =>
    ipcRenderer.invoke('radio:setVisualizerEnabled', enabled),
  setEqualizerPreset: (presetId: string) =>
    ipcRenderer.invoke('radio:setEqualizerPreset', presetId),
  saveCustomEqualizerPreset: (input: SaveCustomPresetInput) =>
    ipcRenderer.invoke('radio:saveCustomEqualizerPreset', input),
  deleteCustomEqualizerPreset: (presetId: string) =>
    ipcRenderer.invoke('radio:deleteCustomEqualizerPreset', presetId),
  checkForUpdates: () => ipcRenderer.invoke('radio:checkForUpdates'),
  downloadUpdate: () => ipcRenderer.invoke('radio:downloadUpdate'),
  quitAndInstallUpdate: () => ipcRenderer.invoke('radio:quitAndInstallUpdate'),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggleMaximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  getWindowState: () => ipcRenderer.invoke('window:getState'),
  onSnapshot: (listener: (snapshot: DesktopSnapshot) => void) => {
    const subscription = (_event: Electron.IpcRendererEvent, snapshot: DesktopSnapshot): void => {
      listener(snapshot)
    }

    ipcRenderer.on('radio:snapshot', subscription)

    return () => {
      ipcRenderer.removeListener('radio:snapshot', subscription)
    }
  },
  onWindowState: (listener: (state: WindowState) => void) => {
    const subscription = (_event: Electron.IpcRendererEvent, state: WindowState): void => {
      listener(state)
    }

    ipcRenderer.on('window:state', subscription)

    return () => {
      ipcRenderer.removeListener('window:state', subscription)
    }
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('radioApp', radioApi)
  } catch (error) {
    console.error(error)
  }
} else {
  const globalWindow = window as typeof window & {
    electron: typeof electronAPI
    radioApp: RadioDesktopApi
  }

  globalWindow.electron = electronAPI
  globalWindow.radioApp = radioApi
}
