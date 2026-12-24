"""HTDemucs v4 stem separation (vocals / drums / bass / other)."""

from __future__ import annotations

import gc
import os
import threading
from pathlib import Path
from typing import Callable, Optional

import numpy as np

from .audio import compute_peaks, write_pcm16
from .config import STEM_ORDER, AppConfig, get_config
from .models import demucs_dir, demucs_installed

_MODEL = None
_MODEL_LOCK = threading.Lock()


def _load_demucs(cfg: AppConfig, status_cb: Optional[Callable[[str], None]] = None):
    global _MODEL
    with _MODEL_LOCK:
        if _MODEL is not None:
            return _MODEL
        import torch
        torch.set_num_threads(max(1, min(os.cpu_count() or 8, 24)))
        if demucs_installed(cfg):
            import yaml
            from demucs.hf import load_safetensors_model
            from demucs.apply import BagOfModels
            if status_cb:
                status_cb("Загрузка модели разделения HTDemucs…")
            d = demucs_dir(cfg)
            with open(d / "htdemucs.yaml", "r", encoding="utf-8") as f:
                bag = yaml.safe_load(f)
            models = []
            for sig in bag["models"]:
                path = d / f"{sig}.safetensors"
                if not path.exists():
                    raise RuntimeError(f"Не найден файл модели {path.name}")
                models.append(load_safetensors_model(path))
            model = BagOfModels(models, bag.get("weights"), bag.get("segment"))
        else:
            if status_cb:
                status_cb("Загрузка модели разделения HTDemucs (первый запуск, загрузка весов)…")
            from demucs.pretrained import get_model
            model = get_model("htdemucs")
        model.eval()
        _MODEL = model
        return model


def release_model() -> None:
    global _MODEL
    with _MODEL_LOCK:
        _MODEL = None
        gc.collect()


def separate(song_id: str, cfg: Optional[AppConfig] = None,
             progress: Optional[Callable[[float, str], None]] = None,
             quality: str = "standard") -> dict:
    """Separate data/songs/<id>/original.wav into four stems.

    quality="standard" runs one Demucs pass with 25% overlap; quality="pro" uses
    50% overlap and two shifted passes (averaged) for cleaner, slower separation.
    progress(fraction 0..1, message). Returns {"stems": [...], "peaks": {...},
    "stats": {...}}.
    """
    cfg = cfg or get_config()
    pro = quality == "pro"
    overlap = 0.5 if pro else 0.25
    shifts = 2 if pro else 1
    quality_tag = " (профи)" if pro else ""
    import soundfile as sf
    import torch
    from demucs.apply import apply_model

    song_dir = cfg.songs_dir / song_id
    src = song_dir / "original.wav"
    if not src.exists():
        raise RuntimeError("Исходный аудиофайл трека не найден")

    def report(frac: float, msg: str) -> None:
        if progress:
            progress(max(0.0, min(1.0, frac)), msg)

    report(0.01, "Подготовка аудио к разделению…")
    model = _load_demucs(cfg, lambda m: report(0.02, m))

    data, sr = sf.read(str(src), dtype="float32", always_2d=True)
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    elif data.shape[1] > 2:
        data = data[:, :2]
    if sr != 44100:
        # Should not happen (import always converts), but keep it safe.
        import librosa
        data = librosa.resample(data.T, orig_sr=sr, target_sr=44100).T.astype(np.float32)
        sr = 44100
    if len(data) < 100:
        raise RuntimeError("Слишком короткий аудиофайл")

    total = len(data)
    wav = torch.from_numpy(np.ascontiguousarray(data.T))[None]  # [1, 2, T]
    try:
        seg_samples = int(float(model.models[0].segment) * model.samplerate)
    except Exception:  # noqa: BLE001
        seg_samples = int(7.8 * 44100)

    last_reported = {"frac": 0.0}

    def _cb(d: dict) -> None:
        try:
            offset = int(d.get("segment_offset") or 0)
            state = d.get("state")
            done = offset + (seg_samples if state == "end" else 0)
            frac = 0.03 + 0.90 * max(0.0, min(1.0, done / max(total, 1)))
            # Avoid tiny noisy updates.
            if frac - last_reported["frac"] >= 0.01 or state == "end":
                last_reported["frac"] = frac
                report(frac, f"Разделение на стемы{quality_tag}… {int(min(1.0, done / max(total, 1)) * 100)}%")
        except Exception:  # noqa: BLE001
            pass

    report(0.03, f"Разделение на стемы{quality_tag}: анализ аудио…")
    with torch.no_grad():
        out = apply_model(
            model, wav, device="cpu", shifts=shifts, split=True, overlap=overlap,
            transition_power=1.0, progress=False, callback=_cb,
        )
    # out: [1, S, C, T] or [S, C, T] depending on version
    if out.dim() == 4:
        out = out[0]
    out = out.detach().cpu().numpy()
    sources = list(model.sources)

    stems_dir = song_dir / "stems"
    stems_dir.mkdir(parents=True, exist_ok=True)
    peaks = {}
    stats = {}
    saved = []
    report(0.94, "Сохранение стемов…")
    for idx, name in enumerate(sources):
        if name not in STEM_ORDER:
            continue
        stem = out[idx]  # [C, T]
        if stem.shape[0] == 1:
            stem = np.repeat(stem, 2, axis=0)
        arr = np.clip(stem.T, -1.0, 1.0).astype(np.float32)  # [T, C]
        if len(arr) < total:
            pad = np.zeros((total - len(arr), arr.shape[1]), dtype=np.float32)
            arr = np.concatenate([arr, pad], axis=0)
        elif len(arr) > total:
            arr = arr[:total]
        path = stems_dir / f"{name}.wav"
        write_pcm16(path, arr, 44100)
        peaks[name] = compute_peaks(path)
        rms = float(np.sqrt(np.mean(arr.astype(np.float64) ** 2)))
        stats[name] = {
            "rms": round(rms, 6),
            "peak": round(float(np.max(np.abs(arr))) if arr.size else 0.0, 5),
            "duration": round(total / 44100, 3),
        }
        saved.append(name)
        report(0.94 + 0.06 * len(saved) / 4.0, f"Сохранение стема «{name}»…")

    missing = [s for s in STEM_ORDER if s not in saved]
    if missing:
        raise RuntimeError(f"Модель не вернула стемы: {', '.join(missing)}")
    # Preserve canonical order.
    saved = [s for s in STEM_ORDER if s in saved]
    report(1.0, "Стемы готовы")
    return {"stems": saved, "peaks": peaks, "stats": stats}
