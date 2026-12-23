"""Generate Android launcher icons from the For4chies brand mark."""

from __future__ import annotations

from pathlib import Path

from PIL import Image

from make_icon import make_icon

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "android" / "app" / "src" / "main" / "res"

DENSITIES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}


def main() -> None:
    logo = make_icon(1024)
    # Crop transparent margin slightly for a fuller launcher icon.
    bbox = logo.getbbox()
    logo_c = logo.crop(bbox) if bbox else logo
    for density, size in DENSITIES.items():
        folder = RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        # Legacy square + round icons
        legacy = logo_c.resize((size, size), Image.LANCZOS)
        legacy.save(folder / "ic_launcher.png")
        legacy.save(folder / "ic_launcher_round.png")
        # Adaptive foreground: 108dp canvas with the mark at ~68% (safe zone).
        fg_size = int(round(size * 108 / 48))
        fg = Image.new("RGBA", (fg_size, fg_size), (0, 0, 0, 0))
        inner = int(fg_size * 0.66)
        mark = logo_c.resize((inner, inner), Image.LANCZOS)
        fg.alpha_composite(mark, ((fg_size - inner) // 2, (fg_size - inner) // 2))
        fg.save(folder / "ic_launcher_foreground.png")
    (RES / "values" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#080A0F</color>\n</resources>\n',
        encoding="utf-8",
    )
    print("Android icons written to", RES)


if __name__ == "__main__":
    main()
