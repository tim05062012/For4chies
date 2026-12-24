# Android testing notes

The Android APK was validated on an Android 14 (API 34) x86_64 emulator with 12 GB RAM and no audio device.
WebView debugging is enabled in **debug** builds (`MainActivity`), which makes the React UI scriptable through
Chrome DevTools Protocol on `webview_devtools_remote_<pid>`.

## Emulator setup used

```powershell
# AVD mm_api34: hw.ramSize=12G, vm.heapSize=512M (HTDemucs ONNX peaks around 2.4 GB)
emulator -avd mm_api34 -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -memory 12288 -cores 8

adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.for4chies.mobile/.MainActivity

# WebView CDP forwarding (debug builds only)
adb shell "cat /proc/net/unix | grep webview_devtools_remote"
adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
# http://127.0.0.1:9222/json lists the WebView page; drive it via raw CDP (Runtime.evaluate).
```

To import without the system picker in debug builds, push a file into the app sandbox and call the debug-only
`For4chiesNative.debugImportPath` plugin method:

```powershell
adb push tests/tmp/e2e-synthetic.wav /data/local/tmp/e2e.wav
adb shell run-as com.for4chies.mobile cp /data/local/tmp/e2e.wav files/e2e.wav
```

The system picker itself (`Intent.ACTION_OPEN_DOCUMENT`) was tested with `adb shell input tap` on DocumentsUI:
Show roots → Downloads → audio file.

## Physical phone findings (Samsung Galaxy S20 Ultra, SM-N985F)

- Device: SM-N985F, Android 13, arm64-v8a, 8 GB RAM, package `com.for4chies.mobile`.
- **Crash during stem separation (fixed in 1.0.3):** ONNX Runtime's `ALL_OPT` with ConstantFolding
  materialized huge constant subgraphs while creating the HTDemucs session — native heap/PSS grew to ~4.0 GB and
  Android LMK killed the process (`reason=3 (LOW_MEMORY)`). The fix keeps `ALL_OPT` and only disables
  ConstantFolding (`optimization.disable_specified_optimizers = ConstantFolding`), calls `System.gc()` before
  `createSession`, and logs PSS at every stage (`F4CDemucs` tag).
- Debug build with the fix processed a real track (song `5a1120690ff0`) end to end: **28/28 HTDemucs chunks**,
  session creation PSS ~625 MB, inference PSS ~2.0–2.2 GB, all four stems written, job finished with
  `status=ready`. No crash / no LMK kill.
- Interrupted jobs surviving an app kill are now marked with a clear error message instead of staying
  "processing" forever.

## Verified scenarios

1. **Synthetic 8 s track (120 BPM, C–G–Am–F)** — real picker import, Demucs ONNX download (~157 MiB), separation,
   chords `C G Am F`, key C, instrumental detection, playback, chords/lyrics panes, export WAV (mix) and stems ZIP
   to `Download/For4chies`.
2. **30 s TTS vocal mix** — Whisper Base download (141 MiB), whisper.cpp JNI transcription (16 segments, 15 lines),
   12.3 s transcription time on the emulator.
3. **Chris Freeman — You Could Have Had Me (2:29, MP3)** — full pipeline on device: 144 BPM, key A, 78 chords,
   33 lyric lines; separation 26 chunks ≈ 73 s, Whisper Base ≈ 31.5 s, model load ≈ 16 s. UI checks: playback clock,
   SoundTouch worklet active, transposition A→A# / key A→A#, active lyric line highlighting, WAV mix 26 MB +
   stems ZIP 65 MB exported to Downloads.
4. **Settings & updater** — mobile copy/sizes, GitHub latest-release check (`not-available` for current version,
   `available`/`downloading`/`downloaded` for a newer release).
5. **Full auto-update E2E (1.0.1 → 1.0.2)** — installed 1.0.1 checks GitHub, UI progresses
   `Проверка → Загрузка обновления · N% → Обновление v1.0.2 готово`; «Перезапустить и обновить» opens the system
   package installer (`PackageInstallerActivity`), `Update` installs 1.0.2 (versionCode 10002) over 1.0.1, and the
   updated app launches with the existing library, models and downloads intact. A second check reports
   «У вас последняя версия».

   The CI `android` job runs on Node.js 24 (`@capacitor/cli` 9 requires >= 24; Node 22 makes `cap sync` exit with
   `[fatal]` while Gradle keeps building an APK without web assets) and verifies the APK contains
   `assets/capacitor.plugins.json`, `assets/public/index.html`, the JS bundle and the whisper/ONNX native libs.

   Note: Capacitor's `BridgeWebViewClient.onPageStarted` calls `bridge.reset()`, which clears native plugin event
   listeners; on a fast local page load this raced with the first `addListener` in `setupMobileBridge`. The app now
   re-registers the `updaterStatus` listener after startup/on resume and polls `getUpdaterStatus` while a check or
   download is active, so the settings UI always reflects progress.

## Known limitations

- HTDemucs ONNX needs ~625 MB PSS for session creation and ~2.0–2.2 GB PSS during inference. On 4 GB devices
  Android may kill the app (`LOW_MEMORY`); 8+ GB is recommended.
- Chords/tempo on Android use the lightweight For4chies Mobile DSP (chroma + Viterbi, autocorrelation), not
  lv-chordia / Beat This! as on Windows. Export is WAV-only (mix or stems ZIP).
- "Pro" stem separation on Android uses 50% overlap instead of 25% (same memory, ~1.5x chunks / time); the
  desktop-only two-shift averaging is not performed.
- New in 1.0.3 — manually exercised on the Android 14 x86_64 emulator: count-in badge/start timing, "Как в
  Songsterr" sheet (bars/beats/diagrams/active beat), settings persistence for `separation_quality`/`chord_source`,
  and reprocess with `quality=pro` + `chord_source=other` (logcat:
  `quality=pro overlap=171990 chunks=3`, analysis `chord_source=other`, chords C–G–Am–F). On the physical
  Galaxy S20 Ultra only the 1.0.3 debug crash fix / full separation was re-run; the new UI toggles were not
  re-run there after the phone disconnected.
