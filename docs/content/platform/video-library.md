---
title: Video Library
description: Catalog and evidence model for retained repository video outputs.
---

## Purpose

[Open the interactive Revision Library](/video-library) to browse every committed
insurance_progressive movie, revision, release variant, review candidate, generated
intermediate, QC link, and source-evidence record.

The library is a catalog layer. It is not a publication or rights-clearance
system.

## Current repository boundary

Repository projects can be works in progress. A media file or gallery card does not
prove that a project is complete or cleared for sharing.

Matching QC is shown only when the report digest matches the selected media file.
Source footage under `intake/`, captured source media, and original workspace
recordings are intentionally excluded.

## Visual comparisons

An archived video can retain its **Original** alongside two visual variations:
**Editorial** and **Studio**. The Visual version filter selects these separately
from narration voice and engine. Each variation points to the original filename
and SHA-256, its design digest, and optional project-relative design evidence.
The original video and revision status remain unchanged.

These variations use `reference-recomposition`: a new visual composition with
the original narration. They are not historical release-package rebuilds. Older
revisions often retain the movie without the authoring package needed for an
exact rebuild. Visual comparisons do not inherit a package or release digest.

The catalog indexes every generated, tracked video. Playback streams from the
commit-pinned GitHub Media URL so Pages does not duplicate large LFS movies. The
catalog still retains each repository path, byte count, dimensions, duration,
frame rate, codec and SHA-256.

Visual-variation posters are derived from the retained MP4 during a clean build,
so documentation builds need FFmpeg. The media catalog, movie digests and review
contact sheets remain versioned; generated variation thumbnails stay local.

## Recommended states

| State | Meaning |
| --- | --- |
| `draft` | Project exists but required inputs are incomplete |
| `candidate` | A render exists and automated checks have run |
| `verified` | Package digests and QC evidence are present |
| `superseded` | A newer revision exists and the older one is retained |
| `withdrawn` | The artifact remains auditable but should not be reused |

## Verification checklist

1. Verify the package digests.
2. Verify the output QC evidence.
3. Link the source project and release records.
4. Record limitations and unresolved gaps.

Sharing or publication decisions remain external to the library.

## Flipcard manifest

Flipcard details expose Overview, Evidence, Ranking, Comments, and Schema tabs.
Cards use Microsoft Flipcard `v0.1`:

- Schema: `https://microsoft.github.io/flipcard/schema/v0.1.json`
- Manifest version: `0.1`
- Media identity: the catalog entry's ID and SHA-256
- Evidence: repository paths and matching QC when available
- Review: v0.1 rejects extra top-level fields, so the viewer's rating, comment
  and last submission travel in `metadata["x-review"]`

Ratings use a 1-10 scale (1 = poor, 10 = excellent). Ratings and comments are
keyed by video ID plus movie SHA-256 in browser storage, so a replaced render
does not inherit a review from older bytes. Earlier thumbs up and thumbs down
votes are converted to 8 and 3.

## Sending feedback to Autobot Claims

Submit signs the viewer in with Microsoft (MSAL popup) and sends a
`videoFeedback` message, with the rating, comment and Flipcard JSON, to
the Copilot Studio agent `autobot_claims` through the Microsoft 365 Agents SDK.
The agent runs on the new Copilot Studio experience, which ignores event
activities, so the payload goes as a message (the same object is kept in the
activity `value`). The agent's `video-feedback-to-github` skill files a GitHub
issue in `swe-swarm/insurance_progressive` with the GitHub MCP Server tool and
replies with the issue link. The page
shows the issue number when the agent replies with the issue link; otherwise
the feedback stays in the browser marked as not confirmed.

The connection is configured in `docs/video-library/agent-config.json`
(`tenantId`, `clientId`, `environmentId`, `schemaName`, `redirectPath`). While
`clientId` is empty, Submit reports that sending is not connected and keeps the
feedback in the browser. The client bundle and the sign-in redirect bridge are
built from `docs/agent-feedback/` with `npm ci` and `npm run build` in that
folder.
