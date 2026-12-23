"""Bundled model discovery, runtime model download and status reporting."""

from __future__ import annotations

import hashlib
import os
import shutil
import time
from pathlib import Path
from typing import Callable, Optional

from .config import AppConfig, WHISPER_MODELS
from .util import human_size

ProgressCb = Optional[Callable[[int, int], None]]  # (downloaded, total)

# Pinned files so a future upstream change cannot break the engine.
DEMUCS_FILES = {
    "htdemucs.yaml": "https://huggingface.co/adefossez/HTDemucs/resolve/cbc8a9b1a87023b7fd74e7b3412e6321c0eab003/htdemucs.yaml",
    "955717e8.safetensors": "https://huggingface.co/adefossez/HTDemucs/resolve/cbc8a9b1a87023b7fd74e7b3412e6321c0eab003/955717e8.safetensors",
}
BEAT_THIS_FILENAME = "beat_this-final0.ckpt"
BEAT_THIS_URL = "https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt"
WHISPER_FILES = ["config.json", "tokenizer.json", "vocabulary.txt", "model.bin"]


def demucs_dir(cfg: AppConfig) -> Path:
    return cfg.bundled_models_dir / "demucs" / "htdemucs"


def beat_this_dir(cfg: AppConfig) -> Path:
    return cfg.bundled_models_dir / "beat_this"


def beat_this_checkpoint(cfg: AppConfig) -> Optional[Path]:
    candidates = [
        beat_this_dir(cfg) / BEAT_THIS_FILENAME,
        cfg.engine_dir.parent / ".models" / "torch" / "hub" / "checkpoints" / BEAT_THIS_FILENAME,
        cfg.engine_dir / ".models" / "torch" / "hub" / "checkpoints" / BEAT_THIS_FILENAME,
        Path(__file__).resolve().parents[2] / ".models" / "torch" / "hub" / "checkpoints" / BEAT_THIS_FILENAME,
    ]
    for p in candidates:
        if p.exists() and p.stat().st_size > 10_000_000:
            return p
    return None


def demucs_installed(cfg: AppConfig) -> bool:
    d = demucs_dir(cfg)
    return (d / "htdemucs.yaml").exists() and any(
        p.stat().st_size > 10_000_000 for p in d.glob("*.safetensors")
    )


def whisper_installed(cfg: AppConfig, model: str) -> bool:
    d = cfg.whisper_dir / model
    f = d / "model.bin"
    return f.exists() and f.stat().st_size > 10_000_000 and (d / "config.json").exists()


def model_status(cfg: AppConfig, store) -> dict:
    settings = store.get_settings()
    demucs_ok = demucs_installed(cfg)
    whisper_models = []
    for mid, info in WHISPER_MODELS.items():
        whisper_models.append({
            "id": mid,
            "title": info["title"],
            "size_mb": info["size_mb"],
            "installed": whisper_installed(cfg, mid),
        })
    whisper_ok = any(m["installed"] for m in whisper_models)
    return {
        "demucs": {
            "id": "htdemucs",
            "name": "HTDemucs v4",
            "installed": demucs_ok,
            "bundled": demucs_ok,
            "will_download": not demucs_ok,
        },
        "beat_this": {
            "id": "beat_this",
            "name": "Beat This!",
            "installed": bool(beat_this_checkpoint(cfg)),
        },
        "chords": {
            "id": "lv-chordia",
            "name": "lv-chordia · ISMIR 2019",
            "installed": True,  # 5-model ensemble is shipped with the engine
        },
        "whisper": {
            "selected": settings.get("whisper_model", "small"),
            "installed": whisper_ok,
            "models": whisper_models,
        },
    }


def _download(url: str, dest: Path, progress: Optional[ProgressCb] = None,
              retries: int = 3, timeout: float = 60.0) -> None:
    import requests

    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    last_err: Optional[Exception] = None
    for attempt in range(retries):
        try:
            with requests.get(url, stream=True, timeout=timeout, allow_redirects=True) as r:
                r.raise_for_status()
                total = int(r.headers.get("Content-Length") or 0)
                done = 0
                with open(part, "wb") as f:
                    for chunk in r.iter_content(chunk_size=1024 * 512):
                        if not chunk:
                            continue
                        f.write(chunk)
                        done += len(chunk)
                        if progress:
                            progress(done, total)
            if total and part.stat().st_size != total:
                raise IOError(f"Неполная загрузка: {part.stat().st_size} из {total} байт")
            os.replace(part, dest)
            return
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            try:
                if part.exists():
                    part.unlink()
            except OSError:
                pass
            if attempt + 1 < retries:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Не удалось скачать {url}: {last_err}")


def download_demucs(cfg: AppConfig, progress: Optional[ProgressCb] = None) -> None:
    d = demucs_dir(cfg)
    for name, url in DEMUCS_FILES.items():
        dest = d / name
        if dest.exists() and dest.stat().st_size > 1000:
            continue
        _download(url, dest, progress)


def download_beat_this(cfg: AppConfig, progress: Optional[ProgressCb] = None) -> None:
    dest = beat_this_dir(cfg) / BEAT_THIS_FILENAME
    if dest.exists() and dest.stat().st_size > 10_000_000:
        return
    _download(BEAT_THIS_URL, dest, progress)


def ensure_whisper_model(cfg: AppConfig, model: str,
                         progress: Optional[Callable[[float, str], None]] = None) -> Path:
    """Download a faster-whisper CTranslate2 model into the local data dir.

    progress receives (fraction in 0..1, human readable message).
    """
    if model not in WHISPER_MODELS:
        raise ValueError(f"Неизвестная модель распознавания: {model}")
    repo = WHISPER_MODELS[model]["repo"]
    target = cfg.whisper_dir / model
    if whisper_installed(cfg, model):
        if progress:
            progress(1.0, "Модель распознавания готова")
        return target
    target.mkdir(parents=True, exist_ok=True)
    endpoint = os.environ.get("F4C_HF_ENDPOINT", "https://huggingface.co").rstrip("/")

    # Discover sizes first so the progress bar reflects real download progress.
    sizes = {}
    total = 0
    for name in WHISPER_FILES:
        url = f"{endpoint}/{repo}/resolve/main/{name}"
        dest = target / name
        if dest.exists() and dest.stat().st_size > 100:
            sizes[name] = 0
            continue
        size = 0
        try:
            import requests
            r = requests.head(url, allow_redirects=True, timeout=20)
            size = int(r.headers.get("Content-Length") or 0)
        except Exception:  # noqa: BLE001
            size = 0
        sizes[name] = size
        total += size

    if total <= 0:
        # Conservative fallback based on the published model sizes.
        total = WHISPER_MODELS[model]["size_mb"] * 1024 * 1024
        estimated = True
    else:
        estimated = False

    done_before = 0
    for name in WHISPER_FILES:
        dest = target / name
        if dest.exists() and dest.stat().st_size > (100 if name != "model.bin" else 10_000_000):
            continue
        url = f"{endpoint}/{repo}/resolve/main/{name}"
        file_size = sizes.get(name) or 0
        label = f"Загрузка модели распознавания «{model}»"

        def _cb(done: int, _srv_total: int, _base=done_before, _fs=file_size) -> None:
            if not progress:
                return
            frac = (_base + (done if done else _fs)) / max(total, 1)
            frac = max(0.0, min(1.0, frac))
            mb_done = (done if done else _fs) / (1024 * 1024)
            mb_total = total / (1024 * 1024)
            if estimated:
                msg = f"{label} · {min(mb_done + _base / 1048576, mb_total):.0f} / ~{mb_total:.0f} МБ"
            else:
                msg = f"{label} · {(_base + (done or _fs)) / 1048576:.0f} / {mb_total:.0f} МБ"
            progress(frac, msg)

        if progress:
            _cb(0, 0)
        _download(url, dest, _cb, timeout=120.0)
        done_before += file_size or dest.stat().st_size
    if progress:
        progress(1.0, "Модель распознавания загружена")
    if not whisper_installed(cfg, model):
        raise RuntimeError("Загрузка модели распознавания завершилась неполно")
    return target


def copy_cached_models(project_root: Path, cfg: AppConfig) -> int:
    """Developer helper: copy already cached weights into engine/models."""
    copied = 0
    hf = Path(os.environ.get("HF_HOME", Path.home() / ".cache" / "huggingface"))
    snapshots = list((hf / "hub" / "models--adefossez--HTDemucs" / "snapshots").glob("*"))
    if snapshots:
        d = demucs_dir(cfg)
        d.mkdir(parents=True, exist_ok=True)
        for name in DEMUCS_FILES:
            src = snapshots[0] / name
            if src.exists() and not (d / name).exists():
                shutil.copy2(src, d / name)
                copied += 1
    for root in (project_root / ".models" / "torch" / "hub" / "checkpoints",):
        src = root / BEAT_THIS_FILENAME
        if src.exists() and not (beat_this_dir(cfg) / BEAT_THIS_FILENAME).exists():
            beat_this_dir(cfg).mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, beat_this_dir(cfg) / BEAT_THIS_FILENAME)
            copied += 1
    return copied
