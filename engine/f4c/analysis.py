"""Tempo, beat, key and chord analysis."""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Callable, List, Optional

import numpy as np

from .chords import clean_chords, key_display
from .config import AppConfig, get_config
from .models import beat_this_checkpoint
from .util import now_ts

_BEAT_MODEL = None
_BEAT_LOCK = threading.Lock()
_CHORD_SESSION = None
_CHORD_LOCK = threading.Lock()

KRUMHANSL_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
KRUMHANSL_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
PC_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def _get_beat_model(cfg: AppConfig):
    global _BEAT_MODEL
    with _BEAT_LOCK:
        if _BEAT_MODEL is not None:
            return _BEAT_MODEL
        from beat_this.inference import File2Beats
        ckpt = beat_this_checkpoint(cfg)
        checkpoint = str(ckpt) if ckpt else "final0"
        _BEAT_MODEL = File2Beats(checkpoint_path=checkpoint, device="cpu", dbn=False)
        return _BEAT_MODEL


def _get_chord_session():
    global _CHORD_SESSION
    with _CHORD_LOCK:
        if _CHORD_SESSION is None:
            import torch
            from lv_chordia.session import LVChordiaSession
            session = LVChordiaSession(chord_dict_name="submission", device="cpu")
            # lv-chordia's bundled ensemble uses legacy .sdict pickle files and
            # calls torch.load without weights_only. They are trusted package
            # assets (checksum-verified), so allow the legacy loader just for
            # this load on PyTorch >= 2.6 where weights_only=True is the default.
            orig_load = torch.load

            def _trusted_load(*args, **kwargs):
                if "weights_only" not in kwargs:
                    kwargs["weights_only"] = False
                return orig_load(*args, **kwargs)

            torch.load = _trusted_load
            try:
                session.load()
            finally:
                torch.load = orig_load
            _CHORD_SESSION = session
        return _CHORD_SESSION


def release_models() -> None:
    global _BEAT_MODEL, _CHORD_SESSION
    with _BEAT_LOCK:
        _BEAT_MODEL = None
    with _CHORD_LOCK:
        if _CHORD_SESSION is not None:
            try:
                _CHORD_SESSION.close()
            except Exception:  # noqa: BLE001
                pass
        _CHORD_SESSION = None


def _beats_fallback(audio_path: Path):
    import librosa
    y, sr = librosa.load(str(audio_path), sr=22050, mono=True)
    tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr, units="time", trim=False)
    tempo_val = float(np.asarray(tempo).reshape(-1)[0]) if np.size(tempo) else 0.0
    beats = np.asarray(beat_frames, dtype=float)
    downbeats = beats[::4] if len(beats) else np.array([], dtype=float)
    return beats, downbeats, tempo_val


def _infer_beats(audio_path: Path, cfg: AppConfig, duration: float):
    try:
        model = _get_beat_model(cfg)
        beats, downbeats = model(str(audio_path))
        beats = np.asarray(beats, dtype=float)
        downbeats = np.asarray(downbeats, dtype=float)
        if len(beats) < 2:
            raise RuntimeError("Beat tracker returned too few beats")
    except Exception as exc:  # noqa: BLE001
        print(f"[analysis] beat_this failed, using librosa fallback: {exc}")
        beats, downbeats, _tempo = _beats_fallback(audio_path)
    beats = beats[np.isfinite(beats)]
    beats = beats[(beats >= 0.0) & (beats <= duration + 0.5)]
    beats = np.unique(np.round(beats, 3))
    downbeats = downbeats[np.isfinite(downbeats)]
    downbeats = downbeats[(downbeats >= 0.0) & (downbeats <= duration + 0.5)]
    downbeats = np.unique(np.round(downbeats, 3))
    bpm = 0.0
    if len(beats) >= 2:
        ibis = np.diff(beats)
        good = ibis[(ibis >= 0.2) & (ibis <= 2.2)]
        if len(good):
            bpm = 60.0 / float(np.median(good))
        # If tempo is extremely slow, the tactus might be half-time; keep
        # musical values within a sensible range.
        if 0 < bpm < 45:
            bpm *= 2.0
    return beats, downbeats, bpm


def _estimate_key(audio_path: Path) -> dict:
    import librosa
    y, sr = librosa.load(str(audio_path), sr=22050, mono=True)
    if len(y) == 0:
        return {**key_display("C"), "key_confidence": 0.0}
    harmonic = librosa.effects.harmonic(y, margin=3.0)
    chroma = librosa.feature.chroma_cqt(y=harmonic, sr=sr, hop_length=2048, bins_per_octave=36)
    if chroma.size == 0:
        return {**key_display("C"), "key_confidence": 0.0}
    vec = np.median(chroma, axis=1)
    if vec.sum() <= 0:
        vec = np.mean(chroma, axis=1)
    scores = []
    for root in range(12):
        for mode, profile in (("major", KRUMHANSL_MAJOR), ("minor", KRUMHANSL_MINOR)):
            prof = np.roll(profile, root)
            c = float(np.corrcoef(vec, prof)[0, 1])
            scores.append((c, root, mode))
    scores.sort(reverse=True)
    best_c, best_root, best_mode = scores[0]
    second_c = scores[1][0] if len(scores) > 1 else 0.0
    # Combine absolute correlation and margin over the runner-up.
    conf = max(0.0, min(1.0, 0.5 * max(best_c, 0.0) + 0.5 * max(best_c - second_c, 0.0) * 2.5))
    key = PC_SHARP[best_root] + ("m" if best_mode == "minor" else "")
    out = key_display(f"{PC_SHARP[best_root]}:{'min' if best_mode == 'minor' else 'maj'}")
    out["key_confidence"] = round(float(conf), 3)
    return out


def _fallback_chords(audio_path: Path, duration: float) -> List[dict]:
    """Simple template-based chord recognition used only if lv-chordia fails."""
    import librosa
    y, sr = librosa.load(str(audio_path), sr=22050, mono=True)
    hop = 2048
    harmonic = librosa.effects.harmonic(y, margin=2.0)
    chroma = librosa.feature.chroma_cqt(y=harmonic, sr=sr, hop_length=hop, bins_per_octave=36)
    frames = chroma.T
    # Aggregate to ~0.5 second windows.
    fps = sr / hop
    win = max(1, int(round(0.5 * fps)))
    n_win = max(1, len(frames) // win)
    agg = frames[: n_win * win].reshape(n_win, win, 12).mean(axis=1)
    templates = []
    labels = []
    for root in range(12):
        for quality, intervals in (("maj", (0, 4, 7)), ("min", (0, 3, 7))):
            t = np.zeros(12)
            t[list(intervals)] = 1.0
            t = np.roll(t, root)
            templates.append(t / np.linalg.norm(t))
            labels.append(PC_SHARP[root] + ("" if quality == "maj" else "m"))
    tmpl = np.stack(templates)  # [24, 12]
    norms = np.linalg.norm(agg, axis=1, keepdims=True)
    norms[norms < 1e-6] = 1.0
    sim = (agg / norms) @ tmpl.T  # [n_win, 24]
    best = np.argmax(sim, axis=1)
    # Basic smoothing: prefer staying on the same chord unless clearly worse.
    smoothed = best.copy()
    for i in range(1, len(smoothed)):
        if sim[i, smoothed[i - 1]] >= sim[i, smoothed[i]] - 0.04:
            smoothed[i] = smoothed[i - 1]
    results = []
    win_sec = win / fps
    for i, idx in enumerate(smoothed):
        results.append({
            "start_time": i * win_sec,
            "end_time": min(duration, (i + 1) * win_sec),
            "chord": labels[int(idx)],
        })
    return results


def analyze(audio_path: Path, duration: float, cfg: Optional[AppConfig] = None,
            progress: Optional[Callable[[float, str], None]] = None,
            source: str = "mix") -> dict:
    """Full musical analysis: BPM, beats/downbeats, key and chords.

    source records which part was analysed ("mix", "other", "bass" or "vocals").
    """
    cfg = cfg or get_config()
    audio_path = Path(audio_path).resolve()

    def report(frac: float, msg: str) -> None:
        if progress:
            progress(max(0.0, min(1.0, frac)), msg)

    report(0.02, "Определение темпа и долей…")
    beats, downbeats, bpm = _infer_beats(audio_path, cfg, duration)
    report(0.18, "Определение тональности…")
    key_info = _estimate_key(audio_path)
    report(0.34, "Распознавание аккордов…")

    raw_chords: Optional[List[dict]] = None
    chord_model = "lv-chordia · ISMIR 2019 (5-модельный ансамбль)"
    chord_error = None
    holder: dict = {}

    def _run_chords() -> None:
        try:
            session = _get_chord_session()
            holder["result"] = session.infer(str(audio_path))
        except Exception as exc:  # noqa: BLE001
            holder["error"] = exc

    thread = threading.Thread(target=_run_chords, name="f4c-chords", daemon=True)
    thread.start()
    pseudo = 0.36
    started = time.time()
    while thread.is_alive():
        thread.join(timeout=0.45)
        if thread.is_alive():
            # Ease toward 0.92 while the ensemble works; real completion sets 0.95.
            remaining = 0.92 - pseudo
            pseudo = min(0.92, pseudo + max(0.003, remaining * 0.06))
            report(pseudo, f"Распознавание аккордов… {int((time.time() - started))} с")
    thread.join()
    if "result" in holder and holder["result"]:
        raw_chords = holder["result"]
    else:
        chord_error = str(holder.get("error") or "empty result")
        print(f"[analysis] lv-chordia failed, using fallback: {chord_error}")
        try:
            raw_chords = _fallback_chords(audio_path, duration)
            chord_model = "librosa templates (резервный метод)"
        except Exception as exc:  # noqa: BLE001
            print(f"[analysis] fallback chords failed: {exc}")
            raw_chords = []

    chords = clean_chords(raw_chords or [], duration)
    report(0.98, "Сохранение результатов анализа…")

    return {
        "bpm": int(round(bpm)) if bpm > 0 else None,
        "bpm_exact": round(float(bpm), 2) if bpm > 0 else None,
        "time_signature": 4,
        "key": key_info["key"],
        "key_root": key_info["key_root"],
        "key_mode": key_info["key_mode"],
        "key_name_ru": key_info["key_name_ru"],
        "key_confidence": key_info.get("key_confidence", 0.0),
        "beats": [round(float(b), 3) for b in beats[:4000]],
        "downbeats": [round(float(b), 3) for b in downbeats[:1000]],
        "chords": chords,
        "chord_count": len(chords),
        "chord_model": chord_model,
        "chord_fallback": chord_error is not None,
        "chord_source": source,
        "analyzed_at": now_ts(),
    }


def analyze_quick(audio_path: Path, duration: float, cfg: Optional[AppConfig] = None) -> dict:
    """Only tempo/key (kept for tests / diagnostics)."""
    cfg = cfg or get_config()
    beats, downbeats, bpm = _infer_beats(Path(audio_path).resolve(), cfg, duration)
    key_info = _estimate_key(Path(audio_path).resolve())
    return {
        "bpm": int(round(bpm)) if bpm > 0 else None,
        "bpm_exact": round(float(bpm), 2) if bpm > 0 else None,
        **key_info,
        "beats": [round(float(b), 3) for b in beats],
        "downbeats": [round(float(b), 3) for b in downbeats],
    }
