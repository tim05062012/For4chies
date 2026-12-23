"""Download the bundled open-source model weights into engine/models.

The release build step runs this script so the installed app works offline
for stem separation, tempo/beat tracking and chord recognition.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))

from f4c.config import AppConfig  # noqa: E402
from f4c.models import (BEAT_THIS_FILENAME, BEAT_THIS_URL, DEMUCS_FILES,  # noqa: E402
                        beat_this_dir, beat_this_checkpoint, demucs_dir, download_demucs)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def download_beat_this(engine_dir: Path) -> Path:
    dest = beat_this_dir(cfg(engine_dir)) / BEAT_THIS_FILENAME
    if dest.exists() and dest.stat().st_size > 10_000_000:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    # Prefer a copy from a local cache if present (fast + offline friendly).
    caches = [
        ROOT / ".models" / "torch" / "hub" / "checkpoints" / BEAT_THIS_FILENAME,
        Path(os.environ.get("TORCH_HOME", Path.home() / ".cache" / "torch")) / "hub" / "checkpoints" / BEAT_THIS_FILENAME,
    ]
    for c in caches:
        if c.exists() and c.stat().st_size > 10_000_000:
            print(f"Copying cached Beat This checkpoint from {c}")
            shutil.copy2(c, dest)
            return dest
    import requests
    part = dest.with_suffix(".ckpt.part")
    print(f"Downloading Beat This checkpoint: {BEAT_THIS_URL}")
    with requests.get(BEAT_THIS_URL, stream=True, timeout=120) as r:
        r.raise_for_status()
        total = int(r.headers.get("Content-Length") or 0)
        done = 0
        with open(part, "wb") as f:
            for chunk in r.iter_content(1024 * 512):
                if not chunk:
                    continue
                f.write(chunk)
                done += len(chunk)
                if total and done // (10 * 1024 * 1024) != (done - len(chunk)) // (10 * 1024 * 1024):
                    print(f"  {done // 1048576} / {total // 1048576} MB")
    os.replace(part, dest)
    return dest


def cfg(engine_dir: Path) -> AppConfig:
    return AppConfig(data_dir=ROOT / ".dev-data", engine_dir=engine_dir)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine-dir", default=str(ROOT / "engine"))
    args = parser.parse_args()
    engine_dir = Path(args.engine_dir).resolve()
    c = cfg(engine_dir)

    print("== Demucs HTDemucs v4 ==")
    if not (demucs_dir(c) / "htdemucs.yaml").exists() and not (demucs_dir(c) / "955717e8.safetensors").exists():
        # Try copying from the standard Hugging Face cache (our dev machine).
        hf = Path(os.environ.get("HF_HOME", Path.home() / ".cache" / "huggingface"))
        snaps = list((hf / "hub" / "models--adefossez--HTDemucs" / "snapshots").glob("*"))
        if snaps:
            d = demucs_dir(c)
            d.mkdir(parents=True, exist_ok=True)
            for name in DEMUCS_FILES:
                src = snaps[0] / name
                if src.exists():
                    print(f"Copying cached {name}")
                    shutil.copy2(src, d / name)
    download_demucs(c, lambda done, total: None)
    for name in DEMUCS_FILES:
        p = demucs_dir(c) / name
        print(f"  {name}: {p.stat().st_size / 1048576:.1f} MB  sha256={sha256(p)[:16]}…")

    print("== Beat This! ==")
    b = download_beat_this(engine_dir)
    print(f"  {b.name}: {b.stat().st_size / 1048576:.1f} MB  sha256={sha256(b)[:16]}…")

    print("Models are ready in", engine_dir / "models")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
