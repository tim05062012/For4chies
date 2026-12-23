"""Build the self-contained Python engine that ships with the desktop app.

Result: engine-dist/
    python/      portable CPython 3.12 with CPU PyTorch + all dependencies
    app/         server.py + f4c package
    models/      bundled HTDemucs + Beat This checkpoints
    bin/         ffmpeg.exe
    web/         built renderer (Vite dist)

Usage:
    python scripts/build_engine.py               # full build
    python scripts/build_engine.py --app-only    # refresh app/web/models/ffmpeg only
    python scripts/build_engine.py --clean       # wipe engine-dist first
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".engine-cache"
DIST = ROOT / "engine-dist"
ENGINE = ROOT / "engine"
WEB = ROOT / "dist"
REQUIREMENTS = ROOT / "scripts" / "requirements-engine.txt"

PYTHON_VERSION = "3.12.16"
PYTHON_URL = (
    "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/"
    "cpython-3.12.16%2B20261215-x86_64-pc-windows-msvc-install_only.tar.gz"
)
TORCH_SPEC = "torch==2.16.0"
LV_CHORDIA_COMMIT = "91f77c5f829cf5839b7a28af84728153eebd7a53"
LV_CHORDIA_SPEC = f"lv-chordia @ git+https://github.com/openmirlab/lv-chordia.git@{LV_CHORDIA_COMMIT}"
FFMPEG_GYAN_URL = "https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip"


def log(msg: str) -> None:
    print(f"[build-engine] {msg}", flush=True)


def run(cmd, env=None, check=True, capture=False):
    log("$ " + " ".join(str(c) for c in cmd))
    merged = os.environ.copy()
    merged.update({"PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"})
    if env:
        merged.update(env)
    if capture:
        proc = subprocess.run(cmd, env=merged, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
        if proc.stdout:
            print(proc.stdout)
        if check and proc.returncode != 0:
            raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(str(c) for c in cmd)}")
        return proc
    proc = subprocess.run(cmd, env=merged)
    if check and proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(str(c) for c in cmd)}")
    return proc


def download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 1_000_000:
        log(f"using cached download: {dest.name} ({dest.stat().st_size / 1048576:.1f} MB)")
        return
    log(f"downloading {url}")
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "For4chies-build/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        total = int(r.headers.get("Content-Length") or 0)
        done = 0
        last = 0
        while True:
            chunk = r.read(1024 * 512)
            if not chunk:
                break
            f.write(chunk)
            done += len(chunk)
            if done - last > 20 * 1048576:
                last = done
                log(f"  {done / 1048576:.0f}/{total / 1048576:.0f} MB")
    os.replace(tmp, dest)


def prepare_python() -> Path:
    py_dir = DIST / "python"
    py = py_dir / "python.exe"
    if py.exists():
        return py
    if py_dir.exists():
        shutil.rmtree(py_dir, ignore_errors=True)
    tar_path = CACHE / "python.tar.gz"
    download(PYTHON_URL, tar_path)
    extract_dir = CACHE / "python-x"
    if not (extract_dir / "python" / "python.exe").exists():
        if extract_dir.exists():
            shutil.rmtree(extract_dir, ignore_errors=True)
        extract_dir.mkdir(parents=True, exist_ok=True)
        log("extracting Python standalone")
        with tarfile.open(tar_path, "r:gz") as tf:
            tf.extractall(extract_dir)
    src = extract_dir / "python"
    if not (src / "python.exe").exists():
        raise RuntimeError("Portable Python archive did not contain python/python.exe")
    log(f"copying portable Python ({PYTHON_VERSION}) to engine-dist/python")
    shutil.copytree(src, py_dir)
    return py


def install_dependencies(py: Path) -> None:
    log("installing CPU PyTorch")
    run([str(py), "-m", "pip", "install", "--no-cache-dir", "--disable-pip-version-check",
         "--index-url", "https://download.pytorch.org/whl/cpu", TORCH_SPEC])
    log("installing engine requirements")
    run([str(py), "-m", "pip", "install", "--no-cache-dir", "--disable-pip-version-check",
         "-r", str(REQUIREMENTS)])
    log("installing lv-chordia (pinned)")
    run([str(py), "-m", "pip", "install", "--no-cache-dir", "--disable-pip-version-check",
         "--no-deps", LV_CHORDIA_SPEC])
    log("verifying imports")
    code = (
        "import torch, demucs, librosa, soundfile, soxr, fastapi, uvicorn, mutagen, faster_whisper, "
        "onnxruntime, ctranslate2, beat_this, lv_chordia, pydub, pretty_midi, requests; "
        "print('torch', torch.__version__, 'cuda', torch.cuda.is_available()); "
        "print('faster_whisper', faster_whisper.__version__, 'ct2', ctranslate2.__version__); "
        "print('imports OK')"
    )
    run([str(py), "-c", code], env={"CUDA_VISIBLE_DEVICES": ""})


def ensure_ffmpeg() -> Path:
    bin_dir = DIST / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    target = bin_dir / "ffmpeg.exe"
    cached = sorted(glob.glob(str(CACHE / "iio" / "x" / "**" / "ffmpeg*.exe"), recursive=True))
    if not cached:
        # Download the imageio-ffmpeg wheel from PyPI (reliable mirror of the
        # same essentials build) and extract its ffmpeg binary.
        wheel_dir = CACHE / "iio"
        wheel_dir.mkdir(parents=True, exist_ok=True)
        if not list(wheel_dir.glob("*.whl")):
            py = shutil.which(sys.executable) or sys.executable
            run([py, "-m", "pip", "download", "imageio-ffmpeg", "--no-deps", "-d", str(wheel_dir), "-q"])
        for whl in wheel_dir.glob("*.whl"):
            with zipfile.ZipFile(whl) as zf:
                zf.extractall(wheel_dir / "x")
        cached = sorted(glob.glob(str(CACHE / "iio" / "x" / "**" / "ffmpeg*.exe"), recursive=True))
    if not cached:
        gyan = sorted(glob.glob(str(CACHE / "ffmpeg-x" / "**" / "ffmpeg.exe"), recursive=True))
        cached = gyan
    if not cached:
        zip_path = CACHE / "ffmpeg-essentials.zip"
        download(FFMPEG_GYAN_URL, zip_path)
        ex = CACHE / "ffmpeg-x"
        with zipfile.ZipFile(zip_path) as zf:
            zf.extractall(ex)
        cached = sorted(glob.glob(str(ex / "**" / "ffmpeg.exe"), recursive=True))
    if not cached:
        system = shutil.which("ffmpeg")
        if not system:
            raise RuntimeError("Could not find or download ffmpeg.exe")
        cached = [system]
    log(f"bundling ffmpeg: {cached[0]} ({Path(cached[0]).stat().st_size / 1048576:.1f} MB)")
    shutil.copy2(cached[0], target)
    return target


def copy_models() -> None:
    target = DIST / "models"
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    target.mkdir(parents=True, exist_ok=True)
    demucs_src = ENGINE / "models" / "demucs" / "htdemucs"
    needed = [demucs_src / "htdemucs.yaml", *sorted(demucs_src.glob("*.safetensors"))]
    if not needed[0].exists() or not needed[1].exists():
        raise RuntimeError("Missing Demucs weights. Run `python scripts/fetch_models.py` first.")
    shutil.copytree(demucs_src, target / "demucs" / "htdemucs")
    beat_src = ENGINE / "models" / "beat_this" / "beat_this-final0.ckpt"
    if not beat_src.exists():
        raise RuntimeError("Missing Beat This checkpoint. Run `python scripts/fetch_models.py` first.")
    (target / "beat_this").mkdir(parents=True, exist_ok=True)
    shutil.copy2(beat_src, target / "beat_this" / beat_src.name)
    for p in sorted(target.rglob("*")):
        if p.is_file():
            log(f"  model: {p.relative_to(target)} ({p.stat().st_size / 1048576:.1f} MB)")


def copy_app_and_web() -> None:
    app_dir = DIST / "app"
    if app_dir.exists():
        shutil.rmtree(app_dir, ignore_errors=True)
    app_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ENGINE / "server.py", app_dir / "server.py")
    ignore = shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo", ".pytest_cache")
    shutil.copytree(ENGINE / "f4c", app_dir / "f4c", ignore=ignore)
    log("copied engine/app")

    web_dir = DIST / "web"
    if not (WEB / "index.html").exists():
        log("WARNING: dist/index.html not found — run `npm run build:renderer` first; skipping web copy")
        return
    if web_dir.exists():
        shutil.rmtree(web_dir, ignore_errors=True)
    shutil.copytree(WEB, web_dir)
    if not (web_dir / "soundtouch-processor.js").exists():
        src = ROOT / "public" / "soundtouch-processor.js"
        if src.exists():
            shutil.copy2(src, web_dir / "soundtouch-processor.js")
    log("copied engine/web")


def trim_runtime() -> None:
    """Remove caches, tests and C++ headers not needed at runtime (saves ~300 MB)."""
    py_dir = DIST / "python"
    site = py_dir / "Lib" / "site-packages"
    freed = 0
    for cache in list(py_dir.rglob("__pycache__")):
        try:
            for f in cache.rglob("*"):
                if f.is_file():
                    freed += f.stat().st_size
            shutil.rmtree(cache, ignore_errors=True)
        except OSError:
            pass
    for path in (
        py_dir / "Lib" / "test",
        py_dir / "Lib" / "idlelib",
        py_dir / "Lib" / "turtledemo",
        site / "torch" / "include",
        site / "torch" / "test",
    ):
        if path.exists():
            try:
                freed += sum(f.stat().st_size for f in path.rglob("*") if f.is_file())
                shutil.rmtree(path, ignore_errors=True)
            except OSError:
                pass
    for pyc in list(py_dir.rglob("*.pyc")):
        try:
            pyc.unlink()
        except OSError:
            pass
    # FFmpeg's ffplay/ffprobe are not shipped; only ffmpeg.exe was copied.
    log(f"trimmed runtime caches/tests (~{freed / 1048576:.0f} MB)")


def write_manifest() -> None:
    total = 0
    count = 0
    for p in DIST.rglob("*"):
        if p.is_file():
            total += p.stat().st_size
            count += 1
    pkg = {}
    try:
        pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    except Exception:
        pass
    manifest = {
        "product": "For4chies",
        "version": pkg.get("version", "1.0.0"),
        "built_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "python": PYTHON_VERSION,
        "torch": "2.16.0+cpu",
        "lv_chordia_commit": LV_CHORDIA_COMMIT,
        "files": count,
        "size_mb": round(total / 1048576, 1),
    }
    (DIST / "engine-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    log(f"engine-dist ready: {manifest['files']} files, {manifest['size_mb']} MB")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--clean", action="store_true", help="remove engine-dist before building")
    parser.add_argument("--refresh-runtime", action="store_true", help="reinstall the portable Python runtime")
    parser.add_argument("--app-only", action="store_true", help="skip Python runtime installation")
    parser.add_argument("--skip-ffmpeg", action="store_true")
    parser.add_argument("--skip-models", action="store_true")
    args = parser.parse_args()

    CACHE.mkdir(parents=True, exist_ok=True)
    if args.clean and DIST.exists():
        log("cleaning engine-dist")
        shutil.rmtree(DIST, ignore_errors=True)
    DIST.mkdir(parents=True, exist_ok=True)

    if not args.app_only:
        if args.refresh_runtime and (DIST / "python").exists():
            shutil.rmtree(DIST / "python", ignore_errors=True)
        py = prepare_python()
        site_packages = DIST / "python" / "Lib" / "site-packages"
        ready = all((site_packages / name).exists() for name in
                    ("torch", "lv_chordia", "beat_this", "faster_whisper", "demucs"))
        if not ready:
            install_dependencies(py)
        else:
            log("portable Python runtime already has dependencies (use --refresh-runtime to reinstall)")
    else:
        if not (DIST / "python" / "python.exe").exists():
            raise RuntimeError("engine-dist/python is missing; run a full build first (without --app-only)")
        log("app-only build: skipping pip install")

    if not args.skip_ffmpeg:
        ensure_ffmpeg()
    if not args.skip_models:
        copy_models()
    copy_app_and_web()
    trim_runtime()
    write_manifest()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
