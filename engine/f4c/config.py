"""Runtime configuration and path helpers for the For4chies engine."""

from __future__ import annotations

import os
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional


STEM_ORDER = ["vocals", "drums", "bass", "other"]
STEM_LABELS_RU = {
    "vocals": "Вокал",
    "drums": "Ударные",
    "bass": "Бас",
    "other": "Другое",
}
WHISPER_MODELS = {
    "base": {"repo": "Systran/faster-whisper-base", "size_mb": 145, "title": "Base — быстро"},
    "small": {"repo": "Systran/faster-whisper-small", "size_mb": 484, "title": "Small — баланс"},
    "medium": {"repo": "Systran/faster-whisper-medium", "size_mb": 1530, "title": "Medium — качество"},
}
SEPARATION_QUALITIES = ("standard", "pro")
CHORD_SOURCES = ("mix", "other", "bass", "vocals")
CHORD_SOURCE_LABELS = {
    "mix": "Весь микс",
    "other": "Гитара и клавиши",
    "bass": "Бас",
    "vocals": "Вокал",
}
DEFAULT_SETTINGS = {
    "whisper_model": "small",
    "lyrics_language": "auto",
    "auto_lyrics": True,
    "export_format": "wav",
    "separation_quality": "standard",
    "chord_source": "mix",
}


@dataclass
class AppConfig:
    data_dir: Path
    engine_dir: Path
    version: str = "1.0.0"
    token: str = ""
    port: int = 0
    web_dir: Optional[Path] = None
    device: str = "cpu"
    ffmpeg: str = "ffmpeg"
    dev: bool = False
    extra: dict = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.data_dir = Path(self.data_dir).resolve()
        self.engine_dir = Path(self.engine_dir).resolve()
        if self.web_dir:
            self.web_dir = Path(self.web_dir).resolve()

    @property
    def songs_dir(self) -> Path:
        return self.data_dir / "songs"

    @property
    def tmp_dir(self) -> Path:
        return self.data_dir / "tmp"

    @property
    def exports_dir(self) -> Path:
        return self.data_dir / "exports"

    @property
    def runtime_models_dir(self) -> Path:
        return self.data_dir / "models"

    @property
    def whisper_dir(self) -> Path:
        return self.runtime_models_dir / "whisper"

    @property
    def bundled_models_dir(self) -> Path:
        return self.engine_dir / "models"

    @property
    def settings_file(self) -> Path:
        return self.data_dir / "settings.json"

    def ensure_dirs(self) -> None:
        for d in (self.data_dir, self.songs_dir, self.tmp_dir, self.exports_dir,
                  self.runtime_models_dir, self.whisper_dir):
            d.mkdir(parents=True, exist_ok=True)


_CONFIG: Optional[AppConfig] = None


def set_config(cfg: AppConfig) -> AppConfig:
    global _CONFIG
    _CONFIG = cfg
    cfg.ensure_dirs()
    return cfg


def get_config() -> AppConfig:
    if _CONFIG is None:
        raise RuntimeError("Engine configuration has not been initialised")
    return _CONFIG


def resolve_ffmpeg(engine_dir: Path) -> str:
    """Locate ffmpeg: bundled binary first, PATH second."""
    names = ["ffmpeg.exe", "ffmpeg"] if os.name == "nt" else ["ffmpeg"]
    candidates = [
        engine_dir / "bin",
        engine_dir,
        engine_dir.parent / "bin",
    ]
    env_ffmpeg = os.environ.get("F4C_FFMPEG")
    if env_ffmpeg and Path(env_ffmpeg).exists():
        return env_ffmpeg
    for folder in candidates:
        for name in names:
            p = folder / name
            if p.exists():
                return str(p)
    found = shutil.which("ffmpeg")
    if found:
        return found
    # Last resort: return a name and let subprocess raise a readable error.
    return "ffmpeg"


def project_root() -> Path:
    """Best-effort project root (useful in dev mode)."""
    here = Path(__file__).resolve()
    # engine/f4c/config.py -> project root is two levels above 'engine'
    return here.parents[2]
