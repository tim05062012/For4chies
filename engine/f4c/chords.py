"""Chord label formatting, cleanup and key naming helpers."""

from __future__ import annotations

from typing import List, Optional

PC_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
PC_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
ROOT_TO_PC = {
    "C": 0, "B#": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4,
    "Fb": 4, "F": 5, "E#": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8,
    "A": 9, "A#": 10, "Bb": 10, "B": 11, "Cb": 11,
}
QUALITY_MAP = {
    "maj": "",
    "min": "m",
    "maj7": "maj7",
    "min7": "m7",
    "minmaj7": "m(maj7)",
    "7": "7",
    "dim": "dim",
    "aug": "aug",
    "dim7": "dim7",
    "hdim7": "m7b5",
    "sus2": "sus2",
    "sus4": "sus4",
    "sus4(b7)": "7sus4",
    "7sus4": "7sus4",
    "min6": "m6",
    "maj6": "6",
    "6": "6",
    "9": "9",
    "maj9": "maj9",
    "min9": "m9",
    "11": "11",
    "min11": "m11",
    "13": "13",
    "maj13": "maj13",
    "min13": "m13",
}
SLASH_INTERVALS = {
    "3": 4, "b3": 3, "#3": 5, "5": 7, "b5": 6, "#5": 8,
    "b7": 10, "7": 11, "2": 2, "b2": 1, "4": 5, "6": 9, "b6": 8,
}

KEY_NAMES_RU = {
    "C": "До", "C#": "До-диез", "Db": "Ре-бемоль", "D": "Ре", "D#": "Ре-диез",
    "Eb": "Ми-бемоль", "E": "Ми", "F": "Фа", "F#": "Фа-диез", "Gb": "Соль-бемоль",
    "G": "Соль", "G#": "Соль-диез", "Ab": "Ля-бемоль", "A": "Ля", "A#": "Ля-диез",
    "Bb": "Си-бемоль", "B": "Си",
}


def format_chord_label(raw: Optional[str]) -> str:
    """Convert lv-chordia notation (C:maj/3, A:min7) into player-friendly labels."""
    if not raw:
        return "N.C"
    raw = raw.strip()
    if raw in ("N", "N.C", "N/C", "X"):
        return "N.C"
    # Already formatted (from tests or other providers): normalise colons.
    if ":" not in raw:
        return raw.replace(":maj", "").replace(":min", "m")
    root, rest = raw.split(":", 1)
    root = root.strip()
    slash = None
    if "/" in rest:
        rest, slash = rest.split("/", 1)
    quality_raw = rest.strip()
    quality = QUALITY_MAP.get(quality_raw, quality_raw)
    label = f"{root}{quality}"
    if slash:
        interval = SLASH_INTERVALS.get(slash.strip())
        pc = ROOT_TO_PC.get(root)
        if interval is not None and pc is not None:
            names = PC_FLAT if "b" in root else PC_SHARP
            bass = names[(pc + interval) % 12]
            if bass != root:
                label += f"/{bass}"
        elif slash.strip():
            label += f"/{slash.strip()}"
    return label


def clean_chords(results: List[dict], duration: float) -> List[dict]:
    """Format, drop no-chord gaps, merge repeats and clamp to the track length."""
    prepared = []
    for item in results or []:
        try:
            start = float(item.get("start_time", 0.0))
            end = float(item.get("end_time", 0.0))
        except (TypeError, ValueError):
            continue
        start = max(0.0, min(start, duration))
        end = max(0.0, min(end, duration))
        if end - start <= 0.005:
            continue
        label = format_chord_label(str(item.get("chord", "")))
        prepared.append([start, end, label])
    prepared.sort(key=lambda x: x[0])

    # Fill small gaps between segments so every moment has a chord if one existed.
    merged: List[list] = []
    for start, end, label in prepared:
        if label == "N.C":
            continue
        if merged:
            prev = merged[-1]
            if prev[2] == label and start - prev[1] <= 0.35:
                prev[1] = max(prev[1], end)
                continue
            if start - prev[1] <= 0.28:
                start = prev[1]
        merged.append([start, end, label])
    # Absorb very short flickers into their neighbours.
    out: List[list] = []
    for i, (start, end, label) in enumerate(merged):
        if end - start < 0.09 and out:
            # Prefer previous label for tiny blips.
            out[-1][1] = max(out[-1][1], end)
            continue
        if out and out[-1][2] == label and start - out[-1][1] <= 0.35:
            out[-1][1] = max(out[-1][1], end)
            continue
        if out and start < out[-1][1]:
            start = out[-1][1]
        if end - start <= 0.02:
            continue
        out.append([round(start, 3), round(end, 3), label])
    return [{"start": s, "end": e, "chord": c} for s, e, c in out]


def format_key(raw: str) -> str:
    """Normalize key labels such as 'C:maj' / 'A:min' to 'C' / 'Am'."""
    if not raw:
        return "C"
    if ":" in raw:
        root, mode = raw.split(":", 1)
        mode = mode.lower()
        suffix = "m" if mode.startswith("min") else ""
        return f"{root.strip()}{suffix}"
    return raw.strip()


def key_display(raw: str) -> dict:
    key = format_key(raw)
    minor = key.endswith("m") and not key.endswith("dim")
    root = key[:-1] if minor else key
    ru_root = KEY_NAMES_RU.get(root, root)
    name_ru = f"{ru_root} {'минор' if minor else 'мажор'}"
    return {"key": key, "key_root": root, "key_mode": "minor" if minor else "major",
            "key_name_ru": name_ru}


def transpose_chord_label(label: str, semitones: int) -> str:
    """Transpose a formatted chord label. Used by tests and optional server tools."""
    if semitones == 0 or not label or label == "N.C":
        return label
    main, *slash_parts = label.split("/")
    out = _transpose_part(main, semitones)
    for part in slash_parts:
        out += "/" + _transpose_part(part, semitones)
    return out


def _transpose_part(part: str, semitones: int) -> str:
    for root in sorted(ROOT_TO_PC.keys(), key=len, reverse=True):
        if part.startswith(root):
            rest = part[len(root):]
            pc = ROOT_TO_PC[root]
            # Keep accidental spelling style: flat roots stay flat, others sharp.
            names = PC_FLAT if "b" in root else PC_SHARP
            return names[(pc + semitones) % 12] + rest
    return part
