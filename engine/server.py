"""For4chies local engine entry point.

Usage:
    python server.py --port 8756 --data-dir <userData> [--engine-dir <dir>]
                     [--web-dir <built ui>] [--token <secret>] [--version 1.0.0]
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="For4chies audio engine")
    parser.add_argument("--port", type=int, default=8756)
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("--engine-dir", default=str(HERE))
    parser.add_argument("--web-dir", default="")
    parser.add_argument("--token", default="")
    parser.add_argument("--version", default="1.0.0")
    parser.add_argument("--dev", action="store_true")
    return parser.parse_args(argv)


def configure_environment(data_dir: Path, engine_dir: Path) -> None:
    # Keep all model caches local to the app's data dir.
    os.environ.setdefault("HF_HOME", str(data_dir / "models" / "hf"))
    os.environ.setdefault("TORCH_HOME", str(data_dir / "models" / "torch"))
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    os.environ.setdefault("DO_NOT_TRACK", "1")
    os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    # lv-chordia ships legacy pickle checkpoints; allow loading its trusted
    # bundled weights on PyTorch versions where weights_only=True is default.
    os.environ.setdefault("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD", "1")
    os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")
    # The engine ships CPU builds. Allow opt-in CUDA for developers with a
    # compatible torch install (must be set before process start).
    if os.environ.get("F4C_USE_CUDA", "0") != "1":
        os.environ["CUDA_VISIBLE_DEVICES"] = ""
    os.environ["F4C_DATA_DIR"] = str(data_dir)
    os.environ["F4C_ENGINE_DIR"] = str(engine_dir)


def main(argv=None) -> int:
    args = parse_args(argv)
    data_dir = Path(args.data_dir).expanduser().resolve()
    engine_dir = Path(args.engine_dir).expanduser().resolve()
    web_dir = Path(args.web_dir).expanduser().resolve() if args.web_dir else None
    data_dir.mkdir(parents=True, exist_ok=True)
    configure_environment(data_dir, engine_dir)

    import uvicorn

    from f4c.api import create_app
    from f4c.config import AppConfig, resolve_ffmpeg, set_config
    from f4c.pipeline import Pipeline
    from f4c.store import SongStore

    cfg = AppConfig(
        data_dir=data_dir,
        engine_dir=engine_dir,
        version=args.version,
        token=args.token or "",
        port=args.port,
        web_dir=web_dir,
        device="cpu",
        ffmpeg=resolve_ffmpeg(engine_dir),
        dev=bool(args.dev),
    )
    set_config(cfg)
    store = SongStore(cfg)
    pipeline = Pipeline(cfg, store)
    app = create_app(cfg, store, pipeline)
    print(f"[for4chies] engine {cfg.version} ready on http://127.0.0.1:{cfg.port} "
          f"(ffmpeg={cfg.ffmpeg}, data={cfg.data_dir})", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=cfg.port, log_level="warning", access_log=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
