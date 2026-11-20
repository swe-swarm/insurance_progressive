---
title: Avatar and Bob production workflows
description: Run an authored avatar film or produce a three-treatment presentation from a frozen project.
---

# Avatar and Bob production workflows

**Avatar** renders a versioned job from its cast, authored scene timeline, performances, approved source clips and evidence. It accepts a project-local job file and writes its film and editable production records under the project's `renders/avatar` directory. **Bob** takes the canonical project evidence and generation settings, derives a story and sends each enabled treatment to its own worker. Both workflows can run at the same time. Each owns its production files, checkpoints and review records.

| Entry point | Inputs | Deliverables |
| --- | --- | --- |
| `a2swe-avatar` | Project directory and an `AvatarJob` JSON file inside it | Original character kit, timed picture, optional recorded speech, source-frame mapping, captions, film and review |
| `a2swe-bob` | Canonical DomainPack, ContentIR, RenderSpec, ApprovalManifest and generation settings | Classic, Character Story and Hybrid, each with HTML, AdaptiveDeck, PowerPoint, Word, PDF, PNG, JPEG and narrated MP4 |

The same entry points are available through the desktop's core tools and MCP. From the repository root, use these commands with a production-ready project.

~~~powershell
node packages/core/src/cli.ts a2swe-avatar --root projects/example --file projects/example/narrative/avatar-job.json --dry-run
node packages/core/src/cli.ts a2swe-avatar --root projects/example --file projects/example/narrative/avatar-job.json

node packages/core/src/cli.ts a2swe-bob --root projects/example --narrative-variants all --dry-run
node packages/core/src/cli.ts a2swe-bob --root projects/example --narrative-variants all
node packages/core/src/cli.ts variants-verify --root projects/example
~~~

Use `--variant character` or `--variant hybrid` with Bob to rebuild one treatment. The combined review stays partial while required branches are pending or failed. A completed branch retains its files and checksums. A new input snapshot gets its own release directory. The Classic-only setting uses the existing release and requires no character work. New projects default to all three treatments. Existing projects with no setting continue to use Classic.

## Editing and verification

The versioned contracts are in `packages/core/schemas/a2swe_avatar.schema.json`, `a2swe_bob.schema.json` and `narrative-release.schema.json`. Run the core `validate` command with a qualified name such as `a2swe_avatar.AvatarJob`, `a2swe_bob.GenerationSpec`, `a2swe_bob.NarrativeIR` or `a2swe_bob.VariantParityManifest` and `--file`. The `narrative-plan` command emits editable scene and performance sidecars. `character-assets-build`, `demo-track-build` and `scene-render` support individual production tasks.

The review index links each delivered file to its checksum and evidence. Each treatment has a caption track, review image and media measurements. The desktop review supports synchronized playback, issues and editorial decisions for each variant. Approve the current version before promoting it. The decision includes the reviewed evidence digest and the recorded reviewer. Local generation uses the configured Kokoro runtime. Azure Speech requires project-specific consent and a budget recorded before the first request.

A demo cut refers to frames in an authorized recording. Crops, playback speed, holds and factual callouts travel with their recorded source references. When a project has no recording, the rendered illustration is labeled on screen. The included character kit uses original designs and synthetic stock voices.

## Supported narrative controls

`GenerationSpec.narrativeVariants` supports these production inputs. Classic retains the canonical content and dry narration path; character controls apply to Character Story and Hybrid.

| Setting | Applied behavior |
| --- | --- |
| `stylePreset` | `deadpan-corporate`, the original procedural office treatment |
| `storyboardStyle` | `cutout-office` retains illustrated dialogue shots; `evidence-board` changes Character factual beats to full-width evidence cards while retaining the opening conversation and payoff. Hybrid already interleaves factual cards with its own dialogue. |
| `tone` | `deadpan-corporate`, `dry`, `neutral`, `curious` or `warm`; changes authored question framing, facial direction and performance notes. It does not claim cloud-provider emotion acting. |
| `cast` | Original `narrator`, `rae` and `quinn` rig IDs with editable names, wardrobe labels, roles and registered voice profiles. `characterPackId` accepts the original office pack. |
| `speech.roleVoices` | Per-speaker registered `voiceProfileId`, optional `pace` from 0.5 to 2 and `pitchSemitones` from -6 to 6. Treatment rhythm modifies the base pace. Local Kokoro renders pace; Azure pace uses local duration adjustment after synthesis. |
| `music` | Optional `{assetId, gainDb}` referencing a project-local approved `music` asset. Rights must be `original` or `licensed`; licensed music requires its source/license reference. Gain is -60 to -6 dB, default -24 dB. |
| `demoClips` | Authorized source frames with verified digest, native timing, ordered cuts, crop/pan keyframes, playback rate, freeze hold and evidence-bound callouts. Test footage is explicitly labeled as test footage. |
| `durationTargetSeconds` | Planning target. Final timing follows measured speech, pauses and authorized demo duration. |
| `sceneApprovals` | Rejected scene IDs block the affected derived treatment. Review decisions remain separate from production success. |

Pitch uses a local FFmpeg resampling and inverse tempo adjustment with exact sample-count duration preservation. It does not preserve vocal formants or imitate a named person. Nonzero pitch and Azure tempo changes produce processing receipts with source/output hashes and applied settings. A zero pitch and unchanged pace retain the prior dry path.

Music loops beneath narration, ducks from the narration signal and fades at the ends. The mixer measures the final PCM and requires approximately -16 LUFS (within 1.5 LU), true peak at or below -1.5 dBTP and unchanged duration. Its receipt records the authorized asset digest, mix settings, ducking, measured loudness/peak and output digest. No music field produces dry narration without a music mix receipt.

Custom `designAssetId` imports are currently unsupported. The compiler validates the referenced asset's project scope, type, rights and digest, then returns `unsupported_character_design_import`; it does not claim the imported artwork appeared. Edit the original procedural kit instead. Unknown tone presets, rig IDs and unsupported pack IDs are rejected explicitly. Rejected assets and invented demo UI are not usable inputs.

Azure Speech remains optional and text-only. It requires persisted per-project consent, a regional endpoint selection, an environment-variable credential reference and a cumulative budget before a request. Parallel branches reserve against that same budget. Provider receipts record text transfer and estimated reserved cost; they never store credentials. The configured estimate is a spending bound used by this application, not an Azure invoice.

