"""Generates the service images locally with stable-diffusion.cpp and Z-Image Turbo.

    python generate.py mens                      # everything not generated yet
    python generate.py mens --only classic-hair-cut--trim hair-wash--small
    python generate.py mens --redo beard-coloring --attempt 1    # new seed for one image
    python generate.py mens --list

For each image it writes:
    <out>/clean/<slug>.png   the photo with no text (use this one for cropped thumbnails)
    <out>/<slug>.png         the same photo with the title drawn on it
    <out>/descriptions.json  slug -> service, variant, title and short description

Setup (once): unpack the stable-diffusion.cpp CPU build into <SD_HOME>/sd and put the three model
files into <SD_HOME>/models. SD_HOME defaults to ~/.cache/sahasra-imagegen. See README.md.
"""
from __future__ import annotations

import argparse
import importlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path

from PIL import Image

from compose import add_title
from prompts import build_prompt, seed_for

SD_HOME = Path(os.environ.get("SD_HOME", Path.home() / ".cache" / "sahasra-imagegen"))
SD_CLI = SD_HOME / "sd" / ("sd-cli.exe" if os.name == "nt" else "sd-cli")
MODELS = {
    "--diffusion-model": SD_HOME / "models" / "z_image_turbo-Q4_K.gguf",
    "--vae": SD_HOME / "models" / "ae.safetensors",
    "--llm": SD_HOME / "models" / "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
}
OUT_ROOT = Path(os.environ.get("SERVICE_IMAGES_OUT", Path.home() / "OneDrive" / "Pictures" / "sahasra-services"))
FOLDERS = {"mens": "Mens", "womens": "Womens", "kids": "kids"}
WIDTH, HEIGHT, STEPS = 1024, 1232, 8
# Set SD_SERVER_URL (e.g. http://127.0.0.1:1234) to render through a running sd-server instead of sd-cli.
SERVER_URL = os.environ.get("SD_SERVER_URL", "").rstrip("/")


def render_via_server(prompt: str, seed: int, dest: Path) -> float:
    """Uses a running sd-server (models stay loaded between images; much faster on a GPU)."""
    import base64
    import urllib.request

    body = json.dumps({"prompt": prompt, "width": WIDTH, "height": HEIGHT, "steps": STEPS, "cfg_scale": 1.0,
                       "seed": seed, "batch_size": 1}).encode()
    request = urllib.request.Request(f"{SERVER_URL}/sdapi/v1/txt2img", data=body, headers={"Content-Type": "application/json"})
    started = time.time()
    with urllib.request.urlopen(request, timeout=3600) as response:
        images = json.loads(response.read())["images"]
    dest.write_bytes(base64.b64decode(images[0].split(",")[-1]))
    return time.time() - started


def render(prompt: str, seed: int, dest: Path, log: Path) -> float:
    if SERVER_URL:
        log.write_text(prompt + "\n", encoding="utf-8")
        return render_via_server(prompt, seed, dest)
    cmd = [str(SD_CLI)]
    for flag, path in MODELS.items():
        cmd += [flag, str(path)]
    cmd += ["-p", prompt, "--cfg-scale", "1.0", "--steps", str(STEPS), "-W", str(WIDTH), "-H", str(HEIGHT),
            "--seed", str(seed), "-o", str(dest)]
    started = time.time()
    with log.open("w", encoding="utf-8", errors="replace") as fh:
        fh.write(prompt + "\n\n")
        fh.flush()
        result = subprocess.run(cmd, stdout=fh, stderr=subprocess.STDOUT)
    if result.returncode != 0 or not dest.exists():
        raise RuntimeError(f"sd-cli failed (exit {result.returncode}), see {log}")
    return time.time() - started


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("group", choices=FOLDERS)
    parser.add_argument("--only", nargs="*", help="generate just these slugs (skips ones that exist)")
    parser.add_argument("--redo", nargs="*", help="regenerate these slugs even if they exist")
    parser.add_argument("--attempt", type=int, default=0, help="seed variation for --redo")
    parser.add_argument("--limit", type=int, help="stop after this many new images")
    parser.add_argument("--retitle", action="store_true", help="only redraw titles on existing clean photos")
    parser.add_argument("--list", action="store_true")
    args = parser.parse_args()

    entries = importlib.import_module(args.group).IMAGES
    out = OUT_ROOT / FOLDERS[args.group]
    clean_dir, log_dir = out / "clean", SD_HOME / "logs" / args.group
    clean_dir.mkdir(parents=True, exist_ok=True)
    log_dir.mkdir(parents=True, exist_ok=True)

    (out / "descriptions.json").write_text(json.dumps(
        {e["slug"]: {k: e[k] for k in ("service", "variant", "title", "subtitle", "about")} for e in entries},
        indent=2, ensure_ascii=False), encoding="utf-8")

    if args.list:
        for e in entries:
            mark = "x" if (out / f"{e['slug']}.png").exists() else " "
            print(f"[{mark}] {e['slug']:<48} {e['title']} | {e['subtitle']}")
        done = sum((out / f"{e['slug']}.png").exists() for e in entries)
        print(f"{done}/{len(entries)} done")
        return

    known = {e["slug"] for e in entries}
    for slug in (args.only or []) + (args.redo or []):
        if slug not in known:
            sys.exit(f"unknown slug: {slug}")

    made = 0
    for e in entries:
        slug = e["slug"]
        clean, titled = clean_dir / f"{slug}.png", out / f"{slug}.png"
        redo = slug in (args.redo or [])
        if (args.only or args.redo) and slug not in (args.only or []) and not redo:
            continue
        if args.retitle:
            if clean.exists():
                add_title(Image.open(clean), e["title"], e["subtitle"]).save(titled)
                print("retitled", slug, flush=True)
            continue
        if clean.exists() and titled.exists() and not redo:
            continue
        if not clean.exists() or redo:
            seed = seed_for(slug, args.attempt if redo else 0)
            took = render(build_prompt(e), seed, clean, log_dir / f"{slug}.log")
            print(f"{slug}: {took:.0f}s (seed {seed})", flush=True)
        add_title(Image.open(clean), e["title"], e["subtitle"]).save(titled)
        made += 1
        if args.limit and made >= args.limit:
            break
    print(f"finished: {made} image(s) written to {out}", flush=True)


if __name__ == "__main__":
    main()
