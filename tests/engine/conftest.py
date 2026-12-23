import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
ENGINE = ROOT / "engine"
if str(ENGINE) not in sys.path:
    sys.path.insert(0, str(ENGINE))


@pytest.fixture(scope="session")
def project_root() -> Path:
    return ROOT


@pytest.fixture(scope="session")
def synthetic_wav(tmp_path_factory) -> Path:
    """8 seconds, 120 BPM, chords C - G - Am - F with kick/snare/hats."""
    import soundfile as sf

    sr = 44100
    bpm = 120
    beat = 60.0 / bpm
    bars = 4
    dur = bars * 4 * beat
    n = int(sr * dur)
    y = np.zeros(n, dtype=np.float64)
    chords = {
        "C": [48, 52, 55, 60],
        "G": [43, 47, 50, 55],
        "Am": [45, 48, 52, 57],
        "F": [41, 45, 48, 53],
    }
    for bar, name in enumerate(["C", "G", "Am", "F"]):
        st = int(bar * 4 * beat * sr)
        en = int((bar + 1) * 4 * beat * sr)
        tt = np.arange(en - st) / sr
        for note in chords[name]:
            f = 440.0 * 2 ** ((note - 69) / 12)
            env = (1 - np.exp(-tt * 40)) * np.exp(-tt * 0.9)
            y[st:en] += 0.09 * env * (np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(4 * np.pi * f * tt))
        fb = 440.0 * 2 ** ((chords[name][0] - 24 - 69) / 12)
        y[st:en] += 0.16 * (1 - np.exp(-tt * 25)) * np.exp(-tt * 2.0) * np.sin(2 * np.pi * fb * tt)
    rng = np.random.default_rng(7)
    for b in range(bars * 4):
        pos = int(b * beat * sr)
        m = int(0.1 * sr)
        tt = np.arange(m) / sr
        if b % 2 == 0:
            y[pos:pos + m] += 0.5 * np.sin(2 * np.pi * (55 + 85 * np.exp(-tt * 35)) * tt) * np.exp(-tt * 22)
        else:
            y[pos:pos + m] += 0.25 * rng.standard_normal(m) * np.exp(-tt * 38)
    y = np.clip(y, -1, 1).astype(np.float32)
    path = tmp_path_factory.mktemp("audio") / "synthetic.wav"
    sf.write(str(path), np.stack([y, y], axis=1), sr, subtype="PCM_16")
    return path
