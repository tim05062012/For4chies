# For4chies

**Бесплатная студия разбора песен для Windows и Android — полноценная альтернатива Moises без подписок, рекламы и облака.**

[![Latest release](https://img.shields.io/github/v/release/tim05062012/For4chies?style=flat-square&color=7c5cff)](https://github.com/tim05062012/For4chies/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-22d3ee?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64%20%C2%B7%20Android%208%2B-5b8cff?style=flat-square)](#установка)
[![Android APK](https://img.shields.io/badge/Android-APK%20%D0%BE%D1%84%D0%BB%D0%B0%D0%B9%D0%BD-34d399?style=flat-square)](https://github.com/tim05062012/For4chies/releases/latest/download/For4chies-Android-1.0.2.apk)
[![100% free](https://img.shields.io/badge/price-0%E2%82%BD%20forever-34d399?style=flat-square)](#почему-это-бесплатно)

For4chies разделяет любой трек на **вокал, ударные, бас и остальные инструменты**, определяет **аккорды, темп, доли и тональность**, распознаёт **текст песни с таймкодами** и даёт удобную студию для игры под минус: mute/solo, громкость, повтор A–B, скорость и транспонирование.

Всё обрабатывается **локально на вашем компьютере**. Никаких аккаунтов, лимитов, платных тарифов и загрузки треков в интернет.

![Библиотека For4chies](docs/screenshots/library.png)

## Возможности

- **Разделение на 4 стема** — нейросеть HTDemucs v4 (Meta Research). Волны всех дорожек синхронизированы с точностью до семпла.
- **Аккорды** — ансамбль из пяти нейросетей lv-chordia (ISMIR 2019) с HMM-декодером. Поддерживаются maj/min, 7-е, sus, dim, slash-аккорды. При транспонировании аккорды и тональность пересчитываются автоматически.
- **Темп и доли** — нейросетевой трекер Beat This! (JKU Linz); дополнительно оценивается тональность по профилям Крамхансля.
- **Текст песни** — faster-whisper (модель Whisper) распознаёт именно дорожку вокала и разбивает текст на строки с таймкодами. Строки подсвечиваются при воспроизведении, по клику происходит переход.
- **Плеер-студия**:
  - синхронное воспроизведение четырёх стемов;
  - `M` — заглушить дорожку, `S` — соло;
  - громкость каждой дорожки и общая громкость;
  - перемотка кликом или перетаскиванием по волне;
  - повтор фрагмента A–B;
  - скорость `0.5×–1.5×` и транспонирование `±6` полутонов **независимо друг от друга** (SoundTouch AudioWorklet);
  - горячие клавиши: `Пробел`, `←`, `→`.
- **Экспорт**:
  - микс из выбранных дорожек с индивидуальными громкостями;
  - отдельные стемы одним ZIP-архивом;
  - форматы WAV (16 бит), FLAC (без потерь) и MP3 320 kbps.
- **Библиотека**: импорт MP3, WAV, FLAC, M4A, OGG, OPUS, AAC, WMA и других форматов через FFmpeg; чтение тегов; поиск; переименование; удаление; drag & drop.
- **Автообновление** через GitHub Releases (`electron-updater`): проверка при запуске и каждые 4 часа, фоновая загрузка, установка после перезапуска.
- **Русский интерфейс** и полностью офлайн-работа после загрузки модели текста.
- **Android APK**: та же студия и офлайн-обработка на телефоне — HTDemucs v4 в ONNX, Whisper через whisper.cpp, мобильный анализ аккордов/темпа, плеер со стемами, экспорт WAV и обновление APK с GitHub. [Подробнее](#android-apk).

## Скриншоты

| Студия: стемы, аккорды, волны | Текст с таймкодами |
| --- | --- |
| ![Студия](docs/screenshots/studio.png) | ![Текст](docs/screenshots/lyrics.png) |

| Обработка трека | Экспорт |
| --- | --- |
| ![Обработка](docs/screenshots/processing.png) | ![Экспорт](docs/screenshots/export.png) |

## Установка

1. Откройте [последний релиз](https://github.com/tim05062012/For4chies/releases/latest).
2. Скачайте `For4chies-Setup-<версия>.exe` и запустите его.
3. Установщик создаст ярлыки на рабочем столе и в меню «Пуск».

> **SmartScreen.** Установщик не подписан платным сертификатом Code Signing, поэтому Windows может показать синее окно «Система защитила ваш компьютер». Нажмите **«Подробнее» → «Выполнить в любом случае»**. Исходный код полностью открыт, а установщик можно пересобрать самостоятельно (см. ниже).

Требования: Windows 10/11 x64, 8 ГБ ОЗУ (рекомендуется 16 ГБ), ~5 ГБ свободного места для приложения, моделей и треков.

### Первый запуск

- В установщик уже входят **HTDemucs v4**, **Beat This!**, **lv-chordia** и **FFmpeg** — разделение, аккорды и темп работают сразу и офлайн.
- Модель распознавания текста **Whisper Small (~484 МБ)** скачивается с Hugging Face один раз при первом распознавании. Прогресс загрузки показывается прямо в приложении. Можно выбрать `Base` (~145 МБ, быстрее) или `Medium` (~1.5 ГБ, качественнее) в настройках.
- Первый трек обрабатывается дольше (модели загружаются в память), последующие — быстрее.

## Android APK

**Скачать:** [`For4chies-Android-1.0.2.apk`](https://github.com/tim05062012/For4chies/releases/latest/download/For4chies-Android-1.0.2.apk) (≈ 43 МБ, Android 8.0+, arm64-v8a для телефонов + x86_64 для эмуляторов).

Это не веб-обёртка и не «компаньон» к ПК: приложение работает **полностью на телефоне**, без интернета после первой загрузки моделей.

| | Android APK | Windows |
| --- | --- | --- |
| Разделение на 4 стема | **HTDemucs v4**, те же веса в формате ONNX (StemSplit), ONNX Runtime Android | HTDemucs v4 (PyTorch) |
| Текст песни | **whisper.cpp** (Base 148 МБ / Small 190 МБ / Medium 539 МБ), модель скачивается при первом распознавании | faster-whisper (Whisper Small и др.) |
| Аккорды и тональность | **For4chies Mobile DSP**: chroma-профили + Viterbi, профили Крамхансля | lv-chordia (ISMIR 2019, 5 моделей + HMM) + профили Крамхансля |
| Темп и доли | **For4chies Mobile DSP**: спектральный поток + автокорреляция | Beat This! (нейросеть) |
| Плеер | 4 стема, Mute/Solo, громкость, перемотка, повтор A–B, темп 0.5–1.5×, транспонирование ±6 (SoundTouch) | то же |
| Экспорт | **WAV**: микс или ZIP со стемами → `Download/For4chies` | WAV / FLAC / MP3 320 kbps |
| Автообновление | проверка последнего GitHub Release и установка нового APK | `electron-updater` + `latest.yml` |

**Что проверено на Android** (эмулятор Android 14, x86_64, без звукового устройства):
- установка APK, запуск, тёмная тема, выбор аудио через системный файловый менеджер;
- полный цикл на реальной песне (Chris Freeman — 2:29): анализ → 4 стема → текст; итог: 144 BPM, тональность A, 78 аккордов, 33 строки текста;
- воспроизведение (часы идут, SoundTouch-worklet активен), переключение панелей «Стемы / Аккорды и текст», транспонирование аккордов и тональности;
- экспорт WAV-микса (26 МБ) и ZIP со стемами (65 МБ) в `Download/For4chies`;
- автообновление целиком: 1.0.1 находит релиз 1.0.2 на GitHub, скачивает APK, показывает прогресс и кнопку «Перезапустить и обновить», системный установщик ставит 1.0.2 поверх старой версии с сохранением треков, моделей и настроек.

**Что важно знать про Android-версию:**
- **Требования:** рекомендуется 8 ГБ ОЗУ и больше. HTDemucs в ONNX требует около 2.3–2.4 ГБ памяти в пике; на 4-ГБ устройстве Android может закрыть приложение во время разделения. На реальных arm64-телефонах библиотеки собраны, но физическое устройство не тестировалось — проверял эмулятор x86_64.
- **Скорость:** на эмуляторе 2,5-минутная песня обработалась примерно за 2,5 минуты (загрузка модели в память ~16 с, разделение 26 фрагментов ~73 с, распознавание текста Base ~32 с).
- **Модели скачиваются при первом использовании:** HTDemucs ONNX (~166 МБ) — при первом разделении, Whisper Base (~148 МБ) — при первом тексте; дальше всё офлайн. Модели не входят в APK, поэтому он весит 42 МБ.
- **Отличия от ПК:** аккорды и темп считает облегчённый мобильный DSP-алгоритм (не lv-chordia/Beat This!), экспорт только в WAV (MP3/FLAC — в следующих версиях). Качество разделения на стемы и текст — то же семейство моделей (Demucs v4 / Whisper).
- **SmartScreen/Android:** APK подписан собственным ключом (не из Google Play), при установке нужно разрешить «Установка неизвестных приложений». Ключ `android/for4chies-release.keystore` лежит в репозитории, чтобы будущие APK ставились как обновления поверх старой версии.

| Библиотека | Стемы | Аккорды | Текст |
| --- | --- | --- | --- |
| ![Android библиотека](docs/screenshots/android-library.png) | ![Android стемы](docs/screenshots/android-stems.png) | ![Android аккорды](docs/screenshots/android-chords.png) | ![Android текст](docs/screenshots/android-lyrics.png) |

| Настройки и модели | Автообновление APK |
| --- | --- |
| ![Android настройки](docs/screenshots/android-settings.png) | ![Android автообновление](docs/screenshots/android-updater.png) |

### Сборка Android APK из исходников

Нужны: Node.js 22+, JDK 21, Android SDK (platform `android-37.0`, build-tools `36.0.0`). Для пересборки нативных библиотек whisper.cpp — Android NDK 30 и CMake из SDK.

```powershell
npm install
# (опционально) пересобрать libwhisper_jni.so + libwhisper/ggml для arm64-v8a и x86_64:
py -3.12 scripts\build_android_native.py

# собрать мобильный веб-интерфейс и синхронизировать его в Capacitor-проект
npm run android:sync

# собрать подписанный release APK (использует android/for4chies-release.keystore, пароль for4chies)
cd android
.\gradlew.bat assembleRelease --no-daemon
# результат: android/app/build/outputs/apk/release/app-release.apk
```

Готовые нативные библиотеки whisper.cpp для `arm64-v8a` и `x86_64` уже лежат в `android/app/src/main/jniLibs/`. Версия Android-приложения берётся из `package.json`.

## Автообновление

For4chies обновляется само:

1. При запуске и каждые 4 часа приложение проверяет `latest.yml` последнего GitHub Release.
2. Если доступна новая версия, установщик и его blockmap скачиваются в фоне; вверху экрана появляется тонкая полоса прогресса.
3. После загрузки появляется кнопка **«Перезапустить и обновить»** (в сайдбаре, в настройках и в верхнем баннере).
4. Установка проходит в тихом режиме, треки и настройки в `%APPDATA%\For4chies` сохраняются.

Релиз собирается и публикуется автоматически через GitHub Actions: **Actions → Release → Run workflow → указать версию** (например, `1.0.1`). Workflow `.github/workflows/release.yml`:

- скачивает открытые веса моделей;
- собирает переносимый Python-движок (CPU PyTorch, все зависимости, FFmpeg, веса);
- собирает установщик NSIS и `latest.yml`/`.blockmap`;
- создаёт GitHub Release с заметками из `docs/release-notes/v<версия>.md` и помечает его `latest`;
- отдельная job `android` собирает подписанный `For4chies-Android-<версия>.apk` и прикрепляет его к тому же релизу.

Android-приложение при каждом запуске проверяет последний GitHub Release: если там есть APK с версией новее установленной, он скачивается в фоне и предлагает установку («Перезапустить и обновить»). Важно: в каждом новом релизе должен быть APK — за это отвечает job `android` в workflow.

## Почему это бесплатно

В For4chies нет серверной части, которую нужно оплачивать: вся тяжёлая работа выполняется на вашем процессоре открытыми моделями. Нет подписок, пробных периодов, ограничений на количество треков, длины песен или качество экспорта. Код распространяется под лицензией MIT.

## Как это работает

```
Аудиофайл
   │  FFmpeg → WAV 44.1 кГц, stereo
   ├─► Анализ (27% времени задачи)
   │      Beat This! → BPM, доли, сильные доли
   │      Chroma CQT + профили Крамхансля → тональность
   │      lv-chordia (5 моделей + HMM) → последовательность аккордов
   ├─► HTDemucs v4 (56%)
   │      original.wav → vocals / drums / bass / other (WAV 16 бит)
   └─► faster-whisper (17%)
          vocals.wav → 16 кГц mono → строки текста с таймкодами
```

- Задачи выполняются в одном фоновом worker'е, прогресс и стадия показываются в UI.
- Если вокал в треке отсутствует (проверяется энергия вокального стема), Whisper не запускается и не «выдумывает» текст.
- Если ансамбль аккордов недоступен, включается резервный алгоритм на шаблонах chroma.
- Движок общается с интерфейсом по локальному HTTP (`127.0.0.1`) со случайным токеном; наружу ничего не открывается.

### Открытые модели и библиотеки

| Компонент | Назначение | Лицензия / источник |
| --- | --- | --- |
| [HTDemucs v4](https://github.com/adefossez/demucs) | Разделение на стемы | MIT, Meta Research |
| [lv-chordia](https://github.com/openmirlab/lv-chordia) (ISMIR 2019, Music X Lab) | Распознавание аккордов | MIT |
| [Beat This!](https://github.com/CPJKU/beat_this) | Темп, доли, сильные доли | MIT, JKU Linz |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) / OpenAI Whisper | Распознавание текста | MIT |
| [SoundTouchJS](https://github.com/cutterbl/SoundTouchJS) | Темп и транспонирование в реальном времени | MPL-2.0 |
| [Electron](https://www.electronjs.org/), [React](https://react.dev/), [Vite](https://vite.dev/) | Десктоп-оболочка и интерфейс | MIT |
| FFmpeg | Декодирование и кодирование аудио | GPL/LGPL (отдельный исполняемый файл) |

## Ограничения и советы

- **Скорость.** На 8–24 ядерном CPU разделение 3–4-минутного трека занимает обычно 1–3 минуты, анализ аккордов — 10–40 секунд, распознавание текста — секунды-десятки секунд. На слабых ноутбуках дольше.
- **Качество текста.** Whisper хорошо работает на чистом вокале и типичных языках, но на плотном миксе, шуме, шёпоте и необычной манере пения возможны неточности. Модель `Medium` заметно точнее, `Base` — быстрее.
- **Аккорды.** На ПК модель lv-chordia обучена на большой выборке поп/рок/джаза и может добавлять проходящие аккорды и обращения (`C/E`, `F/C`). На Android используется более простой DSP-декодер (24 мажорных/минорных аккорда) — он хорошо ловит основную гармонию, но не распознаёт slash-аккорды и экзотические созвучия. Это ориентир для игры, а не нотная запись.
- **Android и память.** HTDemucs ONNX в пике занимает ~2.3–2.4 ГБ, поэтому на устройствах с 4–6 ГБ ОЗУ разделение может не запуститься или система закроет приложение. Для комфортной работы нужен телефон с 8+ ГБ ОЗУ; при нехватке памяти уменьшите число фоновых приложений.
- **Вокал и инструментал.** В редких треках с сильно обработанным вокалом или хором Demucs может оставить часть голоса в дорожке «Другое» — переключите соло на «Другое» или «Вокал», чтобы проверить.
- **Аудиоустройство.** Для воспроизведения нужны подключённые динамики или наушники (хотя бы одно активное устройство вывода в Windows). Если система не даёт открыть вывод звука, приложение покажет понятное сообщение вместо «зависшего» плеера.

## Разработка

### Стек

- **Оболочка (Windows):** Electron 45 + `electron-updater`, preload с `contextIsolation`.
- **Оболочка (Android):** Capacitor 9 (WebView), Java 21, собственный плагин `For4chiesNative`.
- **Интерфейс:** React 19, TypeScript, Vite 8 (два билда: desktop и mobile), lucide-react, шрифты Manrope и Unbounded (локально, без CDN).
- **Аудио в браузере:** HTMLAudioElement / WebView media + Web Audio API + SoundTouch AudioWorklet, canvas-волны.
- **Движок Windows:** Python 3.12, FastAPI, Uvicorn, PyTorch CPU, Demucs, Beat This!, lv-chordia, faster-whisper, FFmpeg.
- **Движок Android:** Java-плагин + ONNX Runtime Android (HTDemucs ONNX), whisper.cpp через JNI/NDK, MediaCodec/MediaExtractor, MediaStore, собственный DSP-анализатор аккордов и темпа.

### Запуск из исходников

Нужны: Node.js 22+, Python 3.12, Git, FFmpeg в `PATH`.

```powershell
git clone https://github.com/tim05062012/For4chies.git
cd For4chies

# 1. Зависимости интерфейса
npm install
# если npm не запустил postinstall Electron:
node node_modules/electron/install.js

# 2. Python-окружение для разработки
py -3.12 -m venv .venv-dev
.venv-dev\Scripts\python -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.16.0
.venv-dev\Scripts\python -m pip install -r scripts\requirements-engine.txt
.venv-dev\Scripts\python -m pip install --no-deps "lv-chordia @ git+https://github.com/openmirlab/lv-chordia.git@91f77c5f829cf5839b7a28af84728153eebd7a53"
.venv-dev\Scripts\python -m pip install pytest

# 3. Веса моделей для движка (HTDemucs + Beat This!)
.venv-dev\Scripts\python scripts\fetch_models.py

# 4. Запуск Vite + Electron (Electron сам стартует локальный движок)
npm run dev
```

Данные разработки хранятся в `.dev-data/`, модельные веса — в `engine/models/`.

### Тесты

```powershell
# Юнит-тесты и интеграционный тест API + полного пайплайна на синтетическом треке
.venv-dev\Scripts\python -m pytest tests\engine -q

# E2E-сценарий в Electron (Playwright): импорт, обработка, студия, экспорт, настройки.
# В первом терминале должен работать Vite:
npm run dev:renderer
# Во втором терминале:
npm run test:e2e
```

E2E-тест сам генерирует синтетический трек (120 BPM, аккорды C–G–Am–F), импортирует его через интерфейс, дожидается разделения на стемы, проверяет аккорды, воспроизведение, mute/solo, темп, транспонирование, повтор A–B, экспорт WAV, настройки, переименование и удаление. Флаг `--disable-audio-output` используется только в тесте, чтобы воспроизведение работало на машинах без активного устройства вывода звука.

### Сборка установщика

```powershell
npm run build:renderer
.venv-dev\Scripts\python scripts\fetch_models.py
py -3.12 scripts\build_engine.py --clean
npx electron-builder --win nsis --publish never
```

> `build_engine.py` использует системный Python 3.12 и сам скачивает переносимый CPython, CPU-PyTorch и FFmpeg в кэш `.engine-cache/`. Повторная сборка после изменения кода движка или интерфейса: `py -3.12 scripts\build_engine.py --app-only`.

Готовый установщик, `latest.yml` и `.blockmap` появятся в `release/`. Скрипт `build_engine.py` собирает автономный движок в `engine-dist/`: переносимый CPython 3.12, CPU-PyTorch, все зависимости, FFmpeg, HTDemucs, Beat This! и собранный интерфейс. Именно эта папка кладётся в ресурсы установщика.

### Структура проекта

```
electron/          main.cjs (движок, окно, автообновление, IPC), preload.cjs
src/               React-интерфейс: библиотека, студия, плеер, панели, модалки
  player.ts        движок воспроизведения (HTMLAudio + SoundTouch worklet)
  api.ts           фасад API (HTTP для Windows, Capacitor-мост для Android)
  api.http.ts      клиент локального HTTP API
  api.mobile.ts    адаптер нативного Android-плагина
  styles.css       десктопная и мобильная (<= 820px) вёрстка
engine/
  server.py        точка входа Python-движка (Windows)
  f4c/             FastAPI, пайплайн, Demucs, анализ, Whisper, экспорт
android/           Capacitor-проект: Java-плагин, движок, jniLibs whisper.cpp, keystore
mobile/native/     JNI-обёртка whisper.cpp + CMakeLists для Android NDK
scripts/           сборка движка и Android-нативных библиотек, модели, иконки, требования
tests/             pytest-тесты движка и Playwright E2E
.github/workflows/ CI и автоматический релиз (Windows + Android APK)
docs/              заметки к релизам, скриншоты ПК и Android
```

## Лицензия

Код For4chies распространяется по лицензии [MIT](LICENSE). Сторонние модели и библиотеки сохраняют собственные лицензии (см. таблицу выше).
