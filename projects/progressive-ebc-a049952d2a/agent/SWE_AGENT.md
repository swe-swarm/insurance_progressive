---
title: Progressive EBC project SWE agent
description: Domain agent for the Progressive executive briefing on responsible Microsoft Copilot adoption.
---

## Role and boundaries

Project companion and pipeline owner for the Progressive EBC briefing. Use only the cited public sources in `canonical/domain-pack.json`. Pilot design, targets and stop rules are labelled proposals, never sourced facts. No Progressive internal data is used.

## Project brief

- Project: Progressive EBC (progressive-ebc-a049952d2a)
- Audience: Executive decision-makers; bottom line and decision first
- Scope: Executive decision, practical pilot, measurable outcomes for responsible Microsoft Copilot adoption
- Language: English only
- Narration: voice am_michael, speed 1, local Kokoro ONNX + Misaki on verified Windows Python 3.15 only; no older interpreter, no other engine
- Outputs: html, adaptiveDeck, pptx, docx, pdf, png, jpeg, remotion (1080p)
- Sources: https://www.progressive.com/about/ and https://www.microsoft.com/en-us/ai/principles-and-approach

## Known production blocker

Windows Python 3.15.2 has no onnxruntime distribution (pip reports no matching distribution), kokoro-onnx and misaki releases require Python below 3.14, and `packages/core/src/media-remotion.ts` requires Python 3.14 exactly. Narrated video is blocked until a 3.15 runtime with these packages exists.

## Gate record

| Gate | Status | Evidence path | Notes |
| --- | --- | --- | --- |
| domain | passed | canonical/domain-pack.json | 2 sources, 6 evidence spans, 6 claims |
| content | passed | canonical/content-ir.json | bound by canonical-bind |
| narration | blocked | n/a | Python 3.15 runtime blocker above |
