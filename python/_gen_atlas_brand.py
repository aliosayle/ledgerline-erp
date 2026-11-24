"""Generate ATLAS ERP mark / favicon — industrial monogram, flat."""
from __future__ import annotations

import os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "brand"))
os.makedirs(OUT, exist_ok=True)

INK = (20, 24, 32)  # #141820
STEEL = (58, 109, 155)  # #3A6D9B
WHITE = (242, 244, 247)
RULE = (120, 132, 148)


def draw_mark(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = max(2, size // 16)
    d.rounded_rectangle((0, 0, size - 1, size - 1), radius=r, fill=INK)

    s = float(size)
    # Outer A
    outer = [
        (0.50 * s, 0.14 * s),
        (0.14 * s, 0.84 * s),
        (0.30 * s, 0.84 * s),
        (0.50 * s, 0.34 * s),
        (0.70 * s, 0.84 * s),
        (0.86 * s, 0.84 * s),
    ]
    d.polygon(outer, fill=WHITE)

    # Counter (ink cutout) — classic A aperture
    counter = [
        (0.50 * s, 0.40 * s),
        (0.38 * s, 0.72 * s),
        (0.62 * s, 0.72 * s),
    ]
    d.polygon(counter, fill=INK)

    # Steel ledger crossbar
    d.rectangle((0.27 * s, 0.50 * s, 0.73 * s, 0.575 * s), fill=STEEL)

    # Two journal rules under the aperture
    lw = max(1, size // 80)
    for yf in (0.66, 0.74):
        y = yf * s
        d.line([(0.36 * s, y), (0.64 * s, y)], fill=RULE, width=lw)

    return img


def flatten(im: Image.Image) -> Image.Image:
    bg = Image.new("RGB", im.size, INK)
    bg.paste(im, mask=im.split()[-1])
    return bg.convert("RGBA")


def save_png(img: Image.Image, path: str, size: int) -> None:
    out = img.resize((size, size), Image.Resampling.LANCZOS)
    rgb = Image.new("RGB", out.size, INK)
    rgb.paste(out, mask=out.split()[-1])
    rgb.save(path, "PNG", optimize=True)


def main() -> None:
    mark512 = draw_mark(512)
    save_png(mark512, os.path.join(OUT, "atlas-mark-512.png"), 512)
    save_png(mark512, os.path.join(OUT, "atlas-mark-192.png"), 192)
    save_png(mark512, os.path.join(OUT, "atlas-mark-64.png"), 64)
    save_png(mark512, os.path.join(OUT, "favicon-32.png"), 32)
    save_png(mark512, os.path.join(OUT, "favicon-16.png"), 16)

    rgb512 = Image.new("RGB", (512, 512), INK)
    rgb512.paste(mark512, mask=mark512.split()[-1])
    rgb512.save(os.path.join(OUT, "atlas-mark.jpg"), "JPEG", quality=94)

    lock = Image.new("RGB", (1024, 320), (236, 239, 243))
    mark_lg = draw_mark(220)
    lock.paste(Image.new("RGB", mark_lg.size, INK), (56, 50), mark_lg.split()[-1])
    dlock = ImageDraw.Draw(lock)
    font = None
    for fp in (
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\seguisb.ttf",
        r"C:\Windows\Fonts\calibrib.ttf",
    ):
        if os.path.exists(fp):
            font = ImageFont.truetype(fp, 78)
            font_small = ImageFont.truetype(fp, 42)
            break
    if font:
        dlock.text((310, 88), "ATLAS", fill=INK, font=font)
        dlock.text((310, 178), "ERP", fill=STEEL, font=font_small)
        dlock.rectangle((310, 240, 560, 244), fill=STEEL)
    lock.save(os.path.join(OUT, "atlas-lockup.jpg"), "JPEG", quality=94)

    ico16 = flatten(draw_mark(128).resize((16, 16), Image.Resampling.LANCZOS))
    ico32 = flatten(draw_mark(128).resize((32, 32), Image.Resampling.LANCZOS))
    ico48 = flatten(draw_mark(192).resize((48, 48), Image.Resampling.LANCZOS))
    ico16.save(
        os.path.join(OUT, "favicon.ico"),
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48)],
        append_images=[ico32, ico48],
    )

    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="ATLAS ERP">
  <rect width="512" height="512" rx="32" fill="#141820"/>
  <path fill="#F2F4F7" d="M256 72 L72 430 H154 L256 174 L358 430 H440 Z"/>
  <path fill="#141820" d="M256 205 L194 368 H318 Z"/>
  <rect x="138" y="256" width="236" height="38" fill="#3A6D9B"/>
  <g stroke="#788494" stroke-width="7" stroke-linecap="square">
    <line x1="184" y1="338" x2="328" y2="338"/>
    <line x1="184" y1="378" x2="328" y2="378"/>
  </g>
</svg>
"""
    with open(os.path.join(OUT, "atlas-mark.svg"), "w", encoding="utf-8") as f:
        f.write(svg)

    print("ok", OUT)


if __name__ == "__main__":
    main()
