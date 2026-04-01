import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { app } from 'electron'
import dotenv from 'dotenv'
import {
  normalizeCustomEqualizerPresets,
  normalizeEqualizerGains,
  resolveEqualizerPreset
} from './equalizer-presets'

const DEFAULT_CONFIG = Object.freeze({
  host: '127.0.0.1',
  port: 3000,
  visualizerEnabled: true,
  playerVolume: 70,
  equalizerPresetId: 'flat',
  equalizerCustomPresets: Object.freeze([]),
  favoriteStationFrequencies: Object.freeze([]),
  recentStationFrequencies: Object.freeze([])
})

function getConfigFilePath() {
  return path.join(app.getPath('userData'), 'radio-config.json')
}

function normalizeHost(value) {
  let host = typeof value === 'string' ? value.trim() : ''

  if (!host) {
    return DEFAULT_CONFIG.host
  }

  if (/^https?:\/\//i.test(host)) {
    try {
      const parsedUrl = new URL(host)
      host = parsedUrl.hostname || host
    } catch {
      return DEFAULT_CONFIG.host
    }
  }

  host = host.replace(/^\/+|\/+$/g, '')
  return host || DEFAULT_CONFIG.host
}

function normalizePort(value) {
  const port = Number.parseInt(String(value ?? ''), 10)

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return DEFAULT_CONFIG.port
  }

  return port
}

function normalizeVisualizerEnabled(value) {
  if (typeof value === 'boolean') {
    return value
  }

  const normalized = String(value ?? '')
    .trim()
    .toLowerCase()

  if (!normalized) {
    return DEFAULT_CONFIG.visualizerEnabled
  }

  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on'
}

function normalizePlayerVolume(value) {
  const volume = Number.parseInt(String(value ?? ''), 10)

  if (!Number.isInteger(volume) || volume < 0 || volume > 100) {
    return DEFAULT_CONFIG.playerVolume
  }

  return volume
}

function normalizeStationFrequencyList(value) {
  const source = Array.isArray(value) ? value : []
  const uniqueFrequencies = new Set()

  for (const entry of source) {
    const normalized = String(entry ?? '').trim()

    if (normalized) {
      uniqueFrequencies.add(normalized)
    }
  }

  return [...uniqueFrequencies]
}

function normalizeConfig(config) {
  const equalizerCustomPresets = normalizeCustomEqualizerPresets(config?.equalizerCustomPresets)
  const resolvedPreset = resolveEqualizerPreset(config?.equalizerPresetId, equalizerCustomPresets)

  return {
    host: normalizeHost(config?.host),
    port: normalizePort(config?.port),
    visualizerEnabled: normalizeVisualizerEnabled(config?.visualizerEnabled),
    playerVolume: normalizePlayerVolume(config?.playerVolume),
    equalizerPresetId: resolvedPreset.id,
    equalizerCustomPresets,
    favoriteStationFrequencies: normalizeStationFrequencyList(config?.favoriteStationFrequencies),
    recentStationFrequencies: normalizeStationFrequencyList(config?.recentStationFrequencies)
  }
}

async function readCliSeedConfig() {
  const candidatePaths = [
    path.resolve(process.cwd(), '..', 'radio_cli', '.env'),
    path.resolve(process.cwd(), 'radio_cli', '.env')
  ]

  for (const candidatePath of candidatePaths) {
    try {
      const rawEnv = await fs.readFile(candidatePath, 'utf8')
      const parsed = dotenv.parse(rawEnv)
      const equalizerCustomPresets = normalizeCustomEqualizerPresets(
        parsed.RADIO_EQUALIZER_CUSTOM_PRESETS
      )

      return normalizeConfig({
        host: parsed.RADIO_API_HOST,
        port: parsed.RADIO_API_PORT,
        visualizerEnabled: parsed.RADIO_VISUALIZER_ENABLED,
        playerVolume: parsed.RADIO_PLAYER_VOLUME,
        equalizerPresetId: parsed.RADIO_EQUALIZER_PRESET,
        equalizerCustomPresets
      })
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw error
      }
    }
  }

  return { ...DEFAULT_CONFIG }
}

async function loadConfig() {
  try {
    const rawConfig = await fs.readFile(getConfigFilePath(), 'utf8')
    return normalizeConfig(JSON.parse(rawConfig))
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      throw error
    }
  }

  const seededConfig = await readCliSeedConfig()
  await saveConfig(seededConfig)
  return seededConfig
}

async function saveConfig(config) {
  const nextConfig = normalizeConfig(config)
  await fs.mkdir(path.dirname(getConfigFilePath()), { recursive: true })
  await fs.writeFile(getConfigFilePath(), JSON.stringify(nextConfig, null, 2), 'utf8')
  return nextConfig
}

function buildBaseUrl(config) {
  return `http://${normalizeHost(config.host)}:${normalizePort(config.port)}`
}

export {
  DEFAULT_CONFIG,
  buildBaseUrl,
  getConfigFilePath,
  loadConfig,
  normalizeConfig,
  normalizeEqualizerGains,
  normalizeHost,
  normalizePlayerVolume,
  normalizePort,
  normalizeStationFrequencyList,
  normalizeVisualizerEnabled,
  saveConfig
}
