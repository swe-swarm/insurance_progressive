"""Narrate the node-builder-live film with Kokoro, one clip per sentence.

    python speak.py <request.json> <out-dir>

request.json: {"voice", "speed", "leadIn", "lead", "gap", "tail", "outro", "paragraphs": [...]}
Writes narration.wav (24 kHz mono) and timings.json with exact scene and sentence times.
"""

import hashlib
import json
import os
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

SR = 24000


def sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+(?=[A-Z])", text.strip()) if s.strip()]


def main() -> int:
    request = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out = Path(sys.argv[2])
    model, voices = os.environ["KOKORO_MODEL"], os.environ["KOKORO_VOICES"]
    engine = Kokoro(model, voices)
    chunks: list[np.ndarray] = [np.zeros(int(request["leadIn"] * SR), np.float32)]
    cursor = request["leadIn"]
    scenes = []
    for paragraph in request["paragraphs"]:
        start = cursor
        chunks.append(np.zeros(int(request["lead"] * SR), np.float32))
        cursor += request["lead"]
        timed = []
        for sentence in sentences(paragraph):
            audio, rate = engine.create(sentence, voice=request["voice"], speed=request["speed"], lang="en-us")
            if rate != SR:
                raise SystemExit(f"unexpected sample rate {rate}")
            audio = np.asarray(audio, np.float32)
            voiced = np.nonzero(np.abs(audio) > 0.008)[0]
            if len(voiced):
                audio = audio[max(0, voiced[0] - 480): voiced[-1] + 1920]
            timed.append({"text": sentence, "start": round(cursor, 3), "end": round(cursor + len(audio) / SR, 3)})
            chunks.append(audio)
            cursor += len(audio) / SR
            chunks.append(np.zeros(int(request["gap"] * SR), np.float32))
            cursor += request["gap"]
        chunks.append(np.zeros(int(request["tail"] * SR), np.float32))
        cursor += request["tail"]
        scenes.append({"start": round(start, 3), "end": round(cursor, 3), "sentences": timed})
    chunks.append(np.zeros(int(request["outro"] * SR), np.float32))
    cursor += request["outro"]
    track = np.concatenate(chunks)
    sf.write(out / "narration.wav", track, SR)
    (out / "timings.json").write_text(json.dumps({
        "durationSeconds": round(len(track) / SR, 3), "scenes": scenes,
        "voice": request["voice"], "speed": request["speed"], "engine": "kokoro-onnx",
        "modelSha256": sha256(model), "voicesSha256": sha256(voices),
    }, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
