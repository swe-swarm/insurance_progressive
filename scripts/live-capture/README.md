# Live-capture films

Two scripts turn real product screenshots into narrated films and join them to the screening films.
Both need `ffmpeg`/`ffprobe` on `PATH`; paths inside a spec or compose file are relative to that file.

## render-live.mjs

```
node scripts/live-capture/render-live.mjs <spec.json>
```

Renders a 1920x1080, 30 fps film: a title card, one scene per step (the capture region with its highlights
fading in) and an end card, narrated with Kokoro through `speak.py`. Example:
`projects/copilot-studio-workflows-441630b6c9/narrative/node-builder-live/spec.json`.

| Field | Meaning |
| --- | --- |
| `id` | Work folder name under `.a2swe/<id>` (cleared on every run). |
| `title`, `subtitle`, `kicker`, `titleNote` | Title card text; `title` is also the first chapter. |
| `chrome.left`, `chrome.right` | Header text on every step frame. |
| `capturesDir` | Folder of `<file>.png` captures. |
| `transcript` | Text file with one paragraph per step, separated by blank lines. The paragraph count must equal the step count. |
| `outDir` | Output folder. |
| `posterStep` | 1-based step whose highlighted frame becomes `poster.jpg` (default 1). |
| `steps[]` | `{file, head, roi, marks}`. `file` is the capture name without `.png`; `head` is the lower-third heading and chapter title; `roi` `[x, y, w, h]` is the region shown and `marks` `[[x, y, w, h], …]` the controls highlighted, both in coordinates of a 2000-px-wide view of the capture. |
| `endCard` | `{eyebrow, heading, rows: [[label, text], …]}`. |
| `catalogEntry` | Written unchanged to `catalog-entry.json`. |
| `sources` | Merged into `sources.json` with capture digests and narration details. |
| `voice`, `speed`, `leadIn`, `outro` | Optional narration settings (defaults `am_michael`, 1.0, 4.2 s, 5.0 s). |

Environment overrides: `NODE_BUILDER_PYTHON` (defaults to `.a2swe/autobot-pipeline-venv`), `KOKORO_MODEL`,
`KOKORO_VOICES`. The model file must match the pinned SHA-256 in the script.

Outputs in `outDir`: `film.mp4` (H.264 + AAC, loudness-normalized to -16 LUFS), `captions.vtt` (one cue per
sentence), `chapters.json` (`[{startSeconds, title}]`), `transcript.txt`, `sources.json`, `render-receipt.json`,
`poster.jpg`, `catalog-entry.json`.

## compose-revision.mjs

```
node scripts/live-capture/compose-revision.mjs <compose.json>
```

```json
{"story": "<screening film folder>",
 "live": "<render-live.mjs outDir>",
 "outDir": "<new revision folder>",
 "bridge": {"eyebrow": "IN THE REAL SYSTEM", "heading": "…", "body": "…"},
 "catalogEntry": {"title": "…", "revision": "…", "visualLabel": "Story + live capture"},
 "bridgeSeconds": 3.5}
```

`bridgeSeconds` is optional. The script builds story film + bridge card (render-live card style, silent) + live
film. Each part is scaled and padded to 1920x1080, converted to 30 fps CFR yuv420p and encoded once with H.264
crf 18; the story fades out and the live film fades in over 0.35 s. The parts are joined without re-encoding
the picture and the audio is two-pass `loudnorm`ed to -16 LUFS with a true-peak ceiling of -1.5 dBTP, then AAC
48 kHz stereo 192 kbps, `+faststart`. Durations are measured on the encoded parts.

Outputs in `outDir`:

- `film.mp4` and `soundtrack.m4a` (the film's audio track).
- `captions.vtt`: story cues unchanged, live cues shifted by `liveStartSeconds`.
- `chapters.json`: story chapters, a bridge chapter at the story's end, live chapters shifted.
- `transcript.txt`: story transcript, `— In the real system —`, live transcript.
- `sources.json`: `{story, live, movieSha256}`.
- `render-receipt.json`: kind `story-plus-live` with part durations, `liveStartSeconds`, digests and measured loudness.
- `catalog-entry.json` from the compose file, `poster.jpg` from the live folder, and `presentation/`,
  `workspace.html` and `conker-review.json` copied from the story folder when present.

Intermediate parts go to `outDir/.compose-work`, which is removed after a successful run.
