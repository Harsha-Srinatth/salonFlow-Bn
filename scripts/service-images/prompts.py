"""Shared photographic style for every service image, and the pool of customers shown in them."""
from __future__ import annotations

import zlib

# Ordinary-looking customers of different ages, so the set does not read as one repeated model.
MEN = [
    "a South Indian man in his late twenties with light stubble",
    "a South Indian man of about thirty with a short neatly trimmed beard",
    "a clean-shaven South Indian man in his early twenties",
    "a South Indian man in his mid thirties with a moustache",
    "a South Indian man of about forty with a short beard and a few grey hairs at the temples",
    "a South Indian man in his late twenties with a thin moustache and light stubble",
]

OPENING = "Candid photograph taken inside a modern, well-kept Indian unisex salon and spa."
STYLE = (
    "Shot on a full-frame camera with a 50mm lens at f/2.8. Soft daylight from a large window mixed with "
    "warm salon lighting. Realistic skin with visible pores, fine hairs and small natural imperfections, "
    "natural brown skin tone, true-to-life colours, an ordinary real person and not a fashion model. "
    "Background softly out of focus. No text, no logos, no watermark anywhere. "
    "The top fifth of the frame is plain softly blurred background with nothing important in it. Vertical composition."
)


def seed_for(slug: str, attempt: int = 0) -> int:
    return (zlib.crc32(slug.encode()) + attempt * 7919) % 2_000_000_000


def build_prompt(entry: dict) -> str:
    scene = entry["scene"]
    if "{man}" in scene:
        man = MEN[zlib.crc32(entry["slug"].encode()) % len(MEN)]
        # Scenes that already say "clean-shaven" must not get a bearded customer.
        if "clean-shaven {man}" in scene:
            man = "South Indian man in his late twenties"
            scene = scene.replace("{man}", man)
        else:
            scene = scene.replace("{man}", man)
    scene = scene[0].upper() + scene[1:]
    return f"{OPENING} {scene} {STYLE}"
