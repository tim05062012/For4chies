"""File-backed song library and settings storage."""

from __future__ import annotations

import shutil
import threading
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from .config import AppConfig, DEFAULT_SETTINGS, STEM_ORDER, WHISPER_MODELS
from .util import now_ts, read_json, write_json

COVER_COLORS = [
    ["#7c5cff", "#22d3ee"],
    ["#ff5c93", "#ffb84d"],
    ["#22c55e", "#0ea5e9"],
    ["#f97316", "#e11d48"],
    ["#06b6d4", "#8b5cf6"],
    ["#eab308", "#ef4444"],
    ["#3b82f6", "#ec4899"],
    ["#14b8a6", "#84cc16"],
]

SUMMARY_KEYS = [
    "id", "title", "artist", "album", "duration", "status", "created_at",
    "updated_at", "color", "source_ext", "source_size", "error", "warnings",
]


class SongStore:
    def __init__(self, cfg: AppConfig):
        self.cfg = cfg
        self.lock = threading.RLock()
        self._cache: Dict[str, dict] = {}
        self._load_all()

    # ---------- low level ----------
    def song_dir(self, song_id: str) -> Path:
        return self.cfg.songs_dir / song_id

    def meta_path(self, song_id: str) -> Path:
        return self.song_dir(song_id) / "meta.json"

    def _load_all(self) -> None:
        self.cfg.ensure_dirs()
        for d in self.cfg.songs_dir.iterdir():
            if not d.is_dir():
                continue
            meta = read_json(d / "meta.json")
            if isinstance(meta, dict) and meta.get("id"):
                self._cache[meta["id"]] = self._migrate(meta)

    def _migrate(self, meta: dict) -> dict:
        meta.setdefault("warnings", [])
        meta.setdefault("error", None)
        meta.setdefault("stems", [])
        meta.setdefault("analysis", None)
        meta.setdefault("lyrics", None)
        meta.setdefault("peaks", {})
        meta.setdefault("color", COVER_COLORS[0])
        if meta.get("status") in ("processing", "pending", "queued"):
            meta["status"] = "error"
            meta["error"] = "Обработка была прервана при закрытии приложения. Запустите разбор заново."
        return meta

    def _save(self, meta: dict) -> None:
        meta["updated_at"] = now_ts()
        write_json(self.meta_path(meta["id"]), meta)

    # ---------- CRUD ----------
    def create(self, meta: dict) -> dict:
        with self.lock:
            self._cache[meta["id"]] = meta
            self._save(meta)
            return meta

    def get(self, song_id: str) -> Optional[dict]:
        with self.lock:
            meta = self._cache.get(song_id)
            return meta

    def get_copy(self, song_id: str) -> Optional[dict]:
        import copy as _copy
        with self.lock:
            meta = self._cache.get(song_id)
            return _copy.deepcopy(meta) if meta is not None else None

    def update(self, song_id: str, mutator: Callable[[dict], None]) -> Optional[dict]:
        with self.lock:
            meta = self._cache.get(song_id)
            if meta is None:
                return None
            mutator(meta)
            self._save(meta)
            return meta

    def update_fields(self, song_id: str, **fields: Any) -> Optional[dict]:
        def _mut(meta: dict) -> None:
            meta.update(fields)
        return self.update(song_id, _mut)

    def add_warning(self, song_id: str, text: str) -> Optional[dict]:
        def _mut(meta: dict) -> None:
            warnings = meta.setdefault("warnings", [])
            if text not in warnings:
                warnings.append(text)
        return self.update(song_id, _mut)

    def delete(self, song_id: str) -> bool:
        with self.lock:
            meta = self._cache.pop(song_id, None)
            d = self.song_dir(song_id)
            if d.exists():
                shutil.rmtree(d, ignore_errors=True)
            return meta is not None

    def list_songs(self) -> List[dict]:
        with self.lock:
            metas = list(self._cache.values())
        out = []
        for meta in metas:
            out.append(self.summary(meta))
        out.sort(key=lambda s: s.get("created_at") or 0, reverse=True)
        return out

    def summary(self, meta: dict) -> dict:
        stored_color = meta.get("color")
        color = stored_color if isinstance(stored_color, list) and len(stored_color) >= 2 else COVER_COLORS[0]
        s = {
            "id": meta["id"],
            "title": meta.get("title") or "Без названия",
            "artist": meta.get("artist") or "Неизвестный исполнитель",
            "album": meta.get("album") or "",
            "duration": meta.get("duration") or 0.0,
            "status": meta.get("status") or "ready",
            "created_at": meta.get("created_at") or 0,
            "updated_at": meta.get("updated_at") or 0,
            "color": color,
            "source_ext": meta.get("source_ext") or "",
            "source_size": meta.get("source_size") or 0,
            "error": meta.get("error"),
            "warnings": meta.get("warnings") or [],
            "stems": [s for s in STEM_ORDER if s in (meta.get("stems") or [])],
            "has_analysis": bool(meta.get("analysis")),
            "has_lyrics": bool((meta.get("lyrics") or {}).get("lines")),
            "bpm": (meta.get("analysis") or {}).get("bpm"),
            "key": (meta.get("analysis") or {}).get("key"),
        }
        return s

    def detail(self, meta: dict) -> dict:
        import copy as _copy
        d = _copy.deepcopy(meta)
        # original waveform is not needed in the studio view
        peaks = d.get("peaks") or {}
        peaks.pop("original", None)
        d["peaks"] = peaks
        return d

    def audio_path(self, song_id: str, stem: str) -> Optional[Path]:
        if stem == "original":
            p = self.song_dir(song_id) / "original.wav"
        elif stem in STEM_ORDER:
            p = self.song_dir(song_id) / "stems" / f"{stem}.wav"
        else:
            return None
        return p if p.exists() else None

    # ---------- settings ----------
    def get_settings(self) -> dict:
        with self.lock:
            data = read_json(self.cfg.settings_file, {}) or {}
        settings = dict(DEFAULT_SETTINGS)
        if isinstance(data, dict):
            settings.update({k: v for k, v in data.items() if k in DEFAULT_SETTINGS})
        if settings.get("whisper_model") not in WHISPER_MODELS:
            settings["whisper_model"] = DEFAULT_SETTINGS["whisper_model"]
        if settings.get("export_format") not in ("wav", "mp3", "flac"):
            settings["export_format"] = "wav"
        if not isinstance(settings.get("auto_lyrics"), bool):
            settings["auto_lyrics"] = bool(settings.get("auto_lyrics", True))
        lang = settings.get("lyrics_language")
        if not isinstance(lang, str) or not lang.strip():
            settings["lyrics_language"] = "auto"
        if settings.get("separation_quality") not in ("standard", "pro"):
            settings["separation_quality"] = "standard"
        if settings.get("chord_source") not in ("mix", "other", "bass", "vocals"):
            settings["chord_source"] = "mix"
        return settings

    def update_settings(self, patch: dict) -> dict:
        current = self.get_settings()
        for key, value in patch.items():
            if key not in DEFAULT_SETTINGS:
                continue
            if key == "whisper_model" and value not in WHISPER_MODELS:
                continue
            if key == "export_format" and value not in ("wav", "mp3", "flac"):
                continue
            if key == "auto_lyrics":
                value = bool(value)
            if key == "lyrics_language":
                value = str(value or "auto").strip() or "auto"
            if key == "separation_quality" and value not in ("standard", "pro"):
                continue
            if key == "chord_source" and value not in ("mix", "other", "bass", "vocals"):
                continue
            current[key] = value
        with self.lock:
            write_json(self.cfg.settings_file, current)
        return current

    # ---------- model status ----------
    def whisper_model_installed(self, model: str) -> bool:
        d = self.cfg.whisper_dir / model
        model_bin = d / "model.bin"
        return model_bin.exists() and model_bin.stat().st_size > 10_000_000

    def model_status(self) -> dict:
        from .models import model_status
        return model_status(self.cfg, self)
