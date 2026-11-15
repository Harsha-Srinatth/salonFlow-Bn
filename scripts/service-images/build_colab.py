"""Packs these scripts into one Google Colab notebook, for machines without a graphics card.

    python build_colab.py        # writes colab/sahasra_service_images.ipynb

Upload the notebook to colab.research.google.com, pick a T4 GPU runtime and run the cells in order.
The notebook builds stable-diffusion.cpp with CUDA, downloads the models, keeps them loaded in
sd-server and runs generate.py against it. Images are written to Google Drive when it is mounted,
otherwise to the Colab disk, and the last cell zips them for download.
"""
from __future__ import annotations

import base64
import json
from pathlib import Path

HERE = Path(__file__).parent
FILES = ["compose.py", "prompts.py", "generate.py", "mens.py", "fonts/Cinzel.ttf", "fonts/Jost.ttf"]


def code(source: str) -> dict:
    return {"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [], "source": source.strip("\n")}


def md(source: str) -> dict:
    return {"cell_type": "markdown", "metadata": {}, "source": source.strip("\n")}


payload = {name: base64.b64encode((HERE / name).read_bytes()).decode() for name in FILES}

cells = [
    md("""
# Sahasra service images

Run the cells from top to bottom. Runtime must be **T4 GPU** (Runtime > Change runtime type).
"""),
    code("""
# 1. GPU check
import subprocess
print(subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv"], capture_output=True, text=True).stdout or "NO GPU - change the runtime type to T4 GPU")
"""),
    code("""
# 2. Output folder: Google Drive if you allow it (survives disconnects), otherwise the Colab disk
import os
try:
    from google.colab import drive
    drive.mount("/content/drive")
    OUT = "/content/drive/MyDrive/sahasra-services"
except Exception as error:
    print("Drive not mounted:", error)
    OUT = "/content/sahasra-services"
os.makedirs(OUT, exist_ok=True)
print("images go to", OUT)
"""),
    code("FILES = " + json.dumps(payload) + """
# 3. Unpack the generator scripts
import base64, os
os.makedirs("/content/service-images/fonts", exist_ok=True)
for name, data in FILES.items():
    with open(f"/content/service-images/{name}", "wb") as fh:
        fh.write(base64.b64decode(data))
print(sorted(os.listdir("/content/service-images")))
"""),
    code("""
# 4. Build stable-diffusion.cpp with CUDA (first time only). Two parallel jobs and no CUTLASS
#    kernels: the Colab VM has 2 cores and 12 GB RAM, and a heavier build can freeze it.
build = '''set -e
cd /content
if [ ! -x /content/sdcpp/build/bin/sd-server ]; then
  rm -rf sdcpp
  git clone -q https://github.com/leejet/stable-diffusion.cpp sdcpp
  cd sdcpp
  git checkout -q 5dcfa79
  git submodule update -q --init --recursive
  cmake -S . -B build -DSD_CUDA=ON -DSD_CUDA_CUTLASS_PATH:PATH= -DCMAKE_BUILD_TYPE=Release > /content/cmake.log 2>&1 || { tail -40 /content/cmake.log; exit 1; }
  cmake --build build --config Release -j 2 2>&1 | tee /content/build.log | grep --line-buffered -E "^\\\\[ *[0-9]+%\\\\] (Built|Linking)|rror"
fi
ls -la /content/sdcpp/build/bin | grep sd-
'''
open("/content/build.sh", "w").write(build)
!bash /content/build.sh
"""),
    code("""
# 5. Download the models (about 10 GB)
from huggingface_hub import hf_hub_download
M = "/content/models"
diffusion = hf_hub_download("leejet/Z-Image-Turbo-GGUF", "z_image_turbo-Q8_0.gguf", local_dir=M)
llm = hf_hub_download("unsloth/Qwen3-4B-Instruct-2507-GGUF", "Qwen3-4B-Instruct-2507-Q6_K.gguf", local_dir=M)
vae = hf_hub_download("Comfy-Org/z_image_turbo", "split_files/vae/ae.safetensors", local_dir=M)
print(diffusion, llm, vae, sep="\\n")
"""),
    code("""
# 6. Start the generator server and wait until the models are loaded
import subprocess, time, urllib.request
subprocess.run(["pkill", "-f", "sd-server"])
log = open("/content/sd-server.log", "w")
server = subprocess.Popen(["/content/sdcpp/build/bin/sd-server", "--diffusion-model", diffusion, "--vae", vae, "--llm", llm,
                           "--cfg-scale", "1.0", "--listen-port", "1234"], stdout=log, stderr=subprocess.STDOUT)
for _ in range(180):
    try:
        urllib.request.urlopen("http://127.0.0.1:1234/sdapi/v1/options", timeout=3)
        print("server ready")
        break
    except Exception:
        if server.poll() is not None:
            print("server exited:", open("/content/sd-server.log").read()[-3000:])
            break
        time.sleep(2)
else:
    print("server not ready:", open("/content/sd-server.log").read()[-3000:])
os.environ["SD_SERVER_URL"] = "http://127.0.0.1:1234"
os.environ["SERVICE_IMAGES_OUT"] = OUT
os.environ["SD_HOME"] = "/content/sd-home"
"""),
    code("""
# 7. One test image
!cd /content/service-images && python generate.py mens --only classic-hair-cut--trim
from IPython.display import Image as Show, display
display(Show(filename=f"{OUT}/Mens/classic-hair-cut--trim.png", width=520))
"""),
    code("""
# 8. All Men's images (resumes where it stopped; safe to re-run)
!cd /content/service-images && python generate.py mens
"""),
    code("""
# 9. Contact sheets for review
import glob, math
from PIL import Image as PILImage
from IPython.display import display
files = sorted(glob.glob(f"{OUT}/Mens/*.png"))
print(len(files), "images")
for start in range(0, len(files), 12):
    sheet = PILImage.new("RGB", (4 * 384, 3 * 462), "white")
    for i, path in enumerate(files[start:start + 12]):
        sheet.paste(PILImage.open(path).resize((384, 462)), ((i % 4) * 384, (i // 4) * 462))
    display(sheet)
"""),
    code("""
# 10. Zip everything for download
import shutil
from google.colab import files
shutil.make_archive("/content/sahasra-mens", "zip", OUT, "Mens")
files.download("/content/sahasra-mens.zip")
"""),
]

notebook = {
    "nbformat": 4, "nbformat_minor": 5,
    "metadata": {"accelerator": "GPU", "colab": {"gpuType": "T4", "provenance": []},
                 "kernelspec": {"display_name": "Python 3", "name": "python3"}, "language_info": {"name": "python"}},
    "cells": cells,
}
for i, cell in enumerate(notebook["cells"]):
    cell["id"] = f"cell-{i}"
out = HERE / "colab" / "sahasra_service_images.ipynb"
out.parent.mkdir(exist_ok=True)
out.write_text(json.dumps(notebook, indent=1), encoding="utf-8")
print("wrote", out, f"{out.stat().st_size / 1024:.0f} KB")
