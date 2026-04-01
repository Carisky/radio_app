<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DesktopSnapshot, RadioStation, WindowState } from '../../shared/contracts'
import { EQUALIZER_BANDS } from '../../shared/contracts'
import {
  accentColor,
  fallbackConfig,
  fallbackPlayer,
  fallbackUpdate,
  formatDuration,
  parseTrack,
  progressForStation,
  stationGradient
} from './lib/radio-ui'

const snapshot = ref<DesktopSnapshot | null>(null)
const windowState = ref<WindowState>({ isMaximized: false })
const isLoading = ref(true)
const searchQuery = ref('')
const activeFilter = ref<'all' | 'favorites' | 'direct' | 'transcode'>('all')
const settingsOpen = ref(false)
const equalizerOpen = ref(false)
const settingsHost = ref('')
const settingsPort = ref('3000')
const settingsVisualizer = ref(true)
const customPresetName = ref('')
const editingPresetId = ref<string | null>(null)
const editableGains = ref<number[]>(EQUALIZER_BANDS.map(() => 0))
const snackbar = ref(false)
const snackbarText = ref('')
const snackbarColor = ref<'surface' | 'success' | 'error' | 'warning' | 'info'>('surface')

let stopSnapshotSubscription: (() => void) | null = null
let stopWindowStateSubscription: (() => void) | null = null
const desktop = window.radioApp

const stations = computed(() => snapshot.value?.stations ?? [])
const config = computed(() => snapshot.value?.config ?? fallbackConfig)
const player = computed(() => snapshot.value?.player ?? fallbackPlayer)
const updateState = computed(() => snapshot.value?.update ?? fallbackUpdate)
const equalizerPresets = computed(() => snapshot.value?.equalizerPresets ?? [])
const favoriteSet = computed(() => new Set(config.value.favoriteStationFrequencies))
const currentStation = computed(() => player.value.currentStation)
const visibleStations = computed(() =>
  stations.value.filter((station) => {
    if (activeFilter.value === 'favorites' && !favoriteSet.value.has(station.frequency))
      return false
    if (activeFilter.value === 'direct' && station.streamMode !== 'direct') return false
    if (activeFilter.value === 'transcode' && station.streamMode !== 'transcode') return false

    const query = searchQuery.value.trim().toLowerCase()
    if (!query) return true

    const track = parseTrack(station.nowPlaying?.filename)
    return [station.frequency, station.format, station.streamMode, track.artist, track.title]
      .map((value) => String(value ?? '').toLowerCase())
      .join(' ')
      .includes(query)
  })
)
const featuredStations = computed(() => visibleStations.value.slice(0, 6))
const recentStations = computed(() =>
  config.value.recentStationFrequencies
    .map((frequency) => stations.value.find((station) => station.frequency === frequency))
    .filter((station): station is RadioStation => Boolean(station))
)
const spotlightStation = computed(() => featuredStations.value[0] ?? stations.value[0] ?? null)
const activeCustomPreset = computed(
  () =>
    equalizerPresets.value.find(
      (preset) => preset.id === player.value.equalizerPresetId && !preset.isBuiltIn
    ) ?? null
)
const visualizerBars = computed(() =>
  player.value.spectrumLevels.length
    ? player.value.spectrumLevels.slice(0, 28)
    : EQUALIZER_BANDS.map(() => 0)
)
const updateLabel = computed(() => {
  if (updateState.value.downloaded) return 'Установить update'
  if (updateState.value.downloading)
    return `Загрузка ${Math.round(updateState.value.progressPercent)}%`
  if (updateState.value.available)
    return `Скачать ${updateState.value.availableVersion ?? ''}`.trim()
  if (updateState.value.checking) return 'Проверяю update'
  return 'Проверить update'
})

watch(settingsOpen, (open) => {
  if (!open) return
  settingsHost.value = config.value.host
  settingsPort.value = String(config.value.port)
  settingsVisualizer.value = config.value.visualizerEnabled
})

watch(equalizerOpen, (open) => {
  if (!open) return
  const activePreset =
    equalizerPresets.value.find((preset) => preset.id === player.value.equalizerPresetId) ?? null
  editableGains.value = [...player.value.equalizerGains]
  editingPresetId.value = activePreset && !activePreset.isBuiltIn ? activePreset.id : null
  customPresetName.value =
    activePreset && !activePreset.isBuiltIn
      ? activePreset.name
      : `${player.value.equalizerPresetName} Custom`
})

onMounted(async () => {
  try {
    snapshot.value = await desktop.getSnapshot()
    windowState.value = await desktop.getWindowState()
    stopSnapshotSubscription = desktop.onSnapshot((nextSnapshot) => {
      snapshot.value = nextSnapshot
    })
    stopWindowStateSubscription = desktop.onWindowState((nextState) => {
      windowState.value = nextState
    })
  } catch (error) {
    showMessage(getErrorMessage(error), 'error')
  } finally {
    isLoading.value = false
  }
})

onBeforeUnmount(() => {
  stopSnapshotSubscription?.()
  stopWindowStateSubscription?.()
})

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function showMessage(
  message: string,
  color: 'surface' | 'success' | 'error' | 'warning' | 'info' = 'surface'
): void {
  snackbarText.value = message
  snackbarColor.value = color
  snackbar.value = true
}

function isFavorite(station: RadioStation): boolean {
  return favoriteSet.value.has(station.frequency)
}

async function runAction(
  action: () => Promise<unknown>,
  message?: string,
  color: 'success' | 'info' | 'warning' = 'success'
): Promise<void> {
  try {
    await action()
    if (message) showMessage(message, color)
  } catch (error) {
    showMessage(getErrorMessage(error), 'error')
  }
}

async function handleUpdateAction(): Promise<void> {
  if (updateState.value.downloaded) {
    await runAction(() => desktop.quitAndInstallUpdate(), 'Перезапуск для установки', 'info')
    return
  }

  if (updateState.value.available) {
    await runAction(() => desktop.downloadUpdate(), 'Начал загрузку обновления', 'info')
    return
  }

  await runAction(() => desktop.checkForUpdates(), 'Проверка обновлений запущена', 'info')
}

async function saveSettings(): Promise<void> {
  await runAction(
    () =>
      desktop.saveSettings({
        host: settingsHost.value,
        port: Number.parseInt(settingsPort.value, 10),
        visualizerEnabled: settingsVisualizer.value
      }),
    'Настройки сохранены'
  )
}

async function saveCustomPreset(): Promise<void> {
  await runAction(
    () =>
      desktop.saveCustomEqualizerPreset({
        presetId: editingPresetId.value,
        name: customPresetName.value,
        gains: editableGains.value
      }),
    editingPresetId.value ? 'Пресет обновлён' : 'Пресет сохранён'
  )
}
</script>

<template>
  <v-app class="app-shell">
    <div v-if="isLoading" class="loading">
      <v-progress-circular indeterminate color="primary" size="54" />
      <span>Подключаюсь к radio_api...</span>
    </div>

    <div v-else class="layout">
      <aside class="rail">
        <div class="brand">RP</div>
        <v-btn icon="mdi-home-variant" class="rail-btn rail-btn--active" />
        <v-btn icon="mdi-heart" class="rail-btn" @click="activeFilter = 'favorites'" />
        <v-btn icon="mdi-tune-vertical-variant" class="rail-btn" @click="equalizerOpen = true" />
        <v-btn icon="mdi-cog-outline" class="rail-btn" @click="settingsOpen = true" />
        <button
          v-for="station in stations.slice(0, 6)"
          :key="station.frequency"
          class="rail-cover"
          :style="{ backgroundImage: stationGradient(station.frequency) }"
          @click="desktop.playStation(station.frequency)"
        >
          {{ station.frequency }}
        </button>
      </aside>

      <header class="topbar">
        <div class="topbar-main">
          <div class="search-box">
            <v-icon icon="mdi-magnify" size="18" />
            <v-text-field
              v-model="searchQuery"
              bg-color="transparent"
              class="search-input"
              flat
              hide-details
              placeholder="Что хочешь включить?"
              variant="plain"
            />
          </div>

          <v-chip
            class="status-chip"
            :color="snapshot?.health.ok ? 'success' : 'error'"
            size="small"
          >
            {{ config.host }}:{{ config.port }}
          </v-chip>

          <v-btn class="update-btn" color="surface-variant" @click="handleUpdateAction">
            <v-icon icon="mdi-update" class="mr-2" size="18" />
            {{ updateLabel }}
          </v-btn>
        </div>

        <div class="window-controls">
          <button class="window-btn" @click="desktop.minimizeWindow()">
            <v-icon icon="mdi-window-minimize" size="14" />
          </button>
          <button class="window-btn" @click="desktop.toggleMaximizeWindow()">
            <v-icon
              :icon="windowState.isMaximized ? 'mdi-window-restore' : 'mdi-checkbox-blank-outline'"
              size="14"
            />
          </button>
          <button class="window-btn window-btn--danger" @click="desktop.closeWindow()">
            <v-icon icon="mdi-close" size="16" />
          </button>
        </div>
      </header>

      <main class="content">
        <div class="filters">
          <v-chip-group v-model="activeFilter" mandatory selected-class="chip-selected">
            <v-chip value="all">Все</v-chip>
            <v-chip value="favorites">Любимые</v-chip>
            <v-chip value="direct">Direct</v-chip>
            <v-chip value="transcode">Transcode</v-chip>
          </v-chip-group>
          <span class="muted">{{ snapshot?.health.stationCount ?? 0 }} станций в эфире</span>
        </div>

        <section class="hero-grid">
          <v-card
            v-for="station in featuredStations"
            :key="station.frequency"
            class="station-card"
            :style="{ '--accent': accentColor(station.frequency) }"
          >
            <div
              class="station-card__cover"
              :style="{ backgroundImage: stationGradient(station.frequency) }"
            >
              {{ station.frequency }}
            </div>
            <div class="station-card__copy">
              <div class="eyebrow">{{ station.frequency }} FM · {{ station.streamMode }}</div>
              <div class="title">{{ parseTrack(station.nowPlaying?.filename).title }}</div>
              <div class="muted">{{ parseTrack(station.nowPlaying?.filename).artist }}</div>
            </div>
            <div class="station-card__actions">
              <v-btn
                :icon="isFavorite(station) ? 'mdi-heart' : 'mdi-heart-outline'"
                class="glass-btn"
                @click="desktop.toggleFavorite(station.frequency)"
              />
              <v-btn
                icon="mdi-play"
                color="primary"
                @click="desktop.playStation(station.frequency)"
              />
            </div>
          </v-card>
        </section>

        <section v-if="spotlightStation" class="spotlight">
          <v-card class="spotlight-main">
            <div
              class="spotlight-cover"
              :style="{ backgroundImage: stationGradient(spotlightStation.frequency) }"
            >
              {{ spotlightStation.frequency }}
            </div>
            <div class="spotlight-copy">
              <span class="eyebrow">Новый релиз исполнителя</span>
              <h2>{{ parseTrack(spotlightStation.nowPlaying?.filename).artist }}</h2>
              <p>{{ parseTrack(spotlightStation.nowPlaying?.filename).title }}</p>
              <div class="spotlight-actions">
                <v-btn
                  color="primary"
                  prepend-icon="mdi-play"
                  @click="desktop.playStation(spotlightStation.frequency)"
                  >Включить</v-btn
                >
                <v-btn
                  variant="tonal"
                  prepend-icon="mdi-heart"
                  @click="desktop.toggleFavorite(spotlightStation.frequency)"
                  >Избранное</v-btn
                >
              </div>
            </div>
          </v-card>

          <div class="recent-list">
            <div class="section-head">
              <div>
                <span class="eyebrow">Недавно слушал</span>
                <h3>Быстрый возврат</h3>
              </div>
              <v-btn variant="text" @click="desktop.refreshStations()">Refresh</v-btn>
            </div>

            <v-card
              v-for="station in recentStations.length ? recentStations : stations.slice(0, 4)"
              :key="station.frequency"
              class="recent-card"
              @click="desktop.playStation(station.frequency)"
            >
              <div
                class="recent-cover"
                :style="{ backgroundImage: stationGradient(station.frequency) }"
              />
              <div>
                <div class="recent-title">{{ parseTrack(station.nowPlaying?.filename).title }}</div>
                <div class="muted">
                  {{ station.frequency }} FM · {{ station.format?.toUpperCase() }}
                </div>
              </div>
            </v-card>
          </div>
        </section>
      </main>

      <footer class="player">
        <div class="player-current">
          <div
            class="player-cover"
            :style="{ backgroundImage: stationGradient(currentStation?.frequency ?? '52.1') }"
          />
          <div>
            <div class="title">{{ parseTrack(currentStation?.nowPlaying?.filename).title }}</div>
            <div class="muted">{{ parseTrack(currentStation?.nowPlaying?.filename).artist }}</div>
          </div>
        </div>

        <div class="player-center">
          <div class="transport">
            <v-btn icon="mdi-skip-previous" class="glass-btn" @click="desktop.playRelative(-1)" />
            <v-btn
              :icon="player.isPlaying ? 'mdi-stop' : 'mdi-play'"
              class="play-btn"
              @click="
                player.isPlaying
                  ? desktop.stopPlayback()
                  : currentStation && desktop.playStation(currentStation.frequency)
              "
            />
            <v-btn icon="mdi-skip-next" class="glass-btn" @click="desktop.playRelative(1)" />
            <v-btn
              :icon="player.visualizerEnabled ? 'mdi-chart-bar' : 'mdi-chart-bar-stacked'"
              class="glass-btn"
              @click="desktop.setVisualizerEnabled(!player.visualizerEnabled)"
            />
          </div>

          <div class="progress">
            <span>{{ formatDuration(currentStation?.nowPlaying?.elapsedSeconds ?? null) }}</span>
            <v-progress-linear
              color="primary"
              height="6"
              :model-value="progressForStation(currentStation)"
              rounded
            />
            <span>{{
              formatDuration(
                (currentStation?.nowPlaying?.elapsedSeconds ?? 0) +
                  (currentStation?.nowPlaying?.remainingSeconds ?? 0)
              )
            }}</span>
          </div>
        </div>

        <div class="player-side">
          <div class="spectrum">
            <span
              v-for="(bar, index) in visualizerBars"
              :key="index"
              class="spectrum-bar"
              :style="{ height: `${Math.max(8, Math.round(bar * 100))}%` }"
            />
          </div>
          <div class="volume">
            <v-icon icon="mdi-volume-high" size="18" />
            <v-slider
              :max="100"
              :min="0"
              :model-value="player.volume"
              color="secondary"
              hide-details
              @update:model-value="(value) => desktop.setPlayerVolume(Number(value))"
            />
          </div>
        </div>
      </footer>
    </div>

    <v-dialog v-model="settingsOpen" max-width="560">
      <v-card class="dialog-card">
        <v-card-title>Подключение и релизы</v-card-title>
        <v-card-text class="dialog-grid">
          <v-text-field
            v-model="settingsHost"
            label="Host / IP"
            prepend-inner-icon="mdi-lan-connect"
          />
          <v-text-field
            v-model="settingsPort"
            label="Port"
            prepend-inner-icon="mdi-numeric"
            type="number"
          />
          <v-switch
            v-model="settingsVisualizer"
            label="Visualizer"
            color="secondary"
            hide-details
            inset
          />
          <v-btn color="primary" variant="tonal" @click="handleUpdateAction">{{
            updateLabel
          }}</v-btn>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="settingsOpen = false">Закрыть</v-btn>
          <v-btn color="primary" @click="saveSettings">Сохранить</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="equalizerOpen" max-width="780">
      <v-card class="dialog-card">
        <v-card-title>Эквалайзер</v-card-title>
        <v-card-text class="dialog-grid">
          <div class="preset-grid">
            <v-btn
              v-for="preset in equalizerPresets"
              :key="preset.id"
              :color="preset.id === player.equalizerPresetId ? 'primary' : 'surface-variant'"
              :variant="preset.id === player.equalizerPresetId ? 'flat' : 'tonal'"
              @click="desktop.setEqualizerPreset(preset.id)"
            >
              {{ preset.name }}
            </v-btn>
          </div>

          <v-text-field v-model="customPresetName" label="Название кастомного пресета" />

          <div class="eq-grid">
            <div v-for="(band, index) in EQUALIZER_BANDS" :key="band.frequency" class="eq-band">
              <span>{{ band.label }}</span>
              <v-slider
                v-model="editableGains[index]"
                direction="vertical"
                :max="12"
                :min="-12"
                step="1"
                thumb-label
                color="primary"
                hide-details
              />
            </div>
          </div>
        </v-card-text>
        <v-card-actions>
          <v-btn
            v-if="activeCustomPreset"
            variant="tonal"
            color="warning"
            @click="desktop.deleteCustomEqualizerPreset(activeCustomPreset.id)"
            >Удалить current</v-btn
          >
          <v-spacer />
          <v-btn variant="text" @click="equalizerOpen = false">Закрыть</v-btn>
          <v-btn color="primary" @click="saveCustomPreset">{{
            editingPresetId ? 'Обновить' : 'Сохранить'
          }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snackbar" :color="snackbarColor" location="top right" timeout="3200">
      {{ snackbarText }}
    </v-snackbar>
  </v-app>
</template>

<style scoped>
.loading,
.layout {
  min-height: 100vh;
}
.loading {
  display: grid;
  place-items: center;
  gap: 18px;
}
.layout {
  display: grid;
  grid-template-columns: 88px 1fr;
  grid-template-rows: 76px 1fr 136px;
}
.rail {
  grid-row: 1 / span 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding: 20px 14px;
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  background: rgba(8, 8, 15, 0.88);
}
.brand,
.rail-cover {
  display: grid;
  place-items: center;
  border-radius: 18px;
  color: #fff;
  font-family: 'Space Grotesk', sans-serif;
  font-weight: 700;
}
.brand {
  width: 56px;
  height: 56px;
  background: linear-gradient(145deg, rgba(124, 92, 255, 0.9), rgba(0, 212, 138, 0.7));
}
.rail-btn {
  background: rgba(255, 255, 255, 0.06);
}
.rail-btn--active {
  background: rgba(255, 255, 255, 0.16);
}
.rail-cover {
  width: 54px;
  height: 54px;
  border: 0;
  cursor: pointer;
  background-size: cover;
  font-size: 11px;
}
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  app-region: drag;
}
.topbar-main,
.window-controls {
  display: flex;
  align-items: center;
  gap: 12px;
  app-region: no-drag;
}
.search-box {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 480px;
  padding: 0 16px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
}
.search-input {
  flex: 1;
}
.status-chip,
.update-btn {
  app-region: no-drag;
}
.window-controls {
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.06);
}
.window-btn {
  display: grid;
  place-items: center;
  width: 40px;
  height: 36px;
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.8);
  cursor: pointer;
}
.window-btn--danger:hover {
  background: #ff5f78;
}
.content {
  overflow: auto;
  padding: 10px 20px 22px;
}
.filters,
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.muted,
.eyebrow {
  color: rgba(255, 255, 255, 0.62);
}
.eyebrow {
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.hero-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  margin-top: 18px;
}
.station-card {
  display: grid;
  grid-template-columns: 92px 1fr auto;
  align-items: center;
  gap: 16px;
  padding: 14px;
  background:
    radial-gradient(
      circle at top left,
      color-mix(in srgb, var(--accent) 28%, transparent),
      transparent 42%
    ),
    linear-gradient(145deg, rgba(52, 46, 82, 0.92), rgba(36, 38, 54, 0.96));
  border: 1px solid rgba(255, 255, 255, 0.06);
}
.station-card__cover,
.spotlight-cover,
.recent-cover,
.player-cover {
  display: grid;
  place-items: center;
  border-radius: 20px;
  background-size: cover;
  color: #fff;
  font-family: 'Space Grotesk', sans-serif;
  font-weight: 700;
}
.station-card__cover {
  height: 84px;
}
.station-card__actions {
  display: flex;
  gap: 10px;
}
.glass-btn {
  background: rgba(255, 255, 255, 0.08);
}
.title,
.recent-title {
  font-size: 18px;
  font-weight: 700;
}
.spotlight {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(320px, 0.8fr);
  gap: 20px;
  margin-top: 26px;
}
.spotlight-main {
  display: grid;
  grid-template-columns: 220px 1fr;
  gap: 20px;
  padding: 20px;
  background: linear-gradient(180deg, rgba(18, 18, 24, 0.98), rgba(13, 13, 19, 0.98));
  border: 1px solid rgba(255, 255, 255, 0.06);
}
.spotlight-cover {
  min-height: 250px;
  font-size: 42px;
}
.spotlight-copy h2 {
  margin: 8px 0 0;
  font-family: 'Space Grotesk', sans-serif;
  font-size: 34px;
}
.spotlight-copy p {
  margin: 10px 0 0;
  color: rgba(255, 255, 255, 0.72);
}
.spotlight-actions {
  display: flex;
  gap: 12px;
  margin-top: 22px;
}
.recent-list {
  display: grid;
  gap: 14px;
}
.recent-card {
  display: grid;
  grid-template-columns: 88px 1fr;
  gap: 14px;
  align-items: center;
  padding: 12px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.06);
  cursor: pointer;
}
.recent-cover {
  height: 88px;
}
.player {
  display: grid;
  grid-template-columns: minmax(280px, 320px) 1fr minmax(240px, 320px);
  gap: 18px;
  align-items: center;
  padding: 16px 20px 20px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  background: rgba(8, 8, 14, 0.96);
}
.player-current,
.player-side {
  display: flex;
  align-items: center;
  gap: 14px;
}
.player-cover {
  width: 68px;
  height: 68px;
}
.transport {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
}
.play-btn {
  background: linear-gradient(145deg, rgba(124, 92, 255, 0.96), rgba(0, 212, 138, 0.82));
}
.progress {
  display: grid;
  grid-template-columns: 44px 1fr 44px;
  gap: 12px;
  align-items: center;
  margin-top: 12px;
  color: rgba(255, 255, 255, 0.62);
}
.spectrum {
  display: flex;
  align-items: end;
  gap: 4px;
  width: 140px;
  height: 40px;
}
.spectrum-bar {
  width: 4px;
  min-height: 8px;
  border-radius: 999px;
  background: linear-gradient(180deg, #7c5cff, rgba(255, 255, 255, 0.12));
}
.volume {
  display: grid;
  grid-template-columns: 20px 1fr;
  gap: 8px;
  align-items: center;
  width: 150px;
}
.dialog-card {
  background: linear-gradient(180deg, rgba(17, 17, 25, 1), rgba(13, 13, 20, 1));
  border: 1px solid rgba(255, 255, 255, 0.06);
}
.dialog-grid {
  display: grid;
  gap: 18px;
}
.preset-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.eq-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 14px;
}
.eq-band {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 14px 8px;
  border-radius: 20px;
  background: rgba(255, 255, 255, 0.04);
}
@media (max-width: 1360px) {
  .hero-grid,
  .spotlight {
    grid-template-columns: 1fr;
  }
  .player {
    grid-template-columns: 1fr;
  }
  .player-side {
    justify-content: space-between;
  }
}
@media (max-width: 1120px) {
  .search-box {
    min-width: 0;
    width: 100%;
  }
  .topbar {
    flex-direction: column;
    align-items: stretch;
  }
  .hero-grid {
    grid-template-columns: 1fr;
  }
  .station-card,
  .spotlight-main {
    grid-template-columns: 1fr;
  }
  .eq-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
