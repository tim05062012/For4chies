import shutil
from pathlib import Path

import pytest

from f4c.audio import compute_peaks, convert_to_wav, encode_audio, mix_wav_files, probe_metadata, wav_stats
from f4c.chords import clean_chords, format_chord_label, key_display, transpose_chord_label
from f4c.config import AppConfig, resolve_ffmpeg, set_config
from f4c.lyrics import _smart_join, _SimpleWord
from f4c.util import clean_title_from_filename, sanitize_filename


def test_chord_formatting():
    assert format_chord_label("C:maj") == "C"
    assert format_chord_label("A:min") == "Am"
    assert format_chord_label("F#:min7") == "F#m7"
    assert format_chord_label("B:hdim7") == "Bm7b5"
    assert format_chord_label("C:maj7") == "Cmaj7"
    assert format_chord_label("C:sus4(b7)") == "C7sus4"
    assert format_chord_label("C:maj/3") == "C/E"
    assert format_chord_label("C:min/b3") == "Cm/D#"
    assert format_chord_label("N") == "N.C"
    assert format_chord_label("C:maj/5") == "C/G"


def test_transpose_and_key():
    assert transpose_chord_label("C", 2) == "D"
    assert transpose_chord_label("Am", 1) == "A#m"
    assert transpose_chord_label("C/E", 2) == "D/F#"
    assert transpose_chord_label("Bb", 2) == "C"
    assert transpose_chord_label("N.C", 3) == "N.C"
    k = key_display("A:min")
    assert k["key"] == "Am" and k["key_mode"] == "minor"
    assert "минор" in k["key_name_ru"]
    assert key_display("C:maj")["key"] == "C"


def test_clean_chords_merges_and_drops_noise():
    duration = 20.0
    raw = [
        {"start_time": 0.0, "end_time": 0.2, "chord": "N"},
        {"start_time": 0.2, "end_time": 2.0, "chord": "C:maj"},
        {"start_time": 2.0, "end_time": 2.1, "chord": "N"},
        {"start_time": 2.1, "end_time": 4.0, "chord": "C:maj"},  # split by short gap
        {"start_time": 4.0, "end_time": 4.06, "chord": "D:min"},  # tiny blip
        {"start_time": 4.06, "end_time": 6.0, "chord": "G:maj"},
        {"start_time": 6.0, "end_time": 25.0, "chord": "A:min"},
    ]
    out = clean_chords(raw, duration)
    assert [c["chord"] for c in out] == ["C", "G", "Am"]
    assert out[0]["start"] == 0.2 and out[0]["end"] == 4.06
    assert out[-1]["end"] == 20.0


def test_smart_join():
    words = [
        _SimpleWord(" Hello", 0, 1),
        _SimpleWord(" world", 1, 2),
        _SimpleWord(",", 2, 2.1),
        _SimpleWord(" it's", 2.1, 3),
        _SimpleWord(" fine", 3, 4),
        _SimpleWord(".", 4, 4.1),
    ]
    assert _smart_join(words) == "Hello world, it's fine."


def test_filenames():
    cleaned = sanitize_filename('a/b:c*?"<>|')
    assert cleaned.startswith("a_b_c") and not any(ch in cleaned for ch in '/:*?"<>|')
    assert sanitize_filename("CON") == "_CON"
    assert clean_title_from_filename("01 - My_Song.wav") == "My Song"


def test_audio_helpers(synthetic_wav: Path, tmp_path: Path):
    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg is not available in PATH")
    root = Path(__file__).resolve().parents[2]
    engine_dir = root / "engine"
    cfg = AppConfig(data_dir=tmp_path / "data", engine_dir=engine_dir, ffmpeg=resolve_ffmpeg(engine_dir), dev=True)
    set_config(cfg)
    meta = probe_metadata(synthetic_wav, "Artist - Song.wav")
    assert meta["title"] == "Song"
    assert meta["artist"] == "Artist"
    wav = tmp_path / "converted.wav"
    convert_to_wav(synthetic_wav, wav)
    st = wav_stats(wav)
    assert abs(st["duration"] - 8.0) < 0.05
    assert st["channels"] == 2 and st["sample_rate"] == 44100
    peaks = compute_peaks(wav, buckets=200)
    assert len(peaks) == 200
    assert 0.95 <= max(peaks) <= 1.0
    mp3 = encode_audio(wav, tmp_path / "out", "mp3")
    assert mp3.exists() and mp3.stat().st_size > 10_000
    mixed = mix_wav_files([(wav, 0.5), (wav, 0.5)], tmp_path / "mix.wav")
    assert mixed.exists()
    st2 = wav_stats(mixed)
    assert st2["duration"] > 7.9
