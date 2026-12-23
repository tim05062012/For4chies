"""Generate Android launcher icons from the For4chies brand mark.

- Legacy icons (mipmap-*dpi/ic_launcher.png, ic_launcher_round.png) reuse the rounded
  gradient tile from make_icon().
- Adaptive foregrounds (mipmap-*dpi/ic_launcher_foreground.png) are full-bleed gradient
  squares with the waveform glyph scaled into the ~62% adaptive safe zone, so launchers
  can mask them into any shape (circle, squircle, rounded square) without clipping.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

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

# Glyph geometry in the 48x48 brand grid (same numbers as make_icon.py).
PILLARS = [
    (12.6, 19.5, 4.0, 9.0, 255),
    (18.8, 13.2, 4.0, 21.6, 255),
    (25.0, 17.0, 4.0, 14.0, 245),
    (31.2, 10.8, 4.0, 26.4, 238),
]
DOT = (39.0, 14.0, 2.25, (201, 255, 248, 255))
GLYPH_CX = 26.925  # centre of the combined pillars + dot bounding box (48-grid)
GLYPH_CY = 24.0
GLYPH_SPAN = 28.65  # width of that bounding box in grid units


def _lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def make_adaptive_foreground(canvas: int, safe_fraction: float = 0.62) -> Image.Image:
    """Full-bleed brand gradient with the waveform glyph centred in the safe zone."""
    s = canvas
    img = Image.new("RGBA", (s, s), (0, 0, 0, 255))
    px = img.load()
    c0, c1, c2, c3 = (139, 108, 255), (91, 140, 255), (34, 211, 238), (34, 211, 238)
    for y in range(s):
        for x in range(s):
            t = (x + y) / (2 * s - 2)
            if t < 0.45:
                c = _lerp(c0, c1, t / 0.45)
            elif t < 0.8:
                c = _lerp(c1, c2, (t - 0.45) / 0.35)
            else:
                c = _lerp(c2, c3, (t - 0.8) / 0.2)
            light = max(0.0, 1.0 - ((x / s) * 0.75 + (y / s) * 0.9)) * 0.20
            c = tuple(min(255, int(v + (255 - v) * light)) for v in c)
            px[x, y] = (*c, 255)

    unit = s * safe_fraction / GLYPH_SPAN
    ox, oy = s / 2.0 - GLYPH_CX * unit, s / 2.0 - GLYPH_CY * unit

    layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for (x, y, w, h, alpha) in PILLARS:
        x0, y0 = ox + x * unit, oy + y * unit
        x1, y1 = ox + (x + w) * unit, oy + (y + h) * unit
        d.rounded_rectangle([x0, y0, x1, y1], radius=(w * unit) / 2.0, fill=(255, 255, 255, alpha))
    dx, dy, dr, dcol = DOT
    cx, cy, rr = ox + dx * unit, oy + dy * unit, dr * unit
    d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=dcol)
    img.alpha_composite(layer)
    return img


def main() -> None:
    logo = make_icon(1024)
    bbox = logo.getbbox()
    logo_c = logo.crop(bbox) if bbox else logo
    for density, size in DENSITIES.items():
        folder = RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        # Legacy square + round icons (Android 7 and older launchers)
        legacy = logo_c.resize((size, size), Image.LANCZOS)
        legacy.save(folder / "ic_launcher.png")
        legacy.save(folder / "ic_launcher_round.png")
        # Adaptive foreground: 108dp canvas, full-bleed gradient, glyph in the safe zone.
        fg_size = int(round(size * 108 / 48))
        fg = make_adaptive_foreground(fg_size)
        fg.save(folder / "ic_launcher_foreground.png")
    (RES / "values" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#080A0F</color>\n</resources>\n',
        encoding="utf-8",
    )
    print("Android icons written to", RES)


if __name__ == "__main__":
    main()
