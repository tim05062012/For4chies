"""Generate the For4chies app icon (PNG + multi-size ICO) with Pillow."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
PUBLIC = ROOT / "public"


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def make_icon(size: int = 1024) -> Image.Image:
    s = size
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    # Diagonal gradient on a rounded square mask.
    grad = Image.new("RGBA", (s, s))
    px = grad.load()
    c0, c1, c2, c3 = (139, 108, 255), (91, 140, 255), (34, 211, 238), (34, 211, 238)
    for y in range(s):
        for x in range(s):
            t = (x + y) / (2 * s - 2)
            if t < 0.45:
                c = lerp(c0, c1, t / 0.45)
            elif t < 0.8:
                c = lerp(c1, c2, (t - 0.45) / 0.35)
            else:
                c = lerp(c2, c3, (t - 0.8) / 0.2)
            # subtle top-left light
            light = max(0.0, 1.0 - ((x / s) * 0.75 + (y / s) * 0.9)) * 0.20
            c = tuple(min(255, int(v + (255 - v) * light)) for v in c)
            px[x, y] = (*c, 255)

    margin = int(s * 0.045)
    radius = int(s * 0.26)
    mask = Image.new("L", (s, s), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([margin, margin, s - margin, s - margin], radius=radius, fill=255)
    # soft drop shadow behind icon
    shadow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([margin, margin + int(s * 0.025), s - margin, s - margin + int(s * 0.025)],
                         radius=radius, fill=(0, 0, 0, 120))
    shadow = shadow.filter(ImageFilter.GaussianBlur(int(s * 0.035)))
    img.alpha_composite(shadow)
    img.paste(grad, (0, 0), mask)

    # glass highlight arc along the top-left
    hl = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    hd.ellipse([int(-s * 0.35), int(-s * 0.55), int(s * 0.95), int(s * 0.45)], fill=(255, 255, 255, 38))
    hl.putalpha(Image.composite(hl.getchannel("A"), Image.new("L", (s, s), 0), mask))
    img.alpha_composite(hl)

    d = ImageDraw.Draw(img)
    # Four white waveform pillars (matches the in-app brand mark, viewBox 48x48).
    def rect(x, y, w, h, r, fill=(255, 255, 255, 255)):
        k = s / 48.0
        x0, y0, x1, y1 = margin + x * k, margin + y * k, margin + (x + w) * k, margin + (y + h) * k
        d.rounded_rectangle([x0, y0, x1, y1], radius=r * k, fill=fill)

    # Coordinates are in the 48x48 logo grid (with x/y offset by margin converted to grid units).
    m_grid = 0.045 * 48  # ~2.16
    inner = 48 - 2 * m_grid

    def gx(x):
        return x

    # In logo-mark coordinates x in [2, 46] maps to [m_grid, 48-m_grid]; compute scaled coords.
    def g(x):
        return (x - 2.0) / 44.0 * inner + m_grid

    def gr(v):
        return v / 44.0 * inner

    for (x, y, w, h, alpha) in [
        (12.6, 19.5, 4.0, 9.0, 255),
        (18.8, 13.2, 4.0, 21.6, 255),
        (25.0, 17.0, 4.0, 14.0, 245),
        (31.2, 10.8, 4.0, 26.4, 238),
    ]:
        k = s / 48.0
        x0 = g(x) * k
        y0 = g(y) * k
        x1 = g(x + w) * k
        y1 = g(y + h) * k
        d.rounded_rectangle([x0, y0, x1, y1], radius=gr(w) * k / 2, fill=(255, 255, 255, alpha))

    # Mint accent dot.
    k = s / 48.0
    cx, cy = g(39.0) * k, g(14.0) * k
    rr = gr(2.25) * k
    d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(201, 255, 248, 255))
    return img


def main() -> None:
    BUILD.mkdir(parents=True, exist_ok=True)
    PUBLIC.mkdir(parents=True, exist_ok=True)
    logo = make_icon(1024)
    # Crop transparent padding a bit: keep full canvas so Windows icon has consistent shape.
    logo.resize((512, 512), Image.LANCZOS).save(BUILD / "icon.png")
    logo.resize((256, 256), Image.LANCZOS).save(BUILD / "icon-256.png")
    logo.resize((64, 64), Image.LANCZOS).save(PUBLIC / "icon.png")
    # Multi-resolution ICO
    sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)]
    base = logo.resize((256, 256), Image.LANCZOS)
    base.save(BUILD / "icon.ico", format="ICO", sizes=sizes)
    # Also a 512 png for potential store/readme usage
    logo.resize((512, 512), Image.LANCZOS).save(BUILD / "icon-512.png")
    print("icons written:", BUILD / "icon.ico", BUILD / "icon.png", PUBLIC / "icon.png")


if __name__ == "__main__":
    main()
