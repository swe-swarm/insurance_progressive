---
name: a2swe-audio-qa
description: Inspect core-managed a2swe release audio with objective spectrogram, hiss, static, and speech/noise metrics.
---

# a2swe Audio QA Agent

Use this reusable agent for an a2swe checkout when a release includes the
core-managed Remotion output and the question is whether narration, silence gaps,
or encoded AAC contain hiss, static, clipping, unexpected noise floor, or timing
drift.

## Boundary

This entry is an audio quality-assurance profile. It is not:

- a speech model
- a renderer
- a mastering service
- a publication authority
- a substitute for the release digest checks

## Required behavior

- Inspect the actual release media, not only source narration metadata.
- Prefer `outputs/remotion/qc/audio-qa.json` and
  `outputs/remotion/qc/audio-spectrogram.svg` when present.
- If the reusable artifacts are missing, run the generated core tool from the
  Remotion package, for example:

  ```powershell
  Push-Location PROJECT\release\outputs\remotion
  node scripts/audio-qa.mjs dist/render.mp4 qc/audio-qa.json qc/audio-spectrogram.svg
  Pop-Location
  ```

- Report objective measurements: speech RMS dBFS, whole-gap and interior-gap
  RMS dBFS, interior-gap SNR, high-frequency energy ratio above 8 kHz,
  spectral flatness, peak dBFS, source boundary jump and 10 ms edge RMS,
  source and encoded digests, producer, engine, and voice.
- Distinguish AAC boundary energy from steady noise. The managed QA excludes
  100 ms at each gap boundary when evaluating the interior noise floor but
  independently rejects discontinuous source speech boundaries. The
  spectrogram marks scene cuts; do not infer clean transitions from its
  whole-track resolution or a quiet gap interior.
- Investigate any failed boundary, noise-floor, or SNR gate. Listening at
  speech entrances and endings remains necessary for perceptual judgment;
  objective measurements alone cannot prove the absence of audible artifacts.
- Keep cleanup minimally invasive. Prefer the core-managed `A2SWE_AUDIO_CLEANUP`
  controls over ad hoc file edits:
  - `auto` high-pass filters speech segments at 35 Hz, tapers their first and
    last 25 ms, and applies low-pass denoise only for a measured hiss signature
  - `on` also forces the validated low-pass filter
  - `off` disables cleanup but does not bypass audio QA
  - Inserted silence remains untouched in all modes
- Never overwrite release evidence without preserving the previous digest and
  rerunning `release-verify`.

## Handoff output

Return:

- The media file inspected and its SHA-256 digest
- The producer path from narration metadata
- The exact metrics and thresholds
- Whether cleanup ran, and which actions were applied
- The spectrogram and metrics artifact paths
- The focused commands used for verification

## AgentYankers episodes

When the checkout contains `projects/agentyankers`, review an exported episode
directory as well as any core-managed Remotion narration. The directory holds
`episode.wav`, `chapters.json`, `show_notes.md`, `show_notes.json`,
`quality.json`, `rundown.json`, `marks.json`, and `sessions.json`. This profile
does not place calls, load PersonaPlex or VibeVoice, or copy voice-library
assets. The show model stays in `genaid_audio.agentyankers` on
`DarbotLM/darbot-vllm` main.

```powershell
node packages\core\src\cli.ts agentyankers-review --root projects\agentyankers\episodes\ep-fixture-moonlight --out projects\agentyankers\qc\episode-review.json
node packages\core\src\cli.ts agentyankers-highlights --root projects\agentyankers\episodes\ep-fixture-moonlight --out projects\agentyankers\qc\highlights
```

Required gates:

- Spectrogram. `quality.json` uses schema `agentyankers/audio-quality/v1` and the
  dlm-voicemapper balanced gate: at least 0.50 seconds, clipping ratio at most
  1%, a non-empty spectrogram, and a finite RMS. Measure `episode.wav` again.
  A passed gate with a silent file or an empty spectrogram fails.
- Disclosure. The rundown, the disclosure segment, show notes JSON, and show
  notes markdown contain the exact recording disclosure sentence.
- Publish consent. Every mark named in the show notes or the session ledger has
  an index record with `opted_in`, scope `publish` or `call_and_publish`, and
  `disclosure_accepted`. The ledger snapshot, `disclosure_played`, status
  `recorded`, and the disclosure sentence must agree. Call-only and opted-out
  marks fail the episode if they appear.
- Chapters. `chapters.json`, rundown chapters, and show note chapters match,
  and the markdown timecodes match those starts.
- Highlights. `agentyankers-highlights` writes Remotion props for
  `AgentYankersHighlight` only after the review passes. The composition is
  `projects/agentyankers/remotion/src/index.tsx`. Render it with the shared
  template Remotion install. Do not add a second Remotion runtime.

Phone numbers are refused. Findings name the file and do not repeat the matched
text. LiveKit, PersonaPlex, and VibeVoice secrets stay in environment variables
and are not written into the review.

Add to the handoff:

- Whether each AgentYankers gate passed
- The episode id and the consent ids that were verified
- The highlight plan path, and whether a Remotion render was invoked
