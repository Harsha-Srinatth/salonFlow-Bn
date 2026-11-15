"""Adds the service title to a generated photo.

The photo itself is left untouched apart from a soft dark fade at the top, so the title stays
readable on any background without a boxed plaque. The title is drawn by code, never by the image
model, so spelling is always exact.

    python compose.py <photo> <out.png> "TRIM U-CUT" "Classic Hair Cut"
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONTS = Path(__file__).parent / "fonts"
GOLD_TOP = (246, 229, 180)
GOLD_BOTTOM = (201, 158, 84)
CREAM = (240, 230, 208)


def _font(name: str, size: int, weight: int) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(str(FONTS / name), size)
    try:
        font.set_variation_by_axes([weight])
    except (OSError, AttributeError):
        pass
    return font


def _tracked_width(text: str, font: ImageFont.FreeTypeFont, tracking: float) -> float:
    return sum(font.getlength(ch) for ch in text) + tracking * (len(text) - 1)


def _draw_tracked(draw: ImageDraw.ImageDraw, xy: tuple[float, float], text: str, font, tracking: float, fill) -> None:
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill, anchor="ls")
        x += font.getlength(ch) + tracking


def _fit_title(text: str, max_width: float, start: int, floor: int) -> tuple[ImageFont.FreeTypeFont, float]:
    size = start
    while True:
        font = _font("Cinzel.ttf", size, 600)
        tracking = size * 0.07
        if _tracked_width(text, font, tracking) <= max_width or size <= floor:
            return font, tracking
        size -= 2


def _vertical_gradient(size: tuple[int, int], top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    w, h = size
    column = Image.new("RGB", (1, h))
    for y in range(h):
        t = y / max(1, h - 1)
        column.putpixel((0, y), tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return column.resize((w, h))


def add_title(photo: Image.Image, title: str, subtitle: str = "") -> Image.Image:
    img = photo.convert("RGB")
    w, h = img.size
    title = title.upper().strip()
    subtitle = subtitle.upper().strip()

    # Soft fade from the top edge; eased so there is no visible band where it ends.
    # Brighter backgrounds get a stronger fade, so the text keeps its contrast on white walls.
    top = img.crop((0, 0, w, round(h * 0.2))).convert("L").resize((1, 1), Image.BOX).getpixel((0, 0))
    strength = 190 + round(55 * min(1.0, top / 170))
    fade_h = round(h * 0.34)
    fade = Image.new("L", (1, h), 0)
    for y in range(fade_h):
        t = 1 - y / fade_h
        fade.putpixel((0, y), round(strength * t**1.25))
    img = Image.composite(Image.new("RGB", (w, h), (8, 7, 6)), img, fade.resize((w, h)))

    font, tracking = _fit_title(title, w * 0.84, start=round(h * 0.058), floor=round(h * 0.030))
    title_w = _tracked_width(title, font, tracking)
    baseline = round(h * 0.098)
    x0 = (w - title_w) / 2

    # Glyph mask -> gold gradient fill, with a blurred shadow underneath for separation.
    mask = Image.new("L", (w, h), 0)
    _draw_tracked(ImageDraw.Draw(mask), (x0, baseline), title, font, tracking, 255)
    shadow = mask.filter(ImageFilter.GaussianBlur(h * 0.006))
    img = Image.composite(Image.new("RGB", (w, h), (0, 0, 0)), img, shadow.point(lambda v: round(v * 0.75)))
    ascent = font.getbbox("H", anchor="ls")
    cap_top = baseline + ascent[1]
    gold = Image.new("RGB", (w, h), GOLD_BOTTOM)
    gold.paste(_vertical_gradient((w, max(1, baseline - cap_top)), GOLD_TOP, GOLD_BOTTOM), (0, cap_top))
    img = Image.composite(gold, img, mask)

    # Hairline rule with a centre diamond, then the smaller subtitle.
    overlay = Image.new("RGBA", (w * 2, h * 2), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    s = 2
    rule_y = (baseline + round(h * 0.024)) * s
    cx = w * s // 2
    half = round(min(title_w * 0.42, w * 0.30)) * s
    gap = round(h * 0.012) * s
    line = (*GOLD_BOTTOM, 215)
    od.line([(cx - half, rule_y), (cx - gap, rule_y)], fill=line, width=s)
    od.line([(cx + gap, rule_y), (cx + half, rule_y)], fill=line, width=s)
    d = round(h * 0.0052) * s
    od.polygon([(cx, rule_y - d), (cx + d, rule_y), (cx, rule_y + d), (cx - d, rule_y)], fill=(*GOLD_TOP, 235))
    img = Image.alpha_composite(img.convert("RGBA"), overlay.resize((w, h), Image.LANCZOS)).convert("RGB")

    if subtitle:
        sub_font = _font("Jost.ttf", round(h * 0.0185), 500)
        sub_tracking = sub_font.size * 0.26
        while _tracked_width(subtitle, sub_font, sub_tracking) > w * 0.84 and sub_font.size > 10:
            sub_font = _font("Jost.ttf", sub_font.size - 1, 500)
            sub_tracking = sub_font.size * 0.26
        sub_w = _tracked_width(subtitle, sub_font, sub_tracking)
        sub_base = baseline + round(h * 0.056)
        sub_mask = Image.new("L", (w, h), 0)
        _draw_tracked(ImageDraw.Draw(sub_mask), ((w - sub_w) / 2, sub_base), subtitle, sub_font, sub_tracking, 235)
        sub_shadow = sub_mask.filter(ImageFilter.GaussianBlur(h * 0.004))
        img = Image.composite(Image.new("RGB", (w, h), (0, 0, 0)), img, sub_shadow.point(lambda v: round(v * 0.7)))
        img = Image.composite(Image.new("RGB", (w, h), CREAM), img, sub_mask)

    return img


if __name__ == "__main__":
    src, out, title = sys.argv[1], sys.argv[2], sys.argv[3]
    subtitle = sys.argv[4] if len(sys.argv) > 4 else ""
    add_title(Image.open(src), title, subtitle).save(out)
    print("wrote", out)
