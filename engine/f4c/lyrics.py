"""Vocal transcription and line-level timestamping with faster-whisper."""

from __future__ import annotations

import gc
import os
import re
import threading
import time
from pathlib import Path
from typing import Callable, Optional

from .config import AppConfig, WHISPER_MODELS, get_config
from .models import ensure_whisper_model
from .util import now_ts

_WHISPER_CACHE: dict = {}
_WHISPER_LOCK = threading.Lock()

MAX_WORDS_PER_LINE = 8
MAX_CHARS_PER_LINE = 48
SENTENCE_END = re.compile(r"[.!?…。！？]\s*$")
PUNCT_ONLY = re.compile(r"^[\s.,!?;:…)—\]}]+$")


def release_models() -> None:
    global _WHISPER_CACHE
    with _WHISPER_LOCK:
        _WHISPER_CACHE.clear()
        gc.collect()


def _get_whisper(cfg: AppConfig, size: str,
                 progress: Optional[Callable[[float, str], None]] = None):
    with _WHISPER_LOCK:
        cached = _WHISPER_CACHE.get(size)
        if cached is not None:
            if progress:
                progress(1.0, "Модель распознавания уже загружена")
            return cached
    model_dir = ensure_whisper_model(cfg, size, progress)
    from faster_whisper import WhisperModel
    with _WHISPER_LOCK:
        if size in _WHISPER_CACHE:
            return _WHISPER_CACHE[size]
        # Keep only one whisper model in RAM.
        _WHISPER_CACHE.clear()
        gc.collect()
        threads = max(1, min(os.cpu_count() or 4, 12))
        model = WhisperModel(str(model_dir), device="cpu", compute_type="int8",
                             cpu_threads=threads, num_workers=1)
        _WHISPER_CACHE[size] = model
        return model


def _smart_join(words) -> str:
    text = ""
    for w in words:
        token = (w.word or "")
        if not token:
            continue
        stripped = token.strip()
        if not stripped:
            continue
        if not text:
            text = stripped
        elif PUNCT_ONLY.match(token):
            text += stripped
        elif token[0].isspace():
            text += " " + stripped
        elif text.endswith(("—", "-", "(", "«", "\"")):
            text += stripped
        elif stripped.startswith(("'", "’", "n't", "'s", "'re", "'ve", "'ll", "'d", "'m")):
            text += stripped
        else:
            text += " " + stripped
    return re.sub(r"\s+", " ", text).strip()


def _build_lines(segments, duration: float, progress_cb=None, total_hint: float = 0.0) -> tuple:
    """Consume faster-whisper segments and group words into readable timed lines."""
    lines = []
    pending = []
    lang = None
    lang_prob = 0.0
    last_end = 0.0

    def flush():
        nonlocal pending
        if not pending:
            return
        start = float(pending[0].start)
        end = float(pending[-1].end)
        text = _smart_join(pending)
        pending = []
        if not text:
            return
        start = max(0.0, min(start, duration or start))
        end = max(start + 0.05, min(end, duration or end))
        if end - start < 0.12 and not text.strip():
            return
        if lines and start < lines[-1]["end"] - 0.05:
            start = max(start, lines[-1]["end"])
        if lines and text == lines[-1]["text"] and start - lines[-1]["end"] < 0.2:
            # Drop immediate duplicate hallucination.
            return
        lines.append({"start": round(start, 2), "end": round(end, 2), "text": text})

    for seg in segments:
        if lang is None:
            lang = getattr(seg, "language", None)
        seg_text = (seg.text or "").strip()
        if seg.end:
            last_end = max(last_end, float(seg.end))
        if progress_cb and total_hint > 0:
            frac = max(0.0, min(1.0, float(seg.end or last_end) / total_hint))
            progress_cb(frac, "Распознавание текста…")
        if not seg_text:
            continue
        no_speech = float(getattr(seg, "no_speech_prob", 0.0) or 0.0)
        avg_logprob = float(getattr(seg, "avg_logprob", 0.0) or 0.0)
        if no_speech > 0.80 and avg_logprob < -0.85:
            continue
        if avg_logprob < -1.35 and no_speech > 0.55:
            continue
        words = [w for w in (getattr(seg, "words", None) or [])
                 if w is not None and w.word and w.start is not None and w.end is not None]
        if not words:
            flush()
            pending.append(_SimpleWord(seg_text, float(seg.start), float(seg.end)))
            flush()
            continue
        for w in words:
            gap = None
            if pending and w.start is not None:
                gap = float(w.start) - float(pending[-1].end)
            # Keep short fragments (even after a pause) attached to the phrase
            # that follows; splitting a single word into its own line reads badly.
            if pending and gap is not None and len(pending) >= 2 and gap > 1.6:
                flush()
            pending.append(w)
            text_so_far = _smart_join(pending)
            token = (w.word or "").strip()
            ends_sentence = bool(SENTENCE_END.search(token))
            ends_clause = token.endswith((",", ";", ":"))
            if (len(pending) >= MAX_WORDS_PER_LINE
                    or len(text_so_far) >= MAX_CHARS_PER_LINE
                    or (ends_sentence and len(pending) >= 2)
                    or (ends_clause and len(pending) >= 4)):
                flush()
        # Small pause between segments: keep short trailing words attached if
        # the sentence continues, otherwise flush.
        if pending and (SENTENCE_END.search(seg_text[-1:]) or
                        ((getattr(seg, "end", 0) or 0) - float(pending[-1].end) > 1.6
                         and len(pending) >= 2)):
            flush()
    flush()
    return lines, lang, lang_prob


class _SimpleWord:
    __slots__ = ("word", "start", "end")

    def __init__(self, word: str, start: float, end: float):
        self.word = word
        self.start = start
        self.end = end


def _vocal_energy(path: Path) -> tuple:
    import numpy as np
    import soundfile as sf
    info = sf.info(str(path))
    # Analyse up to the first 30 seconds + whole file RMS cheaply via blocks.
    rms_acc = 0.0
    peak = 0.0
    count = 0
    with sf.SoundFile(str(path)) as f:
        while True:
            block = f.read(44100 * 20, dtype="float32", always_2d=True)
            if len(block) == 0:
                break
            rms_acc += float(np.mean(block.astype(np.float64) ** 2)) * len(block)
            peak = max(peak, float(np.max(np.abs(block))))
            count += len(block)
    rms = (rms_acc / count) ** 0.5 if count else 0.0
    return rms, peak, float(info.frames) / float(info.samplerate or 44100)


def transcribe(song_id: str, cfg: Optional[AppConfig] = None, model_size: str = "small",
               language: Optional[str] = "auto",
               progress: Optional[Callable[[float, str], None]] = None) -> dict:
    """Transcribe the vocal stem of a song into timed lyric lines.

    progress(fraction 0..1, message).
    """
    cfg = cfg or get_config()
    if model_size not in WHISPER_MODELS:
        model_size = "small"

    def report(frac: float, msg: str) -> None:
        if progress:
            progress(max(0.0, min(1.0, frac)), msg)

    song_dir = cfg.songs_dir / song_id
    original = song_dir / "original.wav"
    vocals = song_dir / "stems" / "vocals.wav"
    source = vocals if vocals.exists() else original
    if not source.exists():
        raise RuntimeError("Аудиофайл трека не найден")
    used_vocals = source == vocals

    # Avoid hallucinating lyrics on instrumental tracks.
    if vocals.exists():
        rms, peak, duration = _vocal_energy(vocals)
        if peak < 0.009 or rms < 0.0011:
            report(1.0, "Вокал не обнаружен")
            return {
                "lines": [], "text": "", "language": None, "language_name": None,
                "language_probability": 0.0, "model": model_size, "source": "vocals",
                "duration": round(duration, 3), "generated_at": now_ts(),
                "message": "В треке не обнаружен вокал — распознавать нечего.",
                "instrumental": True,
            }
    else:
        import soundfile as sf
        duration = float(sf.info(str(source)).duration)

    report(0.0, f"Подготовка модели распознавания «{model_size}»…")

    def model_progress(frac: float, msg: str) -> None:
        report(0.02 + 0.43 * max(0.0, min(1.0, frac)), msg)

    report(0.02, f"Проверка модели распознавания «{model_size}»…")
    model = _get_whisper(cfg, model_size, model_progress)
    report(0.48, "Подготовка вокала…")

    # Decode ourselves and pass a 16 kHz mono float32 array to faster-whisper.
    # This avoids version-sensitive PyAV decode paths and works with every
    # WAV/FLAC file produced by the engine (even if PyAV was updated).
    import numpy as np
    import soundfile as sf
    import soxr

    audio, audio_sr = sf.read(str(source), dtype="float32", always_2d=True)
    if audio.shape[1] > 1:
        audio = audio.mean(axis=1, dtype=np.float32)
    else:
        audio = audio[:, 0]
    if audio_sr != 16000 and len(audio):
        audio = soxr.resample(audio, audio_sr, 16000, quality="HQ").astype(np.float32)
    audio = np.ascontiguousarray(audio, dtype=np.float32)
    report(0.49, "Распознавание вокала…")

    lang = None
    if language and language.strip().lower() not in ("auto", "", "none"):
        lang = language.strip().lower()
        if not re.match(r"^[a-z]{2,3}$", lang):
            lang = None

    def seg_progress(frac: float, msg: str) -> None:
        report(0.5 + 0.47 * max(0.0, min(1.0, frac)), msg)

    started = time.time()
    segments, info = model.transcribe(
        audio,
        language=lang,
        beam_size=5,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 450, "speech_pad_ms": 250},
        word_timestamps=True,
        condition_on_previous_text=False,
        temperature=[0.0, 0.2, 0.4, 0.6, 0.8, 1.0],
        no_speech_threshold=0.65,
        log_prob_threshold=-1.0,
        compression_ratio_threshold=2.4,
    )
    lines, _lang_from_segments, _ = _build_lines(
        segments, duration, progress_cb=seg_progress, total_hint=duration
    )
    # faster-whisper fills language fields on the info object while segments
    # are consumed, so read them only after the generator has been exhausted.
    detected_lang = getattr(info, "language", None) or lang
    lang_prob = float(getattr(info, "language_probability", 0.0) or 0.0)

    # Filter obvious hallucination repeats and overlapping lines.
    cleaned = []
    for line in lines:
        if cleaned and line["text"].strip().lower() == cleaned[-1]["text"].strip().lower():
            if line["start"] - cleaned[-1]["end"] < 0.6:
                continue
        if cleaned and line["start"] < cleaned[-1]["start"]:
            line["start"] = cleaned[-1]["start"]
        if line["end"] <= line["start"]:
            line["end"] = line["start"] + 0.4
        cleaned.append(line)

    text = "\n".join(l["text"] for l in cleaned).strip()
    report(0.99, "Сохранение текста…")
    result = {
        "lines": cleaned,
        "text": text,
        "language": detected_lang,
        "language_probability": round(lang_prob, 3),
        "model": model_size,
        "source": "vocals" if used_vocals else "original",
        "duration": round(duration, 3),
        "generated_at": now_ts(),
        "elapsed_sec": round(time.time() - started, 2),
        "instrumental": False,
    }
    if not cleaned:
        result["message"] = "Текст не распознан. Попробуйте модель побольше в настройках."
    else:
        result["message"] = None
    report(1.0, "Текст готов")
    return result
