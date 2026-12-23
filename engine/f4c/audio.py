"""Audio import, waveform analysis and encoding helpers."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Iterable, List, Optional, Tuple

import numpy as np

from .config import get_config
from .util import clean_title_from_filename

CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0


def ffmpeg_bin() -> str:
    return get_config().ffmpeg


def _run(cmd: List[str], timeout: int = 1800) -> subprocess.CompletedProcess:
    kwargs = {
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "timeout": timeout,
    }
    if os.name == "nt":
        kwargs["creationflags"] = CREATE_NO_WINDOW
    proc = subprocess.run(cmd, **kwargs)
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        tail = err[-600:] if err else f"exit code {proc.returncode}"
        raise RuntimeError(f"ffmpeg error: {tail}")
    return proc


def ffmpeg_works() -> bool:
    try:
        proc = subprocess.run([ffmpeg_bin(), "-version"], stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, timeout=15,
                              creationflags=CREATE_NO_WINDOW if os.name == "nt" else 0)
        return proc.returncode == 0
    except Exception:  # noqa: BLE001
        return False


def probe_metadata(path: Path, original_filename: str) -> dict:
    """Read tags/duration with mutagen; fall back to the filename."""
    title = ""
    artist = ""
    album = ""
    duration = 0.0
    try:
        from mutagen import File as MutagenFile

        mf = MutagenFile(str(path), easy=True)
        if mf is not None:
            if getattr(mf, "info", None) is not None:
                duration = float(getattr(mf.info, "length", 0.0) or 0.0)
            tags = mf.tags or {}
            if tags:
                def first(*keys):
                    for key in keys:
                        try:
                            val = tags.get(key)
                        except Exception:  # noqa: BLE001
                            val = None
                        if isinstance(val, (list, tuple)):
                            val = val[0] if val else ""
                        if val:
                            return str(val).strip()
                    return ""
                title = first("title", "\xa9nam")
                artist = first("artist", "\xa9ART", "albumartist")
                album = first("album", "\xa9alb")
    except Exception:  # noqa: BLE001
        pass
    clean_name = clean_title_from_filename(original_filename)
    if not title:
        # If filename follows "Artist - Title", split it nicely.
        if " - " in clean_name:
            left, right = clean_name.split(" - ", 1)
            if not artist and left.strip():
                artist = left.strip()
            title = right.strip() or clean_name
        else:
            title = clean_name
    return {
        "title": title[:160] or "Без названия",
        "artist": (artist or "Неизвестный исполнитель")[:160],
        "album": album[:160],
        "duration_hint": duration,
    }


def convert_to_wav(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    _run([
        ffmpeg_bin(), "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(src), "-vn", "-map_metadata", "-1",
        "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(dst),
    ])
    if not dst.exists() or dst.stat().st_size < 1000:
        raise RuntimeError("Не удалось декодировать аудиофайл")


def wav_stats(path: Path) -> dict:
    import soundfile as sf

    info = sf.info(str(path))
    data, sr = sf.read(str(path), dtype="float32", always_2d=True)
    peak = float(np.max(np.abs(data))) if data.size else 0.0
    rms = float(np.sqrt(np.mean(data.astype(np.float64) ** 2))) if data.size else 0.0
    return {
        "sample_rate": int(info.samplerate),
        "channels": int(info.channels),
        "frames": int(info.frames),
        "duration": round(float(info.frames) / float(info.samplerate), 3) if info.samplerate else 0.0,
        "peak": round(peak, 5),
        "rms": round(rms, 6),
    }


def compute_peaks(wav_path: Path, buckets: int = 1400) -> List[float]:
    import soundfile as sf

    data, _sr = sf.read(str(wav_path), dtype="float32", always_2d=True)
    if data.size == 0:
        return [0.0] * buckets
    mono = np.max(np.abs(data), axis=1)
    n = mono.shape[0]
    edges = np.linspace(0, n, buckets + 1).astype(np.int64)
    peaks = np.zeros(buckets, dtype=np.float32)
    for i in range(buckets):
        a = int(edges[i])
        b = int(edges[i + 1])
        if b <= a:
            b = min(n, a + 1)
        if a < n:
            peaks[i] = float(mono[a:b].max())
    mx = float(peaks.max()) if peaks.size else 0.0
    if mx > 1e-6:
        peaks = peaks / mx
    # Slight perceptual lift for quiet material.
    peaks = np.power(np.clip(peaks, 0.0, 1.0), 0.85)
    return [round(float(v), 3) for v in peaks]


def encode_audio(src_wav: Path, dst_without_ext: Path, fmt: str,
                 metadata: Optional[dict] = None) -> Path:
    """Encode a wav file into wav/mp3/flac. Returns the final path."""
    fmt = fmt.lower()
    if fmt == "wav":
        dst = dst_without_ext.with_suffix(".wav")
        if src_wav.resolve() != dst.resolve():
            shutil.copyfile(src_wav, dst)
        return dst
    if fmt == "mp3":
        dst = dst_without_ext.with_suffix(".mp3")
        cmd = [ffmpeg_bin(), "-y", "-hide_banner", "-loglevel", "error", "-i", str(src_wav),
               "-vn", "-c:a", "libmp3lame", "-b:a", "320k"]
        if metadata:
            for key, flag in (("title", "title"), ("artist", "artist"), ("album", "album")):
                if metadata.get(key):
                    cmd += ["-metadata", f"{flag}={metadata[key]}"]
        cmd += [str(dst)]
        _run(cmd, timeout=900)
        return dst
    if fmt == "flac":
        dst = dst_without_ext.with_suffix(".flac")
        _run([ffmpeg_bin(), "-y", "-hide_banner", "-loglevel", "error", "-i", str(src_wav),
              "-vn", "-c:a", "flac", "-compression_level", "5", str(dst)], timeout=1200)
        return dst
    raise ValueError(f"Неподдерживаемый формат: {fmt}")


def mix_wav_files(items: Iterable[Tuple[Path, float]], dst_wav: Path) -> Path:
    """Mix (path, gain) pairs into a 44.1 kHz stereo 16-bit wav."""
    import soundfile as sf

    acc = None
    ref_sr = None
    for path, gain in items:
        data, sr = sf.read(str(path), dtype="float32", always_2d=True)
        if ref_sr is None:
            ref_sr = sr
            acc = np.zeros_like(data, dtype=np.float32)
        if data.shape[1] == 1 and acc.shape[1] == 2:
            data = np.repeat(data, 2, axis=1)
        elif data.shape[1] > 2:
            data = data[:, :2]
        n = min(len(acc), len(data))
        acc[:n] += data[:n] * float(gain)
    if acc is None:
        raise ValueError("Нет выбранных дорожек для экспорта")
    acc = np.clip(acc, -1.0, 1.0)
    dst_wav.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(dst_wav), acc, ref_sr or 44100, subtype="PCM_16")
    return dst_wav


def write_pcm16(path: Path, data: np.ndarray, samplerate: int = 44100) -> None:
    """data is float in [-1, 1] with shape (frames, channels)."""
    import soundfile as sf

    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), np.clip(data, -1.0, 1.0), samplerate, subtype="PCM_16")
