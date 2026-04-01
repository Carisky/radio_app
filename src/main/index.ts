import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import type { SaveCustomPresetInput, SaveSettingsInput, WindowState } from '../shared/contracts'
import { RadioController } from './radio-controller'

let mainWindow: BrowserWindow | null = null
const controller = new RadioController()
let ipcRegistered = false

function getWindowState(window: BrowserWindow): WindowState {
  return {
    isMaximized: window.isMaximized()
  }
}

function emitWindowState(window: BrowserWindow): void {
  window.webContents.send('window:state', getWindowState(window))
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1540,
    height: 980,
    minWidth: 1180,
    minHeight: 780,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#08080f',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  window.on('ready-to-show', () => {
    window.show()
    emitWindowState(window)
  })

  window.on('maximize', () => emitWindowState(window))
  window.on('unmaximize', () => emitWindowState(window))

  window.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

function registerIpc(window: BrowserWindow): void {
  if (ipcRegistered) {
    return
  }

  ipcRegistered = true
  ipcMain.handle('radio:getSnapshot', () => controller.getSnapshot())
  ipcMain.handle('radio:refreshStations', async () => controller.refreshStations())
  ipcMain.handle('radio:playStation', async (_, frequency: string) =>
    controller.playStation(frequency)
  )
  ipcMain.handle('radio:playRelative', async (_, offset: number) => controller.playRelative(offset))
  ipcMain.handle('radio:stopPlayback', async () => controller.stopPlayback())
  ipcMain.handle('radio:retryPlayback', async () => controller.retryPlayback())
  ipcMain.handle('radio:setPlayerVolume', async (_, volume: number) =>
    controller.setPlayerVolume(volume)
  )
  ipcMain.handle('radio:toggleFavorite', async (_, frequency: string) =>
    controller.toggleFavorite(frequency)
  )
  ipcMain.handle('radio:saveSettings', async (_, input: SaveSettingsInput) =>
    controller.saveSettings(input)
  )
  ipcMain.handle('radio:setVisualizerEnabled', async (_, enabled: boolean) =>
    controller.setVisualizerEnabled(enabled)
  )
  ipcMain.handle('radio:setEqualizerPreset', async (_, presetId: string) =>
    controller.setEqualizerPreset(presetId)
  )
  ipcMain.handle('radio:saveCustomEqualizerPreset', async (_, input: SaveCustomPresetInput) =>
    controller.saveCustomEqualizerPreset(input)
  )
  ipcMain.handle('radio:deleteCustomEqualizerPreset', async (_, presetId: string) =>
    controller.deleteCustomEqualizerPreset(presetId)
  )
  ipcMain.handle('radio:checkForUpdates', async () => controller.checkForUpdates())
  ipcMain.handle('radio:downloadUpdate', async () => controller.downloadUpdate())
  ipcMain.handle('radio:quitAndInstallUpdate', async () => controller.quitAndInstallUpdate())
  ipcMain.handle('window:minimize', async () => window.minimize())
  ipcMain.handle('window:toggleMaximize', async () => {
    if (window.isMaximized()) {
      window.unmaximize()
    } else {
      window.maximize()
    }

    return window.isMaximized()
  })
  ipcMain.handle('window:close', async () => window.close())
  ipcMain.handle('window:getState', async () => getWindowState(window))
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.egork.radio-pulse')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  void controller
    .start()
    .then(() => {
      mainWindow = createWindow()
      registerIpc(mainWindow)

      controller.subscribe((snapshot) => {
        mainWindow?.webContents.send('radio:snapshot', snapshot)
      })
    })
    .catch((error) => {
      console.error('Failed to start Radio Pulse')
      console.error(error)
      app.quit()
    })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow()
      registerIpc(mainWindow)
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  controller.dispose()
})
