import { ElectronAPI } from '@electron-toolkit/preload'
import type { RadioDesktopApi } from '../shared/contracts'

declare global {
  interface Window {
    electron: ElectronAPI
    radioApp: RadioDesktopApi
  }
}
