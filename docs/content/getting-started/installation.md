---
title: Installation
description: Install the root workspace, shared Python 3.15 environment, and optional documentation site for a2swe.
---

## Supported baseline

The current verified baseline is:

- Node.js 26
- npm lockfile installation
- Python 3.15 in `.a2swe/speech315` on Windows
- FFmpeg and ffprobe for encoded-media QC

## Install the root workspace

From the repository root:

```powershell
npm ci --ignore-scripts
npm run build
npm run contracts:check
npm test
```

## Install the shared Python environment

```powershell
.\scripts\toolbox.ps1 -Step RenderDeps
.\.a2swe\speech315\python.exe template\scripts\test_pipeline.py -v
```

The toolbox installs or repairs the native CPU runtime and builds the verified speech forks.
If micromamba reports missing files during Windows package extraction, set
`$env:MAMBA_ROOT_PREFIX` to a short, writable, private cache path before retrying.
This changes the package cache, not the renderer's Python prefix.

## Optional template install

Install the retained legacy template only when you need that older workflow:

```powershell
npm --prefix template ci
npm --prefix template run build
```

`ci` also runs the template's `postinstall` patch, so Remotion reuses a
persistent browser profile in the template's `.remotion/chrome-profile` folder
instead of creating a temporary `puppeteer_dev_chrome_profile-*` folder for
every browser launch. If you install with `--ignore-scripts`, apply the patch
afterwards with `npm --prefix template run postinstall`.

## Optional Playwright headless shell

Managed and template renders prefer Playwright's Chromium headless shell:

```powershell
npx playwright install chromium-headless-shell
```

They use the newest completed revision in Playwright's browser cache. Without
one, they fall back to Remotion's Chrome for Testing headless shell, which
Remotion downloads on first use.

For a visible managed render, set `$env:A2SWE_RENDER_HEADED = '1'` and
`$env:A2SWE_BROWSER_EXECUTABLE` to the absolute path of a full Chrome or Edge
executable. This applies to both rendered diagrams and the encoded video.

## Optional documentation site install

```powershell
npm --prefix docs ci
npm --prefix docs run build
```

## Model path notes

For the managed 1080p path, configure either:

- `KOKORO_ONNX_MODEL` and `KOKORO_ONNX_VOICES`
- or `A2SWE_KOKORO_CONFIG`, `A2SWE_KOKORO_WEIGHTS`, and
  the shared `KOKORO_ONNX_VOICES` bank

The core reads hash-verified local paths from
`library/assets/speech/models.json` when model environment variables are absent.
Model configuration no longer depends on a root QC directory.

```powershell
npm run a2swe -- voice-profiles
npm run a2swe -- audio-render --root projects\datadog-cowork-plugin --engine both --voice am_michael
```

Both engines use the same voice bank, profile, speed, pronunciation overrides,
and Misaki phonemes. Output and comparison metadata live in the project's
`qc/audio/PROFILE/` folder. Set `ContentIR.voice.profileId` for video production.
