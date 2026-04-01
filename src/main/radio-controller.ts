import { app } from 'electron'
import type {
  DesktopSnapshot,
  EqualizerPreset,
  PlayerSnapshot,
  RadioConfig,
  RadioHealth,
  RadioStation,
  SaveCustomPresetInput,
  SaveSettingsInput
} from '../shared/contracts'
import { AppUpdaterService } from './app-updater'
import {
  DEFAULT_CONFIG,
  buildBaseUrl,
  loadConfig,
  normalizeStationFrequencyList,
  saveConfig
} from './services/config-store'
import {
  createCustomEqualizerPreset,
  listEqualizerPresets,
  normalizeEqualizerGains
} from './services/equalizer-presets'
import { RadioApiClient } from './services/radio-api'
import { AudioPlayer } from './services/audio-player'

const REFRESH_INTERVAL_MS = 8_000
const RECENT_STATION_LIMIT = 12
const defaultConfig = DEFAULT_CONFIG as unknown as RadioConfig
const buildBaseUrlTyped = buildBaseUrl as (config: RadioConfig) => string
const loadConfigTyped = loadConfig as () => Promise<RadioConfig>
const normalizeStationFrequencyListTyped = normalizeStationFrequencyList as (
  value: unknown
) => string[]
const saveConfigTyped = saveConfig as (config: RadioConfig) => Promise<RadioConfig>
const listEqualizerPresetsTyped = listEqualizerPresets as (
  customPresets?: EqualizerPreset[]
) => EqualizerPreset[]
const normalizeEqualizerGainsTyped = normalizeEqualizerGains as (gains: number[]) => number[]
const createCustomEqualizerPresetTyped = createCustomEqualizerPreset as (input: {
  name: string
  gains: number[]
  customPresets: EqualizerPreset[]
}) => EqualizerPreset
type RadioApiClientTyped = new (getConfig: () => RadioConfig) => {
  getHealth: () => Promise<{
    stationCount?: number
    uptimeSeconds?: number | null
  }>
  getStations: () => Promise<RadioStation[]>
}
type AudioPlayerTyped = new (options?: {
  volume?: number
  visualizerEnabled?: boolean
  equalizerPresetId?: string
  equalizerCustomPresets?: EqualizerPreset[]
}) => {
  on: (event: 'state' | 'meter', listener: () => void) => void
  destroy: () => void
  getSnapshot: () => PlayerSnapshot
  play: (station: RadioStation) => void
  retry: () => void
  setEqualizerOptions: (input: { presetId?: string; customPresets?: EqualizerPreset[] }) => void
  setVisualizerEnabled: (enabled: boolean) => void
  setVolume: (value: number) => void
  stop: () => void
  updateCurrentStation: (station: RadioStation) => void
}
const RadioApiClientCtor = RadioApiClient as RadioApiClientTyped
const AudioPlayerCtor = AudioPlayer as AudioPlayerTyped

const defaultPlayerSnapshot: PlayerSnapshot = {
  currentStation: null,
  isPlaying: false,
  lastError: '',
  spectrumLevels: [],
  spectrumPeaks: [],
  loudness: 0,
  volume: defaultConfig.playerVolume,
  visualizerEnabled: defaultConfig.visualizerEnabled,
  equalizerPresetId: defaultConfig.equalizerPresetId,
  equalizerPresetName: 'Flat',
  equalizerGains: []
}

function matchesFrequency(
  left: string | number | undefined,
  right: string | number | undefined
): boolean {
  return String(left ?? '').trim() === String(right ?? '').trim()
}

export class RadioController {
  private config: RadioConfig = { ...defaultConfig }
  private health: RadioHealth = {
    ok: false,
    stationCount: 0,
    uptimeSeconds: null,
    message: 'Radio API is not connected'
  }
  private stations: RadioStation[] = []
  private lastStationsRefreshAt: number | null = null
  private readonly updater = new AppUpdaterService()
  private apiClient = new RadioApiClientCtor(() => this.config)
  private player: InstanceType<AudioPlayerTyped> | null = null
  private readonly listeners = new Set<(snapshot: DesktopSnapshot) => void>()
  private refreshTimer: NodeJS.Timeout | null = null
  private broadcastTimer: NodeJS.Timeout | null = null
  private started = false

  async start(): Promise<void> {
    if (this.started) {
      return
    }

    this.config = await loadConfigTyped()
    this.apiClient = new RadioApiClientCtor(() => this.config)
    this.player = new AudioPlayerCtor({
      volume: this.config.playerVolume,
      visualizerEnabled: this.config.visualizerEnabled,
      equalizerPresetId: this.config.equalizerPresetId,
      equalizerCustomPresets: this.config.equalizerCustomPresets
    })

    this.player.on('state', () => this.scheduleBroadcast())
    this.player.on('meter', () => this.scheduleBroadcast())
    this.updater.on('change', () => this.scheduleBroadcast())

    await this.refreshRadioState(false)

    this.refreshTimer = setInterval(() => {
      void this.refreshRadioState(true)
    }, REFRESH_INTERVAL_MS)

    this.started = true
    this.scheduleBroadcast(true)
  }

  dispose(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer)
      this.refreshTimer = null
    }

    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer)
      this.broadcastTimer = null
    }

    this.player?.destroy()
    this.player = null
    this.listeners.clear()
    this.started = false
  }

  subscribe(listener: (snapshot: DesktopSnapshot) => void): () => void {
    this.listeners.add(listener)
    listener(this.getSnapshot())

    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot(): DesktopSnapshot {
    return {
      config: this.config,
      health: this.health,
      stations: this.stations,
      player: this.player?.getSnapshot() ?? defaultPlayerSnapshot,
      equalizerPresets: listEqualizerPresetsTyped(this.config.equalizerCustomPresets),
      update: this.updater.getSnapshot(),
      appVersion: app.getVersion(),
      lastStationsRefreshAt: this.lastStationsRefreshAt
    }
  }

  async refreshStations(): Promise<void> {
    await this.refreshRadioState(false)
  }

  async playStation(frequency: string): Promise<void> {
    const station =
      this.stations.find((entry) => matchesFrequency(entry.frequency, frequency)) ??
      (await this.findStationAfterRefresh(frequency))

    if (!station) {
      throw new Error(`Station ${frequency} was not found`)
    }

    this.player?.play(station)
    await this.persistConfig({
      recentStationFrequencies: [
        station.frequency,
        ...this.config.recentStationFrequencies.filter(
          (entry) => !matchesFrequency(entry, station.frequency)
        )
      ].slice(0, RECENT_STATION_LIMIT)
    })
    this.scheduleBroadcast(true)
  }

  async playRelative(offset: number): Promise<void> {
    if (!this.stations.length) {
      await this.refreshRadioState(false)
    }

    if (!this.stations.length) {
      throw new Error('No stations are available yet')
    }

    const currentFrequency = this.player?.getSnapshot().currentStation?.frequency
    const currentIndex = currentFrequency
      ? this.stations.findIndex((entry) => matchesFrequency(entry.frequency, currentFrequency))
      : 0
    const nextIndex =
      currentIndex >= 0 ? (currentIndex + offset + this.stations.length) % this.stations.length : 0

    await this.playStation(this.stations[nextIndex].frequency)
  }

  async stopPlayback(): Promise<void> {
    this.player?.stop()
    this.scheduleBroadcast(true)
  }

  async retryPlayback(): Promise<void> {
    this.player?.retry()
    this.scheduleBroadcast(true)
  }

  async setPlayerVolume(volume: number): Promise<void> {
    this.player?.setVolume(volume)
    await this.persistConfig({
      playerVolume: this.player?.getSnapshot().volume ?? this.config.playerVolume
    })
    this.scheduleBroadcast(true)
  }

  async toggleFavorite(frequency: string): Promise<void> {
    const exists = this.config.favoriteStationFrequencies.some((entry) =>
      matchesFrequency(entry, frequency)
    )
    const favoriteStationFrequencies = exists
      ? this.config.favoriteStationFrequencies.filter(
          (entry) => !matchesFrequency(entry, frequency)
        )
      : [frequency, ...this.config.favoriteStationFrequencies]

    await this.persistConfig({
      favoriteStationFrequencies
    })
    this.scheduleBroadcast(true)
  }

  async saveSettings(input: SaveSettingsInput): Promise<void> {
    const previousBaseUrl = buildBaseUrlTyped(this.config)
    const nextConfig = await this.persistConfig({
      host: input.host,
      port: input.port,
      visualizerEnabled: input.visualizerEnabled
    })

    this.player?.setVisualizerEnabled(nextConfig.visualizerEnabled)
    this.apiClient = new RadioApiClientCtor(() => this.config)

    if (buildBaseUrlTyped(nextConfig) !== previousBaseUrl) {
      this.player?.stop()
    }

    await this.refreshRadioState(false)
  }

  async setVisualizerEnabled(enabled: boolean): Promise<void> {
    this.player?.setVisualizerEnabled(enabled)
    await this.persistConfig({ visualizerEnabled: enabled })
    this.scheduleBroadcast(true)
  }

  async setEqualizerPreset(presetId: string): Promise<void> {
    this.player?.setEqualizerOptions({
      presetId,
      customPresets: this.config.equalizerCustomPresets
    })
    await this.persistConfig({
      equalizerPresetId:
        this.player?.getSnapshot().equalizerPresetId ?? this.config.equalizerPresetId
    })
    this.scheduleBroadcast(true)
  }

  async saveCustomEqualizerPreset(input: SaveCustomPresetInput): Promise<void> {
    const normalizedGains = normalizeEqualizerGainsTyped(input.gains)
    let nextCustomPresets = this.config.equalizerCustomPresets
    let nextPresetId = input.presetId ?? null

    if (nextPresetId) {
      nextCustomPresets = nextCustomPresets.map((preset) =>
        preset.id === nextPresetId
          ? {
              ...preset,
              name: input.name.trim() || preset.name,
              gains: normalizedGains
            }
          : preset
      )
    } else {
      const nextPreset = createCustomEqualizerPresetTyped({
        name: input.name,
        gains: normalizedGains,
        customPresets: nextCustomPresets
      })
      nextCustomPresets = [...nextCustomPresets, nextPreset]
      nextPresetId = nextPreset.id
    }

    this.player?.setEqualizerOptions({
      presetId: nextPresetId ?? this.config.equalizerPresetId,
      customPresets: nextCustomPresets
    })

    await this.persistConfig({
      equalizerPresetId:
        this.player?.getSnapshot().equalizerPresetId ?? this.config.equalizerPresetId,
      equalizerCustomPresets: nextCustomPresets
    })
    this.scheduleBroadcast(true)
  }

  async deleteCustomEqualizerPreset(presetId: string): Promise<void> {
    const nextCustomPresets = this.config.equalizerCustomPresets.filter(
      (preset) => preset.id !== presetId
    )

    this.player?.setEqualizerOptions({
      presetId: 'flat',
      customPresets: nextCustomPresets
    })

    await this.persistConfig({
      equalizerPresetId: 'flat',
      equalizerCustomPresets: nextCustomPresets
    })
    this.scheduleBroadcast(true)
  }

  async checkForUpdates(): Promise<void> {
    await this.updater.checkForUpdates()
  }

  async downloadUpdate(): Promise<void> {
    await this.updater.downloadUpdate()
  }

  quitAndInstallUpdate(): void {
    this.updater.quitAndInstallUpdate()
  }

  private async persistConfig(partial: Partial<RadioConfig>): Promise<RadioConfig> {
    const playerSnapshot = this.player?.getSnapshot()

    this.config = await saveConfigTyped({
      ...this.config,
      ...partial,
      playerVolume: partial.playerVolume ?? playerSnapshot?.volume ?? this.config.playerVolume,
      visualizerEnabled:
        partial.visualizerEnabled ??
        playerSnapshot?.visualizerEnabled ??
        this.config.visualizerEnabled,
      equalizerPresetId:
        partial.equalizerPresetId ??
        playerSnapshot?.equalizerPresetId ??
        this.config.equalizerPresetId,
      favoriteStationFrequencies: normalizeStationFrequencyListTyped(
        partial.favoriteStationFrequencies ?? this.config.favoriteStationFrequencies
      ),
      recentStationFrequencies: normalizeStationFrequencyListTyped(
        partial.recentStationFrequencies ?? this.config.recentStationFrequencies
      ),
      equalizerCustomPresets: partial.equalizerCustomPresets ?? this.config.equalizerCustomPresets
    })

    return this.config
  }

  private async refreshRadioState(silent: boolean): Promise<void> {
    const selectedFrequency = this.player?.getSnapshot().currentStation?.frequency

    const [healthResult, stationsResult] = await Promise.all([
      this.apiClient
        .getHealth()
        .then((value) => ({ ok: true as const, value }))
        .catch((error) => ({ ok: false as const, error })),
      this.apiClient
        .getStations()
        .then((value) => ({ ok: true as const, value }))
        .catch((error) => ({ ok: false as const, error }))
    ])

    if (healthResult.ok) {
      this.health = {
        ok: true,
        stationCount: Number.isInteger(healthResult.value.stationCount)
          ? Number(healthResult.value.stationCount)
          : this.stations.length,
        uptimeSeconds:
          typeof healthResult.value.uptimeSeconds === 'number'
            ? healthResult.value.uptimeSeconds
            : null,
        message: 'Connected'
      }
    }

    if (stationsResult.ok) {
      this.stations = stationsResult.value
      this.lastStationsRefreshAt = Date.now()
      this.health = {
        ok: true,
        stationCount: this.stations.length,
        uptimeSeconds: this.health.uptimeSeconds,
        message: `Loaded ${this.stations.length} station(s)`
      }

      if (selectedFrequency) {
        const refreshedStation =
          this.stations.find((station) => matchesFrequency(station.frequency, selectedFrequency)) ??
          null

        if (refreshedStation) {
          this.player?.updateCurrentStation(refreshedStation)
        }
      }
    } else if (!silent) {
      this.health = {
        ok: false,
        stationCount: this.stations.length,
        uptimeSeconds: null,
        message:
          stationsResult.error instanceof Error
            ? stationsResult.error.message
            : String(stationsResult.error)
      }
    }

    this.scheduleBroadcast(true)
  }

  private async findStationAfterRefresh(frequency: string): Promise<RadioStation | null> {
    await this.refreshRadioState(false)
    return this.stations.find((entry) => matchesFrequency(entry.frequency, frequency)) ?? null
  }

  private scheduleBroadcast(immediate = false): void {
    if (immediate) {
      this.broadcast()
      return
    }

    if (this.broadcastTimer) {
      return
    }

    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null
      this.broadcast()
    }, 60)
  }

  private broadcast(): void {
    const snapshot = this.getSnapshot()

    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }
}
