import type {
  PlayerSnapshot,
  RadioConfig,
  RadioStation,
  UpdateSnapshot
} from '../../../shared/contracts'
import { EQUALIZER_BANDS } from '../../../shared/contracts'

export const fallbackConfig: RadioConfig = {
  host: '127.0.0.1',
  port: 3000,
  visualizerEnabled: true,
  playerVolume: 70,
  equalizerPresetId: 'flat',
  equalizerCustomPresets: [],
  favoriteStationFrequencies: [],
  recentStationFrequencies: []
}

export const fallbackPlayer: PlayerSnapshot = {
  currentStation: null,
  isPlaying: false,
  lastError: '',
  spectrumLevels: [],
  spectrumPeaks: [],
  loudness: 0,
  volume: 70,
  visualizerEnabled: true,
  equalizerPresetId: 'flat',
  equalizerPresetName: 'Flat',
  equalizerGains: EQUALIZER_BANDS.map(() => 0)
}

export const fallbackUpdate: UpdateSnapshot = {
  checking: false,
  available: false,
  downloaded: false,
  downloading: false,
  progressPercent: 0,
  errorMessage: null,
  currentVersion: '0.0.0',
  availableVersion: null,
  releaseName: null,
  releaseNotes: [],
  lastCheckedAt: null
}

export function parseTrack(filename?: string | null): { artist: string; title: string } {
  const raw = String(filename ?? '').trim()

  if (!raw) {
    return { artist: 'Radio Pulse', title: 'No track metadata' }
  }

  const cleaned = raw
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/^\d+(?:\.\d+)?\s*[-.]?\s*/, '')
    .trim()
  const [left, right] = cleaned.split(/\s+-\s+/, 2)

  if (right) {
    return { artist: left.trim(), title: right.trim() }
  }

  return { artist: 'On Air', title: cleaned }
}

export function formatDuration(totalSeconds?: number | null): string {
  if (typeof totalSeconds !== 'number' || Number.isNaN(totalSeconds)) {
    return '--:--'
  }

  const rounded = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(rounded / 60)
  const seconds = rounded % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function stationGradient(frequency: string): string {
  const seed = Number.parseFloat(frequency) || 0
  const hueA = Math.round((seed * 11) % 360)
  const hueB = Math.round((hueA + 58) % 360)
  return `linear-gradient(135deg, hsl(${hueA} 88% 58%), hsl(${hueB} 78% 42%))`
}

export function accentColor(frequency: string): string {
  const seed = Number.parseFloat(frequency) || 0
  return `hsl(${Math.round((seed * 17) % 360)} 88% 64%)`
}

export function progressForStation(station: RadioStation | null): number {
  const nowPlaying = station?.nowPlaying

  if (
    !nowPlaying ||
    typeof nowPlaying.elapsedSeconds !== 'number' ||
    typeof nowPlaying.remainingSeconds !== 'number'
  ) {
    return 0
  }

  const totalDuration = nowPlaying.elapsedSeconds + nowPlaying.remainingSeconds
  return totalDuration > 0 ? Math.min(100, (nowPlaying.elapsedSeconds / totalDuration) * 100) : 0
}
