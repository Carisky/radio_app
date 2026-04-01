import { EventEmitter } from 'node:events'
import { app } from 'electron'
import type { ProgressInfo, UpdateDownloadedEvent, UpdateInfo } from 'electron-updater'
import { autoUpdater } from 'electron-updater'
import type { UpdateSnapshot } from '../shared/contracts'

function normalizeReleaseNotes(value: UpdateInfo['releaseNotes']): string[] {
  if (typeof value === 'string') {
    return value
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .filter(Boolean)
  }

  if (Array.isArray(value)) {
    return value
      .flatMap((entry) => String(entry.note ?? '').split(/\r?\n/))
      .map((entry) => entry.trim())
      .filter(Boolean)
  }

  return []
}

export class AppUpdaterService extends EventEmitter {
  private state: UpdateSnapshot = {
    checking: false,
    available: false,
    downloaded: false,
    downloading: false,
    progressPercent: 0,
    errorMessage: null,
    currentVersion: app.getVersion(),
    availableVersion: null,
    releaseName: null,
    releaseNotes: [],
    lastCheckedAt: null
  }

  constructor() {
    super()

    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.forceDevUpdateConfig = true

    autoUpdater.on('checking-for-update', () => {
      this.state = {
        ...this.state,
        checking: true,
        downloading: false,
        errorMessage: null
      }
      this.emitChange()
    })

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      this.state = {
        ...this.state,
        checking: false,
        available: true,
        downloaded: false,
        downloading: false,
        progressPercent: 0,
        errorMessage: null,
        availableVersion: info.version,
        releaseName: info.releaseName ?? info.version,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes),
        lastCheckedAt: Date.now()
      }
      this.emitChange()
    })

    autoUpdater.on('update-not-available', () => {
      this.state = {
        ...this.state,
        checking: false,
        available: false,
        downloaded: false,
        downloading: false,
        progressPercent: 0,
        errorMessage: null,
        availableVersion: null,
        releaseName: null,
        releaseNotes: [],
        lastCheckedAt: Date.now()
      }
      this.emitChange()
    })

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      this.state = {
        ...this.state,
        checking: false,
        downloading: true,
        progressPercent: progress.percent
      }
      this.emitChange()
    })

    autoUpdater.on('update-downloaded', (info: UpdateDownloadedEvent) => {
      this.state = {
        ...this.state,
        checking: false,
        available: true,
        downloaded: true,
        downloading: false,
        progressPercent: 100,
        availableVersion: info.version,
        releaseName: info.releaseName ?? info.version,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes),
        lastCheckedAt: Date.now()
      }
      this.emitChange()
    })

    autoUpdater.on('error', (error: Error) => {
      this.state = {
        ...this.state,
        checking: false,
        downloading: false,
        errorMessage: error.message
      }
      this.emitChange()
    })
  }

  getSnapshot(): UpdateSnapshot {
    return { ...this.state }
  }

  async checkForUpdates(): Promise<void> {
    await autoUpdater.checkForUpdates()
  }

  async downloadUpdate(): Promise<void> {
    await autoUpdater.downloadUpdate()
  }

  quitAndInstallUpdate(): void {
    autoUpdater.quitAndInstall(false, true)
  }

  private emitChange(): void {
    this.emit('change', this.getSnapshot())
  }
}
