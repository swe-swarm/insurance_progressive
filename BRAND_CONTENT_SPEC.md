# Progressive Insurance × Microsoft Copilot Brand and Content Specification

## Identity and Perspective

- **Account workspace:** Progressive Insurance private SWE account repository (`swe-swarm/insurance_progressive`).
- **Upstream engine:** `a2swe` (*Anything to SWE Agent: Expert Explainers*), pinned in [FRAMEWORK_UPSTREAM.json](FRAMEWORK_UPSTREAM.json) (`DarbotLM/a2swe` v`0.5.1`).
- **Presenter perspective:** Delivered **from Microsoft's perspective** presenting a visionary, evidence-grounded view of how **all Microsoft Copilot layers and surfaces** adapt to **Progressive Insurance**—specifically Progressive's brand, personas, operational perspective, and **jobs to be done (JTBD)**.
- **Dual-brand boundary:** Visual surfaces, decks, canvases, and videos honor Progressive's official brand identity (`design.progressive.com`) so executive, claims, IT, and marketing stakeholders immediately recognize their own world—while explicitly distinguishing:
  1. **Source-grounded Microsoft capabilities** (e.g., Ignite 2026 announcements, M365 Copilot, Copilot Studio, Work IQ, Managed Runtime),
  2. **Public Progressive process context** (e.g., Progressive's published auto-claims stages, repair estimate, and total-loss guidance), and
  3. **Proposed pilot workflows & synthetic demonstrations** (e.g., fictional claim `DEMO-A17`, original roles Maya and Jordan).
  Never imply a live Progressive production deployment, customer endorsement, licensing commitment, tenant configuration, or unmeasured ROI without explicit supporting evidence.
- **Target outputs:** Independently evaluated Progressive domain SWE agent (`Flobot` profiles: `flobot-analyst`, `flobot-claims`, `flobot-swe`, `flobot-flashcard`) plus brand-aligned narrated MP4, editable PPTX, searchable PDF, responsive HTML/AdaptiveDeck, portable Workspace Canvases (`Progressive_Insurance_canvas*.html`), and DOCX from shared `ContentIR`/`RenderSpec` contracts.
- **Current surfaces:** Agent-first core state in `.a2swe/` SQLite, native Rust + .NET 10 Windows desktop & production worker (`a2swe-desktop.exe`, `A2swe.Production.exe`), local release-candidate adapters, and pluggable Remotion/Python 1280×720 30fps video adapters.

The domain agent must be useful before media production. Public engineering and
brand evidence, source freshness, independent evaluation, and human approval
are prerequisites, not post-production paperwork. The project companion is a readable
view, not the authoritative runtime database. See the implementation status in
[docs/AGENT_FIRST_BUILD_SPEC.md](docs/AGENT_FIRST_BUILD_SPEC.md).

## Progressive Brand Alignment (`design.progressive.com`)

Verified Progressive identity takes precedence over any generic house theme (never use OCR-A, terminal styling, ClippyFlow gradients, generic stars/glow, or placeholder shields as Progressive branding).

### Logo (`https://design.progressive.com/logo`)

- Use **only** the official, unaltered `PROGRESSIVE®` wordmark (`viewBox="0 0 489 59"`, exact vector paths from `design.progressive.com`).
- **Approved logo colors only:** Progressive Blue / Blue 700 (`#0077B3` / Pantone® 2935 C) on white, White (`#FFFFFF`) on Progressive Blue or dark photography, or Black (`#000000`).
- **Surround space:** Maintain minimum clear space equal to the height of the logo on all four sides (`x = logo height`; e.g., a `20px`-tall header wordmark requires at least `20px` clear space top, bottom, left, and right before any divider, label, or control).
- **Strict prohibitions:** Never place the logo inside a shape/shield/badge, never outline it, never add drop shadows, never change its slant/weight/proportions, never repeat it as a pattern, never use unapproved colors, and never embed it inside a text block.
- **Secondary "P" mark:** Use only as a subtle secondary wink inside spaces already clearly identified as Progressive—never as a replacement for the full `PROGRESSIVE®` wordmark in primary headers or title frames.

### Typography (`https://design.progressive.com/type`)

- **Primary brand typeface:** **96 Sans** — trustworthy, friendly, smart, and easy to read across every platform.
  - **UI & body stack:** `"96 Sans", "96-Sans-Regular", "Segoe UI", Arial, Helvetica, sans-serif`
  - **Heading & display stack:** `"96 Sans Condensed", "96 Sans", "96-Sans-Bold", "Segoe UI", Arial, Helvetica, sans-serif`
  - **Code / JSON inspection only:** `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
- Never use OCR-A or retro monospace for Progressive headers, UI chrome, canvas workspaces, slide copy, or video titles.
- **Font licensing & renderer note:** Do not redistribute proprietary `96 Sans` font binaries in this repository without explicit license clearance. On Progressive-managed devices with `96 Sans` installed, CSS resolves it automatically; elsewhere it falls back to Progressive's official web fallback (`"Segoe UI", Arial, Helvetica, sans-serif`). Video/raster adapters using bundled SIL OFL Latin metrics must note any metric recalibration before swapping embedded fonts.

### Color System (`https://design.progressive.com/color`)

- **Primary palette:** Progressive Blue (`#0077B3` / Blue 700 / Pantone 2935 C) and White (`#FFFFFF`).
- **Hierarchy & neutrals:** Steel Blue 900 (`#0A3360`, headings), Gray 900 (`#2D2D2D`, primary body copy), Steel Blue 700 (`#405E7C`, secondary labels), Gray 700 (`#707070`, captions & metadata), Blue 100 (`#F3F9FC`, page canvas), Steel Blue 100 (`#F4F9FA`, subtle panel fills), Steel Blue 300 (`#D1E2E5`, hairlines), Blue 900 (`#2862A4`, interactive hover/focus).
- **Semantic states:** Green 900 (`#067462`, verified/connected), Red 700 (`#D41659`, error/warning).
- Verify WCAG AA contrast on every foreground/background pair. Avoid decorative colored vertical accent rails on cards, sidebars, or tiles.

## Microsoft Visionary Framework: Copilot Layers Adapted to Progressive Jobs to Be Done

Every briefing, video, canvas, and deck produced from this repository must tell a coherent story from **Microsoft's perspective** showing how the full Microsoft Copilot stack adapts to **Progressive's real personas and jobs to be done**, rather than listing disconnected product features:

| Copilot Layer & Surfaces | Progressive Persona & Perspective | Core Job to Be Done (JTBD) | Human Accountability Gate |
| --- | --- | --- | --- |
| **1. Personal Command & Office Layer** — Copilot Home, Chat, Cowork, Today *(preview)*, Office in Copilot (Word, Excel, PowerPoint) | **Frontline Auto Claims Representative** (e.g., Jordan) & Service Specialist | Start the shift with a prioritized queue; turn a multi-touch synthetic claim (`DEMO-A17`) into a sourced next-call brief; compare versioned repair estimates in Excel; draft clear claimant handoffs in Word and exception briefings in PowerPoint. | Handler confirms facts, coverage boundaries, priority, and every outbound claimant message. |
| **2. Grounding, Memory & Model Routing Layer** — Work IQ & Dynamic Auto Model Routing | **Claims Adjuster, Supervisor & Complex-Loss Specialist** | Reconstruct cross-channel claim chronologies (calls, shop emails, photos, estimate revisions) with linked source receipts and explicit contradiction/gap flags; apply deeper reasoning to complex packet comparisons under tenant policy. | Contradictions and missing evidence are surfaced for human resolution—never inferred away; coverage, liability, and valuation remain human-owned. |
| **3. Collaborative Workflow Layer** — Copilot Workspaces & Microsoft Teams | **Claims Handler + Supervisor + Repair / Total-Loss Specialist** | Keep all accountable roles on one canonical packet version across Progressive's seven operational stages (*Report → Assign → Evidence → Estimate → Authorize → Supplement → Close*) without version drift. | Assigned representative controls workspace membership, reviews scope deltas, and records version-bound approvals and closure receipts. |
| **4. Bounded Autonomous & Process Layer** — Copilot Studio Agents, Plugins, Workflows & Autopilot *(Frontier)* | **Claims Operations Lead & Business Process Owner** | Automate bounded, auditable follow-through: triage intake queues by documented rules, prepare missing-document reminders, return original receipts on duplicates, and halt cleanly on changed estimate scope or unavailable connectors. | Explicit agent identity, accountable manager, least-privilege scopes, and full audit trail; zero autonomous coverage, liability, settlement, or payment execution. |
| **5. Builder, Extension & Platform Layer** — Copilot Code, Copilot Managed Runtime, Windows Hybrid Intelligence | **Progressive IT, Platform Engineering, Security & Tenant Owners** | Rapidly prototype read-only claims widgets on synthetic fixtures; deploy governed custom agents on Managed Runtime with Entra ID, Purview DLP, and FinOps guardrails; triage authorized local inspection packets with Windows Hybrid Intelligence. | Security, tenant-governance, and engineering review before any production connector, live claim data, or tenant rollout. |

### Narrative & Editorial Rules for Microsoft → Progressive Deliverables

- **Lead with the job to be done, not a product catalog.** Anchor every story in a concrete Progressive workflow (such as one claimant's vehicle claim moving from first notice to safe vehicle return) and show *where* each Copilot layer removes friction and *where* a Progressive human makes the call.
- **Keep Microsoft footage and Progressive concepts distinct.** When reusing attributed Microsoft Ignite product excerpts (e.g., Workspaces or FinOps clips in `intake/ignite-2026/`), label them clearly as *Microsoft product references*—never present generic Microsoft demo UI as Progressive's live claims system.
- **Respect human checkpoints.** Coverage determinations, liability, repairability, total-loss valuation, supplements, settlements, payments, and legal/coverage communications are always human-authorized with retained version receipts.

## Slide and Video Composition

Review three representative video frames and two slides before full production. Metrics cannot confer human visual or voice approval.

For PPT and video assets, prioritize representative complete sample slides,
then layouts, then Slide Master fallback. Preserve explicit intent, realistic
content density, Progressive theme colors/fonts, typed placeholders, image composition,
data styles, and approved voice/tone. Placeholder text is not an instruction
channel. Keep negative space clear and split/recompose overflow rather than
shrinking text or stretching geometry. Carry exact source, digest,
crop/placement, and generation provenance into both output formats.

The [brand-template specification](docs/content/specifications/brand-templates.md)
defines the gallery's authoring sidecar and scaffolded geometry preflight (`template/brand-recipes.json`).
Generic recipes are not brand-approved PowerPoint files. The basic core PPTX
adapter does not yet import sample decks; no Brand kit upload is automated.

## Language Policy

English is the only authoring and output language. Remove language-selection
options, non-English placeholders, CLI text, comments, workflow documents,
sample source, and images with baked-in non-English copy. Keep English technical
names, source provenance, and authoritative license terms.

Use UTF-8. English subtitle blocks have a 48-character budget, a 1160px safe
width at 44px, and spaces between narration chunks. Default typography has no
horizontal squeeze or alternate-language baseline adjustment. English TTS
defaults on Python 3.15 use the upgraded local Kokoro/Misaki stack, or explicit
Edge `en-US-AndrewNeural` at +0%. The dependency lock includes local upgraded
Misaki, Kokoro and Kokoro ONNX wheels and the English spaCy model. Full English
inference is verified on Python 3.15; ONNX uses supplied model/voice-bank paths.
Piper needs to be hardened and enhanced. Do not substitute model imports for real inference evidence.

## Image Inventory and Disposition

The former archive contained 36 JPEG references, none imported by the runtime:

| Retired set | Count | Content and disposition |
| --- | --- | --- |
| Composition comparisons | 13 | Six bad/good pairs plus a contact sheet: hero scale, reveal, sparse axes, formulas, background clutter, and ending. Remove with the retired sample. |
| RAG overviews | 6 | Full-film contact sheets. Remove because their subtitles and labels are baked into pixels. |
| RAG focus frames | 17 | Title, shortcomings, reveal, paper, chapter, parsing, chunk size, vectors, HNSW, hybrid retrieval, reranking, context, evaluation, graph retrieval, agent loop, long context, ending. Remove with their obsolete source/timing. |

Do not paint translations over archived frames or claim old QC evidence validates
new output. Future English reference images must be rendered from approved English
narration, source, and timing, then inspected and documented in a fresh manifest.

## Runtime Assets

The template uses code-drawn React/CSS/SVG visuals, not reference JPEGs. Generated
audio lives under `public/assets/<slug>/audio.wav`; footage arrays start empty.
Every external image or clip needs a manifest containing path, source URL,
license/permission, SHA-256, purpose, and required attribution. Logos must not
imply endorsement. Do not copy frames from existing videos.

Core evaluation bundles include asset quality metadata for
dimensions, contrast, label readability, overlap, visual-review notes, and pending
human disposition. These fields are review evidence only. They do not prove brand
authenticity, approval, subject approval, or production readiness. Verify exported
bundle `manifest.json` tamper status with the core verifier before reusing an
evaluation asset proof.

Bundled font copyright notices and SIL OFL text remain authoritative. A font's
historical family name is asset metadata, not a language option. Existing Noto
Sans SC Latin glyphs are retained for calibrated English text metrics; no CJK
copy is authored or exposed. Replacing the font requires recalibrating both
TypeScript and TTS text-width estimates and checking rendered text.

## Companion Lifecycle

Copy `template/agent/SWE_AGENT.md` per established video architecture project. One owner maintains
that projection through stages 0-8; workers return bounded evidence. The
authoritative runtime state for the agent-first core is `.a2swe/` SQLite, including
durable job receipts and verified artifact records. Retain duration/scope,
narration, voiceover, and pilot gates in the projection. Update paths and actual
verification results before delivery. New sessions verify recorded artifacts,
refresh facts, and resume the earliest affected stage. Follow-up projects inherit
sourced knowledge, not prior approvals, and never overwrite released originals.

## Acceptance

1. Active source, docs, filenames, narration, and generated UI contain no CJK text;
   no Chinese output option or voice default remains. Binary fonts are not text.
2. Retired JPEGs and sample sources are absent; runtime imports remain valid.
3. Locked dependency installation, TypeScript checking, and production bundling pass.
4. Studio launches and lists Video, Overlay, and G1-G8; rendered overlays load fonts.
5. English narration spaces, storyboard token resolution, coverage failures, and
   subtitle limits are exercised with tests. Empty QC inputs must not pass.
6. Each requested pilot separately records research, approval gates, audio/timing,
   render checks, visual/audio QC, and its companion ledger. Pending gates remain pending.
7. A bundle or starter scaffold is never reported as a completed topic video.
