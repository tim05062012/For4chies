"""Export mixes and individual stems with optional gain."""

from __future__ import annotations

import shutil
import uuid
import zipfile
from pathlib import Path
from typing import List, Optional

import numpy as np

from .audio import encode_audio, mix_wav_files, write_pcm16
from .config import STEM_LABELS_RU, STEM_ORDER, AppConfig, get_config
from .util import sanitize_filename


def _unique_path(directory: Path, stem_name: str, suffix: str) -> Path:
    candidate = directory / f"{stem_name}{suffix}"
    i = 2
    while candidate.exists():
        candidate = directory / f"{stem_name} ({i}){suffix}"
        i += 1
    return candidate


def _unique_base(directory: Path, stem_name: str) -> Path:
    """A non-existing path base without extension (titles may contain dots)."""
    candidate = directory / stem_name
    i = 2
    while any((directory / f"{candidate.name}{ext}").exists() for ext in (".wav", ".mp3", ".flac")):
        candidate = directory / f"{stem_name} ({i})"
        i += 1
    return candidate


def _apply_gain_wav(src: Path, dst: Path, gain: float) -> Path:
    import soundfile as sf
    data, sr = sf.read(str(src), dtype="float32", always_2d=True)
    data = np.clip(data * float(gain), -1.0, 1.0)
    write_pcm16(dst, data, sr)
    return dst


def export_song(song: dict, fmt: str = "wav", mode: str = "mix",
                stems: Optional[List[dict]] = None,
                cfg: Optional[AppConfig] = None) -> dict:
    cfg = cfg or get_config()
    fmt = (fmt or "wav").lower()
    if fmt not in ("wav", "mp3", "flac"):
        raise ValueError("Формат экспорта должен быть wav, mp3 или flac")
    if mode not in ("mix", "stems"):
        raise ValueError("Режим экспорта должен быть mix или stems")
    song_id = song["id"]
    stems_dir = cfg.songs_dir / song_id / "stems"
    available = set(song.get("stems") or [])
    selected = []
    for item in stems or []:
        sid = (item.get("id") or "").strip()
        if sid not in STEM_ORDER or sid not in available:
            continue
        if not (stems_dir / f"{sid}.wav").exists():
            continue
        try:
            vol = float(item.get("volume", 1.0))
        except (TypeError, ValueError):
            vol = 1.0
        vol = max(0.0, min(2.0, vol))
        selected.append({"id": sid, "volume": vol})
    # Preserve canonical stem order.
    selected.sort(key=lambda x: STEM_ORDER.index(x["id"]))
    if not selected:
        raise ValueError("Не выбрано ни одной дорожки для экспорта")

    cfg.exports_dir.mkdir(parents=True, exist_ok=True)
    title = sanitize_filename(song.get("title") or "track", fallback="track")
    artist = song.get("artist") or ""
    meta = {"title": song.get("title") or title, "artist": artist}

    if mode == "mix":
        uid = uuid.uuid4().hex[:8]
        tmp_wav = cfg.exports_dir / f".mix_{uid}.wav"
        try:
            items = [(stems_dir / f"{s['id']}.wav", s["volume"]) for s in selected]
            mix_wav_files(items, tmp_wav)
            base = _unique_base(cfg.exports_dir, f"{title} — микс")
            out = encode_audio(tmp_wav, base, fmt, metadata=meta)
        finally:
            try:
                tmp_wav.unlink(missing_ok=True)
            except OSError:
                pass
        return {
            "path": str(out.resolve()),
            "filename": out.name,
            "size": out.stat().st_size if out.exists() else 0,
            "format": fmt,
            "mode": "mix",
            "stems": [s["id"] for s in selected],
        }

    # mode == "stems": zip archive
    uid = uuid.uuid4().hex[:8]
    tmpdir = cfg.exports_dir / f".zip_{uid}"
    tmpdir.mkdir(parents=True, exist_ok=True)
    try:
        files = []
        for s in selected:
            src = stems_dir / f"{s['id']}.wav"
            label = STEM_LABELS_RU.get(s["id"], s["id"])
            name_base = f"{title} — {label}"
            if abs(s["volume"] - 1.0) > 1e-3:
                gained = tmpdir / f"_{s['id']}_gain.wav"
                _apply_gain_wav(src, gained, s["volume"])
                src_for_encode = gained
            else:
                src_for_encode = src
            out = encode_audio(src_for_encode, tmpdir / name_base, fmt, metadata=meta)
            files.append(out)
        archive_name = f"{title} — стемы ({fmt.upper()}).zip"
        archive = _unique_path(cfg.exports_dir, f"{title} — стемы ({fmt.upper()})", ".zip")
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as zf:
            for f in files:
                zf.write(f, arcname=f.name)
        return {
            "path": str(archive.resolve()),
            "filename": archive.name,
            "size": archive.stat().st_size,
            "format": fmt,
            "mode": "stems",
            "stems": [s["id"] for s in selected],
        }
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
