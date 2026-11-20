---
title: Domain bakeoff
description: Reproducible comparison of archived treatments with an adversarial diversity gate.
---

The `bakeoff` core command compares complete archived revision packages. It always
retains the first original by archived revision sequence and marks it ineligible in the report.
It never deletes a render, changes an archive status, promotes a winner, or
regenerates an archived package. The desktop **Tools** catalog exposes the same
command through `core.run`.

```powershell
npm run a2swe -- bakeoff --root projects/MY_PROJECT
```

Create `PROJECT/qc/bakeoff-treatments.json` after rendering the treatments:

```json
{
  "schemaVersion": "1.0.0",
  "treatments": [
    {
      "revisionTitle": "my-project-2026-01",
      "perspective": "An architecture walkthrough explaining system boundaries and controls",
      "paceIntent": "Calm and measured baseline"
    },
    {
      "revisionTitle": "my-project-2026-02",
      "perspective": "A tenant owner responding to a production incident under pressure",
      "paceIntent": "Short, urgent response beats",
      "contextNotes": "Use the same source pack with a new claim selection and story order",
      "agentNotes": "Independently authored diagrams and narration"
    },
    {
      "revisionTitle": "my-project-2026-03",
      "perspective": "An investment committee debating funding and operating accountability",
      "paceIntent": "Longer, consultative deliberation"
    }
  ],
  "sourceReceipts": [
    {"sourceId": "source-1", "path": "research/source-1.txt"}
  ]
}
```

`sourceReceipts` is optional. It can be declared within each treatment (preferred when
separate fetches reuse source IDs), overriding the global list for that treatment. Each supplied capture must match the corresponding
packaged DomainPack `contentHash`; it should contain the exact originally hashed
source bytes. Without separate captures, the report retains the packaged source
records, hashes, evidence quotes and URLs, and explicitly states that live URLs
were not re-fetched. Optional `outputPath` selects one original MP4 when a revision
contains several voice variants. Visual regeneration derivatives are excluded.
The earliest archived revision is included even if omitted from the manifest;
missing baseline evidence prevents diversity approval.

Use `--file PATH` for a different manifest, `--out DIRECTORY` for report placement,
and `--force` to remeasure media. Reports default to `qc/bakeoff/report.json` and
`report.md`. CLI exit code 1 means no candidate passed the gate; the complete
report is still written. Invalid inputs also fail with a diagnostic.

## Evidence and scoring

The rubric allocates 20 points each to five categories. Every check and every
pairwise diversity dimension must pass before a candidate becomes eligible.
A perfect score cannot make the original eligible.

| Category | Checks |
| --- | --- |
| Context | Ready packaged domain, supported claims/citations, source dates and any supplied source captures |
| Story | Substantive perspective annotation, at least 60 transcript words/24 unique words, a specific decision and at least three supported sections |
| Agent | Content/domain/render/approval/inventory/plan/parity digest chain; narration/WAV/profile/model/fork receipts; actual visual sources and renders |
| Output | Every parity output's actual file digest and byte count, requested formats, archived and packaged MP4 identity |
| Media | Digest-bound decoded-media report, 1080p video, 48 kHz stereo, no clipping or error findings, true peak ≤ −1 dBTP, −16 ± 4 LUFS and measured pace and energy |

Each selected pair, including each candidate versus the retained original, must
pass **all four** diversity dimensions:

- Transcript: different normalized text with word-trigram Jaccard similarity no
  greater than 0.65. Merely appending a new closing sentence does not pass.
- Perspective: substantive declared lenses with word Jaccard below 0.75, plus
  actual title/summary/decision/section-story trigram Jaccard below 0.85.
- Energy: at least an 8% difference in words per decoded minute, plus at least
  0.75 dB speech RMS, 0.5 LU loudness range, 0.04 speech activity ratio, or 120 Hz
  speech centroid difference. `paceIntent` is preserved as an annotation and
  cannot substitute for measurements. Voice IDs and normalized integrated LUFS
  alone do not establish different energy.
- Authored visuals: nonempty, disjoint actual authored source hashes and rendered
  pixel hashes. Brand marks are excluded. Encoded file hashes remain in the
  receipts; decoded RGBA pixel hashes prevent a new filename, ID or re-encoding
  from passing as a new visual. Generated visual source files must match their
  packaged section descriptions and asset inventory.

Historical packages are verified against their own retained receipts, without
regenerating them with the newest adapter. Source package paths come from each
revision's `output.package`; mutable current canonical content is never
substituted for a missing archive. Media analysis is reused only for the same
MP4 digest/size and current measurement fields. The JSON retains full transcripts,
source records, actual file receipts, measured differences, findings and rejection
reasons. Equal eligible scores resolve by revision title for reproducibility;
this is an evidence recommendation, not a claim of subjective editorial quality.

## Automatic generation

Enable **Adversarial video bakeoff** in the new project's Pro controls to require
the bakeoff during generation. The optional request field is
`evaluation: "adversarial-bakeoff"`; it is omitted for ordinary generation,
preserving existing request identities. It applies when video is selected.
The agent receives instructions to archive three originals, keep the first as
the rejected baseline, score all pairs and promote the exact recommended winner.
Challengers may use different validated catalog voices and speeds. The completion
check reruns the gate and compares the promoted release's content, parity,
MP4 and voice metadata with the scored archive. Two eligible challengers and
passing review rounds are required; a first guided draft cannot auto-complete.
The normal run deadline still governs the work (one hour by default); failure
to finish a valid winner is reported rather than bypassed.

The project Library includes an embedded HTML bakeoff report and the full JSON
and Markdown evidence. Scoring never promotes an archive itself; use
`revision-promote` and rerun the gate after selecting the recommended winner.
