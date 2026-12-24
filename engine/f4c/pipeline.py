"""End-to-end song processing pipeline and job handler."""

from __future__ import annotations

import gc
import shutil
import traceback
from pathlib import Path
from typing import Optional

from . import analysis, lyrics, separator
from .config import AppConfig, STEM_ORDER
from .jobs import JobManager, JobReporter
from .store import SongStore
from .util import now_ts


class Pipeline:
    def __init__(self, cfg: AppConfig, store: SongStore):
        self.cfg = cfg
        self.store = store
        self.jobs = JobManager(self._handle)

    # ---------- public API ----------
    def submit_process(self, song_id: str, options: Optional[dict] = None) -> dict:
        if self.jobs.has_active_job(song_id):
            raise RuntimeError("Этот трек уже обрабатывается")
        settings = self.store.get_settings()
        src_quality = (options or {}).get("separation_quality") or settings.get("separation_quality", "standard")
        if src_quality not in ("standard", "pro"):
            src_quality = "standard"
        src_part = (options or {}).get("chord_source") or settings.get("chord_source", "mix")
        if src_part not in ("mix", "other", "bass", "vocals"):
            src_part = "mix"
        opts = {
            "lyrics": bool(options.get("lyrics", settings.get("auto_lyrics", True)))
            if options is not None and "lyrics" in options else settings.get("auto_lyrics", True),
            "whisper_model": (options or {}).get("whisper_model") or settings.get("whisper_model", "small"),
            "language": (options or {}).get("language") or settings.get("lyrics_language", "auto"),
            "separation_quality": src_quality,
            "chord_source": src_part,
        }
        self.store.update_fields(song_id, status="processing", error=None)
        return self.jobs.submit(song_id, "process", opts)

    def submit_lyrics(self, song_id: str, model: Optional[str] = None,
                      language: Optional[str] = None) -> dict:
        if self.jobs.has_active_job(song_id):
            raise RuntimeError("Этот трек уже обрабатывается")
        settings = self.store.get_settings()
        opts = {
            "whisper_model": model or settings.get("whisper_model", "small"),
            "language": language or settings.get("lyrics_language", "auto"),
        }
        return self.jobs.submit(song_id, "lyrics", opts)

    # ---------- worker ----------
    def _handle(self, job: dict, reporter: JobReporter) -> None:
        kind = job.get("kind") or "process"
        if kind == "lyrics":
            self._run_lyrics_job(job, reporter)
        else:
            self._run_process_job(job, reporter)

    def _run_process_job(self, job: dict, reporter: JobReporter) -> None:
        song_id = job["song_id"]
        opts = job.get("options") or {}
        song = self.store.get(song_id)
        if song is None:
            raise RuntimeError("Трек был удалён")
        do_lyrics = bool(opts.get("lyrics", True))
        w_analysis = 0.27 if do_lyrics else 0.34
        w_sep = (1.0 - w_analysis) if not do_lyrics else 0.56
        w_lyrics = 1.0 - w_analysis - w_sep
        base_dir = self.cfg.songs_dir / song_id
        original = base_dir / "original.wav"
        if not original.exists():
            message = "Исходный аудиофайл трека не найден"
            self.store.update_fields(song_id, status="error", error=message)
            raise RuntimeError(message)

        # Reset previous derived data.
        self.store.update(song_id, lambda m: (
            m.update({"status": "processing", "error": None, "warnings": [], "analysis": None,
                      "lyrics": None, "stems": [], "peaks": {}})
        ))
        stems_dir = base_dir / "stems"
        if stems_dir.exists():
            shutil.rmtree(stems_dir, ignore_errors=True)

        quality = opts.get("separation_quality") or "standard"
        if quality not in ("standard", "pro"):
            quality = "standard"
        chord_source = opts.get("chord_source") or "mix"
        if chord_source not in ("mix", "other", "bass", "vocals"):
            chord_source = "mix"
        sep_first = chord_source != "mix"
        part_label = {"other": "Гитара и клавиши", "bass": "Бас", "vocals": "Вокал"}.get(chord_source)

        try:
            duration = float(song.get("duration") or 0.0)

            def run_analysis(base: float, weight: float, audio_path: Path, source: str) -> None:
                reporter.check_cancelled()
                label = "Анализ трека: темп, тональность, аккорды" if source == "mix" \
                    else f"Анализ партии «{part_label}»: темп, тональность, аккорды"
                reporter.update(base, "analysis", label, "Запуск анализа…")
                try:
                    def analysis_progress(frac: float, msg: str) -> None:
                        reporter.update(base + weight * frac * 100.0, "analysis", label, msg)
                    result = analysis.analyze(audio_path, duration, self.cfg, analysis_progress, source=source)
                    self.store.update_fields(song_id, analysis=result)
                except Exception as exc:  # noqa: BLE001
                    traceback.print_exc()
                    self.store.add_warning(song_id, f"Не удалось выполнить анализ аккордов и темпа: {exc}")
                reporter.update(base + weight * 100.0, "analysis", "Анализ завершён")

            def run_separation(base: float, weight: float) -> None:
                reporter.check_cancelled()
                sep_label = "Разделение на стемы: вокал, ударные, бас, другое"
                reporter.update(base, "separation", sep_label,
                                "Запуск HTDemucs (профи)…" if quality == "pro" else "Запуск HTDemucs…")
                try:
                    def sep_progress(frac: float, msg: str) -> None:
                        reporter.update(base + weight * frac * 100.0, "separation", sep_label, msg)
                    sep = separator.separate(song_id, self.cfg, sep_progress, quality=quality)
                    self.store.update(song_id, lambda m: m.update({
                        "stems": [s for s in STEM_ORDER if s in sep["stems"]],
                        "peaks": {**(m.get("peaks") or {}), **sep["peaks"]},
                        "stem_stats": sep["stats"],
                    }))
                except Exception as exc:  # noqa: BLE001
                    traceback.print_exc()
                    message = f"Не удалось разделить трек на стемы: {exc}"
                    self.store.update_fields(song_id, status="error", error=message)
                    raise RuntimeError(message) from exc
                gc.collect()

            if sep_first:
                # Chords from a separated part: separate first, then analyse that stem.
                run_separation(0.0, w_sep)
                reporter.update(w_sep * 100.0, "separation", "Стемы готовы")
                part_path = self.cfg.songs_dir / song_id / "stems" / f"{chord_source}.wav"
                if part_path.exists():
                    run_analysis(w_sep * 100.0, w_analysis, part_path, chord_source)
                else:
                    run_analysis(w_sep * 100.0, w_analysis, original, "mix")
            else:
                # Default: mix analysis first, then separation.
                run_analysis(0.0, w_analysis, original, "mix")
                run_separation(w_analysis * 100.0, w_sep)
                reporter.update((w_analysis + w_sep) * 100.0, "separation", "Стемы готовы")

            # ---- 3. Lyrics transcription ---------------------------------
            if do_lyrics:
                reporter.check_cancelled()
                model_size = opts.get("whisper_model") or "small"
                language = opts.get("language") or "auto"
                lyr_base = (w_analysis + w_sep) * 100.0
                reporter.update(lyr_base, "lyrics", "Распознавание текста песни", "Подготовка…")
                try:
                    def lyr_progress(frac: float, msg: str) -> None:
                        reporter.update(lyr_base + w_lyrics * frac * 100.0, "lyrics",
                                        "Распознавание текста песни", msg)
                    result = lyrics.transcribe(song_id, self.cfg, model_size, language, lyr_progress)
                    self.store.update_fields(song_id, lyrics=result)
                except Exception as exc:  # noqa: BLE001
                    traceback.print_exc()
                    self.store.add_warning(song_id, f"Не удалось распознать текст: {exc}")
                reporter.update(100.0, "lyrics", "Обработка текста завершена")

            reporter.check_cancelled()
            self.store.update(song_id, lambda m: m.update({
                "status": "ready", "error": None, "stage": None,
            }))
        except Exception as exc:
            # Preserve a clean error state for any failure not handled above.
            current = self.store.get(song_id)
            if current is not None and current.get("status") == "processing":
                self.store.update_fields(song_id, status="error", error=str(exc))
            raise

    def _run_lyrics_job(self, job: dict, reporter: JobReporter) -> None:
        song_id = job["song_id"]
        opts = job.get("options") or {}
        if self.store.get(song_id) is None:
            raise RuntimeError("Трек был удалён")
        model_size = opts.get("whisper_model") or "small"
        language = opts.get("language") or "auto"

        def prog(frac: float, msg: str) -> None:
            reporter.update(frac * 100.0, "lyrics", "Распознавание текста песни", msg)

        reporter.update(0.0, "lyrics", "Распознавание текста песни", "Подготовка…")
        try:
            result = lyrics.transcribe(song_id, self.cfg, model_size, language, prog)
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc()
            self.store.add_warning(song_id, f"Не удалось распознать текст: {exc}")
            raise RuntimeError(f"Не удалось распознать текст: {exc}") from exc
        self.store.update(song_id, lambda m: m.update({
            "lyrics": result,
            "warnings": [w for w in (m.get("warnings") or [])
                         if not (isinstance(w, str) and ("текст" in w.lower() or "вокал" in w.lower()))],
        }))
        reporter.update(100.0, "lyrics", "Текст готов")
