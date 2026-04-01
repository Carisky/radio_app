const MIN_EQUALIZER_GAIN_DB = -12
const MAX_EQUALIZER_GAIN_DB = 12
const EQUALIZER_BANDS = Object.freeze([
  Object.freeze({ frequency: 31, label: '31 Hz' }),
  Object.freeze({ frequency: 62, label: '62 Hz' }),
  Object.freeze({ frequency: 125, label: '125 Hz' }),
  Object.freeze({ frequency: 250, label: '250 Hz' }),
  Object.freeze({ frequency: 500, label: '500 Hz' }),
  Object.freeze({ frequency: 1000, label: '1 kHz' }),
  Object.freeze({ frequency: 2000, label: '2 kHz' }),
  Object.freeze({ frequency: 4000, label: '4 kHz' }),
  Object.freeze({ frequency: 8000, label: '8 kHz' }),
  Object.freeze({ frequency: 16000, label: '16 kHz' })
])

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

function createFlatEqualizerGains() {
  return EQUALIZER_BANDS.map(() => 0)
}

function normalizeEqualizerGain(value, fallback = 0) {
  const gain = Number.parseFloat(String(value ?? ''))

  if (!Number.isFinite(gain)) {
    return fallback
  }

  return Math.round(clamp(gain, MIN_EQUALIZER_GAIN_DB, MAX_EQUALIZER_GAIN_DB) * 10) / 10
}

function normalizeEqualizerGains(values, fallback = createFlatEqualizerGains()) {
  const source = Array.isArray(values) ? values : []

  return EQUALIZER_BANDS.map((_, index) =>
    normalizeEqualizerGain(source[index], fallback[index] ?? 0)
  )
}

function formatEqualizerGain(value) {
  const gain = normalizeEqualizerGain(value, 0)

  if (Number.isInteger(gain)) {
    return gain > 0 ? `+${gain}` : String(gain)
  }

  const rendered = gain.toFixed(1).replace(/\.0$/, '')
  return gain > 0 ? `+${rendered}` : rendered
}

function sanitizePresetName(value, fallback = 'Custom preset') {
  const name = typeof value === 'string' ? value.trim() : ''
  return name || fallback
}

function createPreset(id, name, gains, isBuiltIn) {
  return Object.freeze({
    id,
    name,
    gains: Object.freeze([...normalizeEqualizerGains(gains)]),
    isBuiltIn
  })
}

const BUILTIN_EQUALIZER_PRESETS = Object.freeze([
  createPreset('flat', 'Flat', createFlatEqualizerGains(), true),
  createPreset('hip-hop', 'Hip-Hop', [5, 4, 3, 1, -1, -2, 1, 2, 3, 4], true),
  createPreset('rock', 'Rock', [4, 3, 1, -1, -2, 0, 1, 3, 4, 5], true),
  createPreset('pop', 'Pop', [0, 2, 4, 3, 1, -1, -1, 1, 2, 3], true),
  createPreset('metal', 'Metal', [5, 4, 2, 0, -2, -1, 1, 3, 5, 4], true)
])

const BUILTIN_PRESET_MAP = new Map(BUILTIN_EQUALIZER_PRESETS.map((preset) => [preset.id, preset]))

function createCustomPresetId(existingPresets) {
  const usedIds = new Set(
    (Array.isArray(existingPresets) ? existingPresets : []).map((preset) => preset.id)
  )
  let counter = Date.now()
  let nextId = `custom-${counter}`

  while (usedIds.has(nextId)) {
    counter += 1
    nextId = `custom-${counter}`
  }

  return nextId
}

function normalizeCustomPreset(entry, index, existingIds) {
  const fallbackName = `Custom ${index + 1}`
  const preset = {
    id: typeof entry?.id === 'string' ? entry.id.trim() : '',
    name: sanitizePresetName(entry?.name, fallbackName),
    gains: normalizeEqualizerGains(entry?.gains),
    isBuiltIn: false
  }

  if (!preset.id || BUILTIN_PRESET_MAP.has(preset.id)) {
    preset.id = `custom-${index + 1}`
  }

  while (existingIds.has(preset.id)) {
    preset.id = `${preset.id}-copy`
  }

  existingIds.add(preset.id)
  return Object.freeze(preset)
}

function normalizeCustomEqualizerPresets(value) {
  const source = Array.isArray(value) ? value : []
  const existingIds = new Set()

  return source.map((entry, index) => normalizeCustomPreset(entry, index, existingIds))
}

function parseCustomEqualizerPresets(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return []
  }

  try {
    const parsed = JSON.parse(value)
    return normalizeCustomEqualizerPresets(parsed)
  } catch {
    return []
  }
}

function serializeCustomEqualizerPresets(presets) {
  const normalized = normalizeCustomEqualizerPresets(presets)
  return JSON.stringify(
    normalized.map((preset) => ({
      id: preset.id,
      name: preset.name,
      gains: preset.gains
    }))
  )
}

function listEqualizerPresets(customPresets = []) {
  return [...BUILTIN_EQUALIZER_PRESETS, ...normalizeCustomEqualizerPresets(customPresets)]
}

function resolveEqualizerPreset(presetId, customPresets = []) {
  const normalizedPresetId = typeof presetId === 'string' ? presetId.trim() : ''

  if (BUILTIN_PRESET_MAP.has(normalizedPresetId)) {
    return BUILTIN_PRESET_MAP.get(normalizedPresetId)
  }

  const normalizedCustomPresets = normalizeCustomEqualizerPresets(customPresets)
  return (
    normalizedCustomPresets.find((preset) => preset.id === normalizedPresetId) ??
    BUILTIN_PRESET_MAP.get('flat')
  )
}

function isCustomEqualizerPresetId(presetId, customPresets = []) {
  const resolvedPreset = resolveEqualizerPreset(presetId, customPresets)
  return !resolvedPreset.isBuiltIn && resolvedPreset.id === presetId
}

function areEqualizerGainsEqual(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
    return false
  }

  for (let index = 0; index < left.length; index += 1) {
    if (normalizeEqualizerGain(left[index], 0) !== normalizeEqualizerGain(right[index], 0)) {
      return false
    }
  }

  return true
}

function parseEqualizerGainInput(value, fallback = createFlatEqualizerGains()) {
  const sourceText = typeof value === 'string' ? value.trim() : ''

  if (!sourceText) {
    return [...normalizeEqualizerGains(fallback)]
  }

  const tokens = sourceText
    .split(/[,\s;]+/)
    .map((token) => token.trim())
    .filter(Boolean)

  if (tokens.length !== EQUALIZER_BANDS.length) {
    throw new Error(`Expected ${EQUALIZER_BANDS.length} band values`)
  }

  return tokens.map((token, index) => {
    const numericValue = Number.parseFloat(token)

    if (!Number.isFinite(numericValue)) {
      throw new Error(`Invalid dB value for band ${EQUALIZER_BANDS[index].label}`)
    }

    return normalizeEqualizerGain(numericValue, fallback[index] ?? 0)
  })
}

function buildEqualizerFilter(gains) {
  const normalizedGains = normalizeEqualizerGains(gains)

  if (normalizedGains.every((gain) => gain === 0)) {
    return null
  }

  return normalizedGains
    .map((gain, index) => {
      const renderedGain = Number.isInteger(gain)
        ? String(gain)
        : gain.toFixed(1).replace(/\.0$/, '')

      return `equalizer=f=${EQUALIZER_BANDS[index].frequency}:t=o:w=1:g=${renderedGain}`
    })
    .join(',')
}

function createCustomEqualizerPreset({ name, gains, customPresets = [] }) {
  const normalizedPresets = normalizeCustomEqualizerPresets(customPresets)
  const nextPreset = {
    id: createCustomPresetId(normalizedPresets),
    name: sanitizePresetName(name, `Custom ${normalizedPresets.length + 1}`),
    gains: normalizeEqualizerGains(gains),
    isBuiltIn: false
  }

  return Object.freeze(nextPreset)
}

export {
  BUILTIN_EQUALIZER_PRESETS,
  EQUALIZER_BANDS,
  MAX_EQUALIZER_GAIN_DB,
  MIN_EQUALIZER_GAIN_DB,
  areEqualizerGainsEqual,
  buildEqualizerFilter,
  createCustomEqualizerPreset,
  createFlatEqualizerGains,
  formatEqualizerGain,
  isCustomEqualizerPresetId,
  listEqualizerPresets,
  normalizeCustomEqualizerPresets,
  normalizeEqualizerGains,
  parseCustomEqualizerPresets,
  parseEqualizerGainInput,
  resolveEqualizerPreset,
  serializeCustomEqualizerPresets
}
