# Service images

Generates the catalog photos for the menu services, one image per service variant, fully on this
machine (no API key, nothing uploaded).

- `mens.py` lists every image: menu service and variant, the title drawn on it, a short description
  and the scene. It covers all MEN and UNISEX services (207 images).
- `prompts.py` adds the shared photographic style and picks the customer shown.
- `generate.py` renders each photo with stable-diffusion.cpp + Z-Image Turbo, then `compose.py`
  draws the title. Titles are drawn by code, so spelling is always exact.

## Setup (once)

Everything lives in `~/.cache/sahasra-imagegen` (override with `SD_HOME`), outside OneDrive:

| Folder | Contents | Source |
| --- | --- | --- |
| `sd/` | `sd-cli.exe` and its DLLs | CPU build from github.com/leejet/stable-diffusion.cpp releases |
| `models/z_image_turbo-Q4_K.gguf` | image model (3.9 GB) | huggingface.co/leejet/Z-Image-Turbo-GGUF |
| `models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf` | text encoder (2.5 GB) | huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF |
| `models/ae.safetensors` | VAE (0.3 GB) | huggingface.co/Comfy-Org/z_image_turbo, `split_files/vae` |

Python needs only Pillow.

## Use

```
python generate.py mens --list                 # what exists
python generate.py mens                        # generate everything missing (resumable)
python generate.py mens --only hair-wash--small
python generate.py mens --redo beard-coloring --attempt 1   # same image, different seed
python generate.py mens --retitle              # redraw titles after editing mens.py
```

Output goes to `~/OneDrive/Pictures/sahasra-services/Mens` (override with `SERVICE_IMAGES_OUT`):
`<slug>.png` with the title, `clean/<slug>.png` without it, and `descriptions.json`.

The portal crops photos to 4:3 and square, which cuts the title band off, so upload the `clean`
version as the service photo if a partly cropped title would look wrong.
