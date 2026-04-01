import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import * as path from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import ffplayModule from 'ffplay-static'
import {
  areEqualizerGainsEqual,
  buildEqualizerFilter,
  createFlatEqualizerGains,
  normalizeCustomEqualizerPresets,
  resolveEqualizerPreset
} from './equalizer-presets'
import { materializePackagedBinary } from './runtime-paths'

const ffplayPath = typeof ffplayModule === 'string' ? ffplayModule : (ffplayModule?.default ?? null)
const DEFAULT_VOLUME = 70
const MAX_VOLUME = 100
const MIN_PCM_SAMPLE = -32768
const MAX_PCM_SAMPLE = 32767
const PLAYBACK_SAMPLE_RATE = 44100
const PLAYBACK_CHANNELS = 2
const ANALYZER_SAMPLE_RATE = 11025
const FFT_SIZE = 512
const FFT_HOP_SIZE = 128
const SPECTRUM_BIN_COUNT = 48
const MIN_SPECTRUM_FREQUENCY = 45
const MIN_SPECTRUM_MAGNITUDE = 0.00035

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

function stopChildProcess(processHandle) {
  if (
    !processHandle ||
    processHandle.killed ||
    processHandle.exitCode !== null ||
    processHandle.signalCode !== null
  ) {
    return
  }

  try {
    processHandle.kill()
  } catch {
    // Ignore teardown races when a process exits while being stopped.
  }
}

function createSpectrumBins() {
  return Array.from({ length: SPECTRUM_BIN_COUNT }, () => 0)
}

function createBitReversalTable(size) {
  const bitCount = Math.log2(size)
  const reversed = new Uint16Array(size)

  for (let value = 0; value < size; value += 1) {
    let current = value
    let next = 0

    for (let bit = 0; bit < bitCount; bit += 1) {
      next = (next << 1) | (current & 1)
      current >>= 1
    }

    reversed[value] = next
  }

  return reversed
}

function createFftWindow(size) {
  const window = new Float64Array(size)

  for (let index = 0; index < size; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1))
  }

  return window
}

function createSpectrumBinRanges() {
  const nyquist = ANALYZER_SAMPLE_RATE / 2
  const ranges = []
  const maxBinIndex = FFT_SIZE / 2 - 1
  const spanFactor = nyquist / MIN_SPECTRUM_FREQUENCY

  for (let index = 0; index < SPECTRUM_BIN_COUNT; index += 1) {
    const startRatio = index / SPECTRUM_BIN_COUNT
    const endRatio = (index + 1) / SPECTRUM_BIN_COUNT
    const startFrequency = MIN_SPECTRUM_FREQUENCY * Math.pow(spanFactor, startRatio)
    const endFrequency = MIN_SPECTRUM_FREQUENCY * Math.pow(spanFactor, endRatio)
    const startBin = clamp(
      Math.floor((startFrequency / ANALYZER_SAMPLE_RATE) * FFT_SIZE),
      1,
      maxBinIndex
    )
    const endBin = clamp(
      Math.ceil((endFrequency / ANALYZER_SAMPLE_RATE) * FFT_SIZE),
      startBin,
      maxBinIndex
    )

    ranges.push({ startBin, endBin })
  }

  return ranges
}

function performFft(real, imag) {
  for (let index = 0; index < FFT_SIZE; index += 1) {
    const reversedIndex = FFT_BIT_REVERSED_INDICES[index]

    if (reversedIndex <= index) {
      continue
    }

    const realValue = real[index]
    const imagValue = imag[index]
    real[index] = real[reversedIndex]
    imag[index] = imag[reversedIndex]
    real[reversedIndex] = realValue
    imag[reversedIndex] = imagValue
  }

  for (let blockSize = 2; blockSize <= FFT_SIZE; blockSize *= 2) {
    const halfBlockSize = blockSize / 2
    const phaseStep = (-2 * Math.PI) / blockSize
    const twiddleStepReal = Math.cos(phaseStep)
    const twiddleStepImag = Math.sin(phaseStep)

    for (let blockStart = 0; blockStart < FFT_SIZE; blockStart += blockSize) {
      let twiddleReal = 1
      let twiddleImag = 0

      for (let pairIndex = 0; pairIndex < halfBlockSize; pairIndex += 1) {
        const evenIndex = blockStart + pairIndex
        const oddIndex = evenIndex + halfBlockSize
        const oddReal = real[oddIndex]
        const oddImag = imag[oddIndex]
        const rotatedReal = twiddleReal * oddReal - twiddleImag * oddImag
        const rotatedImag = twiddleReal * oddImag + twiddleImag * oddReal

        real[oddIndex] = real[evenIndex] - rotatedReal
        imag[oddIndex] = imag[evenIndex] - rotatedImag
        real[evenIndex] += rotatedReal
        imag[evenIndex] += rotatedImag

        const nextTwiddleReal = twiddleReal * twiddleStepReal - twiddleImag * twiddleStepImag
        const nextTwiddleImag = twiddleReal * twiddleStepImag + twiddleImag * twiddleStepReal

        twiddleReal = nextTwiddleReal
        twiddleImag = nextTwiddleImag
      }
    }
  }
}

const FFT_WINDOW = createFftWindow(FFT_SIZE)
const FFT_BIT_REVERSED_INDICES = createBitReversalTable(FFT_SIZE)
const SPECTRUM_BIN_RANGES = createSpectrumBinRanges()

function resolveExecutablePath(sourcePath) {
  if (!sourcePath) {
    return null
  }

  return materializePackagedBinary(sourcePath, path.basename(sourcePath))
}

function buildFfmpegDecodeArgs({
  streamUrl,
  outputChannels,
  outputSampleRate,
  equalizerGains = createFlatEqualizerGains()
}) {
  const args = ['-hide_banner', '-loglevel', 'error', '-fflags', 'nobuffer', '-i', streamUrl, '-vn']
  const equalizerFilter = buildEqualizerFilter(equalizerGains)

  if (equalizerFilter) {
    args.push('-af', equalizerFilter)
  }

  args.push('-ac', String(outputChannels), '-ar', String(outputSampleRate), '-f', 's16le', 'pipe:1')

  return args
}

function buildPlaybackDecoderArgs(streamUrl, equalizerGains) {
  return buildFfmpegDecodeArgs({
    streamUrl,
    outputChannels: PLAYBACK_CHANNELS,
    outputSampleRate: PLAYBACK_SAMPLE_RATE,
    equalizerGains
  })
}

function buildAnalyzerDecoderArgs(streamUrl, equalizerGains) {
  return buildFfmpegDecodeArgs({
    streamUrl,
    outputChannels: 1,
    outputSampleRate: ANALYZER_SAMPLE_RATE,
    equalizerGains
  })
}

class AudioPlayer extends EventEmitter {
  constructor({
    visualizerEnabled = true,
    volume = DEFAULT_VOLUME,
    equalizerPresetId = 'flat',
    equalizerCustomPresets = []
  } = {}) {
    super()
    this.playbackProcess = null
    this.playbackDecoderProcess = null
    this.analyzerProcess = null
    this.currentStation = null
    this.currentStreamUrl = null
    this.volume = clamp(Number.parseInt(String(volume), 10) || DEFAULT_VOLUME, 0, MAX_VOLUME)
    this.playbackGain = this.volume / MAX_VOLUME
    this.visualizerEnabled = Boolean(visualizerEnabled)
    this.lastError = ''
    this.spectrumLevels = createSpectrumBins()
    this.spectrumPeaks = createSpectrumBins()
    this.partialPcmChunk = Buffer.alloc(0)
    this.analysisBuffer = Buffer.alloc(0)
    this.loudness = 0
    this.spectrumGain = 0.01
    this.fftReal = new Float64Array(FFT_SIZE)
    this.fftImag = new Float64Array(FFT_SIZE)
    this.equalizerCustomPresets = []
    this.equalizerPresetId = 'flat'
    this.equalizerPresetName = 'Flat'
    this.equalizerGains = createFlatEqualizerGains()
    this.setEqualizerOptions({
      presetId: equalizerPresetId,
      customPresets: equalizerCustomPresets,
      emitState: false
    })
  }

  getSnapshot() {
    return {
      currentStation: this.currentStation,
      isPlaying: Boolean(this.playbackProcess || this.playbackDecoderProcess),
      lastError: this.lastError,
      spectrumLevels: [...this.spectrumLevels],
      spectrumPeaks: [...this.spectrumPeaks],
      loudness: this.loudness,
      volume: this.volume,
      visualizerEnabled: this.visualizerEnabled,
      equalizerPresetId: this.equalizerPresetId,
      equalizerPresetName: this.equalizerPresetName,
      equalizerGains: [...this.equalizerGains]
    }
  }

  emitState() {
    this.emit('state', this.getSnapshot())
  }

  updateCurrentStation(station) {
    if (!this.currentStation || !station || this.currentStation.frequency !== station.frequency) {
      return
    }

    this.currentStation = station
    this.currentStreamUrl = station.streamUrl
    this.emitState()
  }

  play(station) {
    if (!station || typeof station.streamUrl !== 'string' || !station.streamUrl) {
      throw new Error('Selected station has no stream URL')
    }

    this.currentStation = station
    this.currentStreamUrl = station.streamUrl
    this.lastError = ''
    this.resetMeters()
    this.restartPlaybackProcess()

    if (this.visualizerEnabled) {
      this.restartAnalyzerProcess()
    } else {
      this.stopAnalyzerProcess()
    }

    this.emitState()
  }

  stop() {
    this.stopPlaybackProcess()
    this.stopAnalyzerProcess()
    this.currentStation = null
    this.currentStreamUrl = null
    this.lastError = ''
    this.resetMeters()
    this.emitState()
  }

  setVolume(volume) {
    const nextVolume = clamp(Number.parseInt(String(volume), 10) || DEFAULT_VOLUME, 0, MAX_VOLUME)

    if (nextVolume === this.volume) {
      return
    }

    this.volume = nextVolume
    this.emitState()
  }

  setVisualizerEnabled(enabled) {
    const nextValue = Boolean(enabled)

    if (nextValue === this.visualizerEnabled) {
      return
    }

    this.visualizerEnabled = nextValue

    if (!this.visualizerEnabled) {
      this.stopAnalyzerProcess()
      this.resetMeters()
      this.emitState()
      return
    }

    this.resetMeters()

    if (this.currentStreamUrl) {
      this.restartAnalyzerProcess()
    }

    this.emitState()
  }

  setEqualizerOptions({
    presetId = this.equalizerPresetId,
    customPresets = this.equalizerCustomPresets,
    emitState = true
  } = {}) {
    const nextCustomPresets = normalizeCustomEqualizerPresets(customPresets)
    const nextPreset = resolveEqualizerPreset(presetId, nextCustomPresets)
    const previousPresetSignature = JSON.stringify({
      id: this.equalizerPresetId,
      name: this.equalizerPresetName,
      gains: this.equalizerGains
    })
    const nextPresetSignature = JSON.stringify({
      id: nextPreset.id,
      name: nextPreset.name,
      gains: nextPreset.gains
    })
    const customPresetsChanged =
      JSON.stringify(this.equalizerCustomPresets) !== JSON.stringify(nextCustomPresets)
    const equalizerChanged =
      previousPresetSignature !== nextPresetSignature ||
      !areEqualizerGainsEqual(this.equalizerGains, nextPreset.gains)

    this.equalizerCustomPresets = nextCustomPresets
    this.equalizerPresetId = nextPreset.id
    this.equalizerPresetName = nextPreset.name
    this.equalizerGains = [...nextPreset.gains]

    if (equalizerChanged && (this.playbackProcess || this.playbackDecoderProcess)) {
      this.lastError = ''
      this.resetMeters()
      this.restartPlaybackProcess()

      if (this.visualizerEnabled) {
        this.restartAnalyzerProcess()
      } else {
        this.stopAnalyzerProcess()
      }
    }

    if (emitState && (equalizerChanged || customPresetsChanged)) {
      this.emitState()
    }
  }

  retry() {
    if (!this.currentStation) {
      return
    }

    this.lastError = ''
    this.restartPlaybackProcess()

    if (this.visualizerEnabled) {
      this.restartAnalyzerProcess()
    } else {
      this.stopAnalyzerProcess()
    }

    this.emitState()
  }

  destroy() {
    this.stop()
    this.removeAllListeners()
  }

  resetMeters() {
    this.spectrumLevels = createSpectrumBins()
    this.spectrumPeaks = createSpectrumBins()
    this.partialPcmChunk = Buffer.alloc(0)
    this.analysisBuffer = Buffer.alloc(0)
    this.loudness = 0
    this.spectrumGain = 0.01
    this.emit('meter', this.getSnapshot())
  }

  applyPlaybackVolume(chunk) {
    if (!chunk || chunk.length === 0) {
      return chunk
    }

    const targetGain = this.volume / MAX_VOLUME
    const startGain = this.playbackGain

    if (targetGain === 1 && startGain === 1) {
      return chunk
    }

    const outputChunk = Buffer.allocUnsafe(chunk.length)
    const sampleCount = Math.floor(chunk.length / 2)

    if (sampleCount === 0) {
      this.playbackGain = targetGain
      return chunk
    }

    const gainStep = sampleCount > 1 ? (targetGain - startGain) / (sampleCount - 1) : 0
    let gain = startGain
    let offset = 0

    for (; offset < sampleCount * 2; offset += 2) {
      const nextSample = clamp(
        Math.round(chunk.readInt16LE(offset) * gain),
        MIN_PCM_SAMPLE,
        MAX_PCM_SAMPLE
      )
      outputChunk.writeInt16LE(nextSample, offset)
      gain += gainStep
    }

    if (offset < chunk.length) {
      chunk.copy(outputChunk, offset, offset)
    }

    this.playbackGain = targetGain
    return outputChunk
  }

  restartPlaybackProcess() {
    this.stopPlaybackProcess()

    if (!this.currentStreamUrl) {
      return
    }

    const resolvedFfmpegPath = resolveExecutablePath(ffmpegPath)
    const resolvedFfplayPath = resolveExecutablePath(ffplayPath)

    if (!resolvedFfmpegPath) {
      this.lastError = 'ffmpeg binary is unavailable'
      this.emitState()
      return
    }

    if (!resolvedFfplayPath) {
      this.lastError = 'ffplay binary is unavailable'
      this.emitState()
      return
    }

    let decoderStderrText = ''
    let outputStderrText = ''
    const outputProcess = spawn(
      resolvedFfplayPath,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-nodisp',
        '-autoexit',
        '-f',
        's16le',
        '-ar',
        String(PLAYBACK_SAMPLE_RATE),
        '-ac',
        String(PLAYBACK_CHANNELS),
        '-i',
        'pipe:0'
      ],
      {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true
      }
    )
    const decoderProcess = spawn(
      resolvedFfmpegPath,
      buildPlaybackDecoderArgs(this.currentStreamUrl, this.equalizerGains),
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      }
    )

    this.playbackProcess = outputProcess
    this.playbackDecoderProcess = decoderProcess
    this.playbackGain = this.volume / MAX_VOLUME

    outputProcess.stderr.setEncoding('utf8')
    outputProcess.stderr.on('data', (chunk) => {
      outputStderrText = `${outputStderrText}${chunk}`.trim()
    })

    outputProcess.stdin.on('error', (error) => {
      if (error?.code === 'EPIPE' || this.playbackProcess !== outputProcess) {
        return
      }

      this.lastError = `Playback failed: ${error.message}`
      this.stopPlaybackProcess()
      this.emitState()
    })

    decoderProcess.stdout.on('data', (chunk) => {
      if (
        this.playbackProcess !== outputProcess ||
        this.playbackDecoderProcess !== decoderProcess ||
        !outputProcess.stdin ||
        outputProcess.stdin.destroyed
      ) {
        return
      }

      const outputChunk = this.applyPlaybackVolume(chunk)
      let canContinue = true

      try {
        canContinue = outputProcess.stdin.write(outputChunk)
      } catch (error) {
        if (error?.code === 'EPIPE') {
          return
        }

        this.lastError = `Playback failed: ${error.message}`
        this.stopPlaybackProcess()
        this.emitState()
        return
      }

      if (!canContinue) {
        decoderProcess.stdout.pause()
        outputProcess.stdin.once('drain', () => {
          if (
            this.playbackProcess === outputProcess &&
            this.playbackDecoderProcess === decoderProcess &&
            !decoderProcess.stdout.destroyed
          ) {
            decoderProcess.stdout.resume()
          }
        })
      }
    })

    decoderProcess.stderr.setEncoding('utf8')
    decoderProcess.stderr.on('data', (chunk) => {
      decoderStderrText = `${decoderStderrText}${chunk}`.trim()
    })

    outputProcess.on('error', (error) => {
      if (this.playbackProcess !== outputProcess) {
        return
      }

      this.lastError = `Playback failed: ${error.message}`
      this.stopPlaybackProcess()
      this.emitState()
    })

    outputProcess.on('close', (code, signal) => {
      if (this.playbackProcess !== outputProcess) {
        return
      }

      const reason = outputStderrText || signal || `exit code ${code}`
      this.stopPlaybackProcess()

      if (this.currentStation && code !== 0) {
        this.lastError = `Playback stopped: ${reason}`
      }

      this.emitState()
    })

    decoderProcess.on('error', (error) => {
      if (this.playbackDecoderProcess !== decoderProcess) {
        return
      }

      this.lastError = `Playback failed: ${error.message}`
      this.stopPlaybackProcess()
      this.emitState()
    })

    decoderProcess.on('close', (code, signal) => {
      if (this.playbackDecoderProcess !== decoderProcess) {
        return
      }

      if (this.currentStation && code !== 0 && !this.lastError) {
        const reason = decoderStderrText || signal || `exit code ${code}`
        this.lastError = `Playback stopped: ${reason}`
      }

      if (
        this.playbackProcess === outputProcess &&
        outputProcess.stdin &&
        !outputProcess.stdin.destroyed
      ) {
        outputProcess.stdin.end()
      }
    })
  }

  stopPlaybackProcess() {
    if (!this.playbackProcess && !this.playbackDecoderProcess) {
      return
    }

    const outputProcess = this.playbackProcess
    const decoderProcess = this.playbackDecoderProcess
    this.playbackProcess = null
    this.playbackDecoderProcess = null
    this.playbackGain = this.volume / MAX_VOLUME

    if (outputProcess) {
      outputProcess.removeAllListeners('error')
      outputProcess.removeAllListeners('close')
      outputProcess.stderr.removeAllListeners('data')
    }

    if (decoderProcess) {
      decoderProcess.removeAllListeners('error')
      decoderProcess.removeAllListeners('close')
      decoderProcess.stderr.removeAllListeners('data')

      if (decoderProcess.stdout) {
        decoderProcess.stdout.removeAllListeners('data')
      }
    }

    stopChildProcess(decoderProcess)
    stopChildProcess(outputProcess)
  }

  restartAnalyzerProcess() {
    this.stopAnalyzerProcess()

    if (!this.visualizerEnabled || !this.currentStreamUrl) {
      return
    }

    const resolvedFfmpegPath = resolveExecutablePath(ffmpegPath)

    if (!resolvedFfmpegPath) {
      this.lastError = this.lastError || 'ffmpeg binary is unavailable'
      this.emitState()
      return
    }

    let stderrText = ''
    const processHandle = spawn(
      resolvedFfmpegPath,
      buildAnalyzerDecoderArgs(this.currentStreamUrl, this.equalizerGains),
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      }
    )

    this.analyzerProcess = processHandle

    processHandle.stdout.on('data', (chunk) => {
      this.consumePcmChunk(chunk)
    })

    processHandle.stderr.setEncoding('utf8')
    processHandle.stderr.on('data', (chunk) => {
      stderrText = `${stderrText}${chunk}`.trim()
    })

    processHandle.on('error', (error) => {
      if (this.analyzerProcess !== processHandle) {
        return
      }

      this.analyzerProcess = null
      this.lastError = this.lastError || `Visualizer failed: ${error.message}`
      this.emitState()
    })

    processHandle.on('close', (code, signal) => {
      if (this.analyzerProcess !== processHandle) {
        return
      }

      this.analyzerProcess = null

      if (this.currentStation && code !== 0 && !this.lastError) {
        const reason = stderrText || signal || `exit code ${code}`
        this.lastError = `Visualizer stopped: ${reason}`
      }

      this.emitState()
    })
  }

  stopAnalyzerProcess() {
    if (!this.analyzerProcess) {
      return
    }

    const processHandle = this.analyzerProcess
    this.analyzerProcess = null
    processHandle.removeAllListeners('error')
    processHandle.removeAllListeners('close')
    processHandle.stdout.removeAllListeners('data')

    stopChildProcess(processHandle)
  }

  consumePcmChunk(chunk) {
    if (!chunk || chunk.length === 0) {
      return
    }

    const pcmBuffer =
      this.partialPcmChunk.length > 0 ? Buffer.concat([this.partialPcmChunk, chunk]) : chunk
    const usableLength = pcmBuffer.length - (pcmBuffer.length % 2)

    if (usableLength === 0) {
      this.partialPcmChunk = pcmBuffer
      return
    }

    this.partialPcmChunk =
      usableLength === pcmBuffer.length ? Buffer.alloc(0) : pcmBuffer.subarray(usableLength)

    const nextChunk =
      usableLength === pcmBuffer.length ? pcmBuffer : pcmBuffer.subarray(0, usableLength)

    this.analysisBuffer =
      this.analysisBuffer.length > 0 ? Buffer.concat([this.analysisBuffer, nextChunk]) : nextChunk

    const frameByteSize = FFT_SIZE * 2
    const hopByteSize = FFT_HOP_SIZE * 2

    while (this.analysisBuffer.length >= frameByteSize) {
      this.processSpectrumFrame(this.analysisBuffer.subarray(0, frameByteSize))
      this.analysisBuffer = this.analysisBuffer.subarray(hopByteSize)
    }
  }

  processSpectrumFrame(frameBuffer) {
    const real = this.fftReal
    const imag = this.fftImag
    let sumSquares = 0

    for (let sampleIndex = 0; sampleIndex < FFT_SIZE; sampleIndex += 1) {
      const sample = frameBuffer.readInt16LE(sampleIndex * 2) / 32768
      sumSquares += sample * sample
      real[sampleIndex] = sample * FFT_WINDOW[sampleIndex]
      imag[sampleIndex] = 0
    }

    performFft(real, imag)

    const frameLoudness = clamp(Math.sqrt(sumSquares / FFT_SIZE) * 3.6, 0, 1)
    this.loudness = Math.max(frameLoudness, this.loudness * 0.9)

    const rawLevels = createSpectrumBins()
    let strongestBand = 0

    for (let index = 0; index < SPECTRUM_BIN_RANGES.length; index += 1) {
      const { startBin, endBin } = SPECTRUM_BIN_RANGES[index]
      let peakMagnitude = 0
      let sumMagnitude = 0
      let magnitudeCount = 0

      for (let bin = startBin; bin <= endBin; bin += 1) {
        const realValue = real[bin]
        const imagValue = imag[bin]
        const magnitude = Math.sqrt(realValue * realValue + imagValue * imagValue) / FFT_SIZE

        peakMagnitude = Math.max(peakMagnitude, magnitude)
        sumMagnitude += magnitude
        magnitudeCount += 1
      }

      const averageMagnitude = magnitudeCount > 0 ? sumMagnitude / magnitudeCount : 0
      const blendedMagnitude = peakMagnitude * 0.72 + averageMagnitude * 0.28

      rawLevels[index] = blendedMagnitude
      strongestBand = Math.max(strongestBand, blendedMagnitude)
    }

    if (strongestBand < MIN_SPECTRUM_MAGNITUDE || this.loudness < 0.03) {
      for (let index = 0; index < SPECTRUM_BIN_COUNT; index += 1) {
        this.spectrumLevels[index] *= 0.8
        this.spectrumPeaks[index] *= 0.9
      }

      this.emit('meter', this.getSnapshot())
      return
    }

    this.spectrumGain = Math.max(strongestBand, this.spectrumGain * 0.97, MIN_SPECTRUM_MAGNITUDE)

    for (let index = 0; index < SPECTRUM_BIN_COUNT; index += 1) {
      const normalizedMagnitude = clamp(rawLevels[index] / this.spectrumGain, 0, 1)
      const shapedMagnitude = Math.pow(normalizedMagnitude, 0.78)
      const loudnessScaled = clamp(shapedMagnitude * (0.2 + this.loudness * 0.8), 0, 1)

      this.spectrumLevels[index] = Math.max(loudnessScaled, this.spectrumLevels[index] * 0.84)
      this.spectrumPeaks[index] = Math.max(
        this.spectrumLevels[index],
        this.spectrumPeaks[index] * 0.93
      )
    }

    this.emit('meter', this.getSnapshot())
  }
}

export {
  AudioPlayer,
  DEFAULT_VOLUME,
  MAX_VOLUME,
  buildAnalyzerDecoderArgs,
  buildEqualizerFilter,
  buildPlaybackDecoderArgs
}
