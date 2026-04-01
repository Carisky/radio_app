# Radio Pulse

Desktop-клиент для `radio_api` на `Electron + Vue 3 + Vuetify`.

Что уже реализовано:

- подключение к твоему `radio_api` и автоподхват настроек из соседнего `radio_cli/.env` при первом запуске;
- desktop UI в стиле тёмного streaming-app shell;
- воспроизведение станций через `ffmpeg-static` + `ffplay-static`;
- live visualizer, volume control, presets и кастомный equalizer;
- избранное и список недавно слушавшихся станций;
- in-app проверка обновлений через `electron-updater`;
- готовая Windows-сборка через `electron-builder`.

## Development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
npm run build:win
```

После `npm run build:win` в `dist/` будут:

- `radio-pulse-<version>-setup.exe`
- `radio-pulse-<version>-setup.exe.blockmap`
- `latest.yml`

Именно эти файлы нужны для remote updates.

## Auto Updates

Сейчас приложение настроено на generic update provider:

- билд-конфиг: [electron-builder.yml](./electron-builder.yml)
- dev-конфиг для локальной проверки: [dev-app-update.yml](./dev-app-update.yml)

Перед реальным релизом поменяй URL:

```yml
publish:
  provider: generic
  url: https://updates.example.com/radio-pulse
```

Дальше выкладываешь содержимое `dist/` в эту директорию на сервере/CDN. Приложение будет искать `latest.yml` по этому URL и скачивать новый installer автоматически.

## Notes

- конфиг приложения хранится в `app.getPath('userData')/radio-config.json`;
- при первом старте app пытается импортировать host/port/equalizer из `../radio_cli/.env`;
- если хочешь переключиться с generic-хостинга на GitHub Releases или S3, меняется только секция `publish` в `electron-builder.yml`.
