export interface RadioNowPlaying {
  filename?: string
  elapsedSeconds?: number | null
  remainingSeconds?: number | null
}

export interface RadioStation {
  frequency: string
  format?: string
  streamFormat?: string
  streamMode?: string
  trackCount?: number
  loopDurationSeconds?: number | null
  streamUrl: string
  nowPlaying?: RadioNowPlaying | null
}

export interface EqualizerPreset {
  id: string
  name: string
  gains: number[]
  isBuiltIn: boolean
}

export interface RadioConfig {
  host: string
  port: number
  visualizerEnabled: boolean
  playerVolume: number
  equalizerPresetId: string
  equalizerCustomPresets: EqualizerPreset[]
  favoriteStationFrequencies: string[]
  recentStationFrequencies: string[]
}

export interface RadioHealth {
  ok: boolean
  stationCount: number
  uptimeSeconds: number | null
  message: string
}

export interface PlayerSnapshot {
  currentStation: RadioStation | null
  isPlaying: boolean
  lastError: string
  spectrumLevels: number[]
  spectrumPeaks: number[]
  loudness: number
  volume: number
  visualizerEnabled: boolean
  equalizerPresetId: string
  equalizerPresetName: string
  equalizerGains: number[]
}

export interface UpdateSnapshot {
  checking: boolean
  available: boolean
  downloaded: boolean
  downloading: boolean
  progressPercent: number
  errorMessage: string | null
  currentVersion: string
  availableVersion: string | null
  releaseName: string | null
  releaseNotes: string[]
  lastCheckedAt: number | null
}

export interface DesktopSnapshot {
  config: RadioConfig
  health: RadioHealth
  stations: RadioStation[]
  player: PlayerSnapshot
  equalizerPresets: EqualizerPreset[]
  update: UpdateSnapshot
  appVersion: string
  lastStationsRefreshAt: number | null
}

export interface SaveSettingsInput {
  host: string
  port: number
  visualizerEnabled: boolean
}

export interface SaveCustomPresetInput {
  presetId?: string | null
  name: string
  gains: number[]
}

export interface WindowState {
  isMaximized: boolean
}

export interface RadioDesktopApi {
  getSnapshot: () => Promise<DesktopSnapshot>
  refreshStations: () => Promise<void>
  playStation: (frequency: string) => Promise<void>
  playRelative: (offset: number) => Promise<void>
  stopPlayback: () => Promise<void>
  retryPlayback: () => Promise<void>
  setPlayerVolume: (volume: number) => Promise<void>
  toggleFavorite: (frequency: string) => Promise<void>
  saveSettings: (input: SaveSettingsInput) => Promise<void>
  setVisualizerEnabled: (enabled: boolean) => Promise<void>
  setEqualizerPreset: (presetId: string) => Promise<void>
  saveCustomEqualizerPreset: (input: SaveCustomPresetInput) => Promise<void>
  deleteCustomEqualizerPreset: (presetId: string) => Promise<void>
  checkForUpdates: () => Promise<void>
  downloadUpdate: () => Promise<void>
  quitAndInstallUpdate: () => Promise<void>
  minimizeWindow: () => Promise<void>
  toggleMaximizeWindow: () => Promise<boolean>
  closeWindow: () => Promise<void>
  getWindowState: () => Promise<WindowState>
  onSnapshot: (listener: (snapshot: DesktopSnapshot) => void) => () => void
  onWindowState: (listener: (state: WindowState) => void) => () => void
}

export const EQUALIZER_BANDS = [
  { frequency: 31, label: '31 Hz' },
  { frequency: 62, label: '62 Hz' },
  { frequency: 125, label: '125 Hz' },
  { frequency: 250, label: '250 Hz' },
  { frequency: 500, label: '500 Hz' },
  { frequency: 1000, label: '1 kHz' },
  { frequency: 2000, label: '2 kHz' },
  { frequency: 4000, label: '4 kHz' },
  { frequency: 8000, label: '8 kHz' },
  { frequency: 16000, label: '16 kHz' }
] as const
