# The second signature

A 74-second original 3D repair-detail film for **Claims Assistant**. Twenty-two camera setups follow one scraped bumper from the initial question through the supplemental inspection, Jordan’s signature and the return of the keys. The first and last views of the car use damaged and restored versions of the same geometry. The images are rendered miniatures, not photographs.

## Rebuild

From the repository root, use Windows, Python 3.12, an OpenGL 3.3 driver and FFmpeg/FFprobe with libx264 and AAC. The print props use installed Windows fonts (Arial, Bahnschrift, Consolas, Georgia and Segoe Print); no font binaries are redistributed. The source never opens a browser.

```powershell
$src = "projects\claims-assistant-for-progressive-insurance\narrative\repair-film"
$work = ".a2swe\claims-repair-film"
$env:UV_CACHE_DIR = "$PWD\$work\uv-cache"
$env:PYTHONDONTWRITEBYTECODE = "1"
uv venv --python 3.12 "$work\env"
uv pip install --python "$work\env\Scripts\python.exe" -r "$src\requirements.txt"
& "$work\env\Scripts\python.exe" "$src\render.py" --preview
& "$work\env\Scripts\python.exe" "$src\render.py"
& "$work\env\Scripts\python.exe" "$src\verify.py"
```

`edit.py` expects the 165.375-second stereo `audio.wav`, `narration-metadata.json`, `timeline.json` and `content.json` in `.a2swe\claims-studio-review\classic-recovery`; the matching `spoken-transcript.txt` lives in its sibling `canonical` directory. The audio hash and exact canonical sentences are checked before rendering. Each edit point, narration lead-in and caption time in `EDL` is expressed against the **source** recording; the edit is conformed to 24 fps. The motor/room, paper, metal and keys are procedural stereo sound, not sampled recordings.

`motor.py` and `bench.py` build meshes: bodywork, projector optics, punched and bent sheet steel, continuous helical threads, machined washers, a ballpoint, layered clipboards, an embossed key and key-control tag. `printroom.py` generates original print and abrasion textures. `lens.py` handles material response, reflected strip lighting, depth-tested shadows and depth-dependent focus. `render.py` animates the cameras, pen and fastener, encodes full-resolution frames and extracts a poster from the multiplexed movie.

Delivery: `review\candidates\claims-screenings\repair` under the project. The preview, PCM mix, intermediate picture, decoded contact sheet and verification results stay in the private working directory. `verify.py` checks every decoded frame, compares each decoded dialogue excerpt to the original samples, and validates the captions and navigation files.
