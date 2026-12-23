"""Small shared helpers."""

from __future__ import annotations

import json
import os
import re
import time as _time
from pathlib import Path
from typing import Any


def now_ts() -> float:
    return round(_time.time(), 3)


def read_json(path: Path, default: Any = None) -> Any:
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json(path: Path, data: Any) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".tmp{os.getpid()}")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    # On Windows, an atomic replace fails with PermissionError while another
    # process (antivirus, indexer, file watcher) briefly holds the destination
    # open. Retry a few times before falling back to a direct write.
    last_err: Exception | None = None
    for attempt in range(10):
        try:
            os.replace(tmp, path)
            return
        except PermissionError as exc:
            last_err = exc
            _time.sleep(0.04 * (attempt + 1))
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    except Exception:
        raise last_err if last_err is not None else RuntimeError("write failed")
    finally:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass


_WIN_BAD = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def sanitize_filename(name: str, fallback: str = "track", max_len: int = 80) -> str:
    name = (name or "").strip()
    name = _WIN_BAD.sub("_", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    if not name:
        name = fallback
    if name.upper() in _RESERVED:
        name = "_" + name
    return name[:max_len].rstrip(" .") or fallback


def clean_title_from_filename(filename: str) -> str:
    stem = Path(filename).stem
    stem = re.sub(r"^\s*\d{1,3}\s*[-._)]\s*", "", stem)  # leading track number
    stem = stem.replace("_", " ").strip()
    stem = re.sub(r"\s+", " ", stem)
    return stem or "Без названия"


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def human_size(num_bytes: int) -> str:
    value = float(num_bytes)
    for unit in ("Б", "КБ", "МБ", "ГБ"):
        if value < 1024 or unit == "ГБ":
            return f"{value:.0f} {unit}" if unit in ("Б", "КБ") else f"{value:.1f} {unit}"
        value /= 1024
    return f"{num_bytes} Б"
