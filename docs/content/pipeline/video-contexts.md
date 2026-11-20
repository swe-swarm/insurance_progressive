---
title: Video research context
description: Project-scoped public-video references and authorized local video observations with Yumlog provenance.
---

# Video research context

Source intake runs before a normal new-project agent starts. A YouTube source
creates a project context card from the official oEmbed response, canonical
watch/embed references and an available provider thumbnail. Authorized thumbnail
pixels can be measured and read locally; they are never described as watched
video frames. The system does not download YouTube footage or invent captions.

A supplied local MP4/WebM/MOV, or a supplied public HTTPS video file, can be
sampled for research. Public files use the existing guarded DNS/redirect path,
reject private addresses and credentials, and are bounded to128MiB and60seconds
per fetch. Actual FFprobe and decode checks verify usable video; an extension
or MIME label alone is insufficient. Unsupported/unavailable public media stays
a reference with an explicit coverage gap.

Call the ordinary `intake` tool with `projectId`, `input` and optional settings:

```json
{
  "projectId": "example",
  "input": "projects/example/assets/authorized-reference.mp4",
  "videoAnalysis": {"maxFrames": 36, "sampleEverySeconds": 10},
  "rights": {"basis": "user-provided", "usage": "analysis-only"}
}
```

`reference-only` or `videoAnalysis.enabled:false` prevents visual decoding.
Explicit `reusable-owned` applies only to caller-declared owned/licensed material;
a public reference is not a reuse license. Research footage, actor likenesses and
voices are not automatically copied into production. Cross-project files,
out-of-workspace sources and output junctions are rejected.

Each `intake/video-context/<contextId>/context.json` records source hashes,
rights, coverage and engine attribution. FFmpeg supplies actual media PTS and
bounded frame samples; installed Yumlog Native CLI supplies independent image
hash/dimension receipts; classic OS `Windows.Media.Ocr` supplies visible text.
The optional tools are never silently installed or replaced by a fabricated
analysis. Existing authorized VTT/SRT files may be supplied with `captionsPath`;
authored captions remain distinct from OCR and new speech recognition.

Palette values are quantized sampled pixels. Motion values are sampled pixel
differences. Text role mentions do not identify a performer. Brand, tone and
actors require source-grounded review; no identity or voice-cloning permission
is inferred. Canonical research facts remain separate.

The project Library exposes the HTML context card and JSON provenance.
`project.videoContext.list` returns exact-granted card/frame/media URLs for the
selected project. Review notes belong in
`agent/research/video-context-notes/<contextId>.json` and should bind to current
manifest/frame hashes. Generation receives these concrete evidence paths and
must respect their coverage and usage limits.

Local requirements are FFmpeg/FFprobe, an installed Yumlog Native CLI (or absolute
`A2SWE_YUMLOG_CLI`) and Windows classic OCR for visible text. `FFMPEG_PATH` and
`FFPROBE_PATH` select explicit executables. Missing capabilities produce partial
evidence and explicit gaps. A provider thumbnail has no invented media timestamp.
