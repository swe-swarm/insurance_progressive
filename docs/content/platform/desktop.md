---
title: Native desktop and agent widget
description: Run the Tauri desktop workspace, connect the Copilot SDK, and use a2swe tools and source-linked library assets.
---

## Runtime boundaries

The desktop app uses a Rust Tauri host and a local web UI. Rust owns the desktop
windows and the lifecycle of a Node bridge. The bridge uses the existing
`library/integrations/copilot/` SDK integration and exposes a2swe operations
through MCP. It does not replace the core CLI or implement a second renderer.

The main workspace and floating agent widget share one bridge and agent session.
The widget is an always-on-top window, not an independent agent with a separate
copy of project state.

The optimized Windows host has been exercised with authenticated Copilot
responses in both windows, MCP core command execution, image preview, knowledge
search, public URL intake, and a permission-gated workspace write approved from
the widget. These checks use the native WebView2 bridge, not browser mocks.

This is a local developer application. It requires an a2swe checkout, Node 26,
the integration dependencies, and an authenticated Copilot runtime. Generating
media also requires the existing Python 3.15 speech environment and local
models. Installing the desktop application does not install models or grant
Copilot access automatically.

## Bridge and MCP commands

Build or start the native app with Rust stable, Windows C++ build tools and
WebView2 installed:

```powershell
npm --prefix apps/desktop ci
npm run desktop
npm run desktop:check
npm run desktop:build
```

Use Settings to select the checkout and an absolute Node 26 executable when
Node 26 is not the default on `PATH`. Save and reconnect applies changes without
restarting the desktop app. Closing the console while the widget is visible
keeps the shared session available.

Install the existing integration's locked dependencies:

```powershell
npm --prefix library/integrations/copilot ci
node library/integrations/copilot/session.ts --doctor
```

The native host starts the bridge automatically. For another MCP client, register
this local stdio server with Node 26 and an absolute workspace path:

```powershell
node library/integrations/copilot/mcp-server.ts --workspace C:\path\to\a2swe
```

`npm run mcp` and `npm run copilot:desktop` also expose the MCP and JSON-lines
entry points. Use direct Node commands when passing arguments through a host
that modifies npm option separators.

The MCP server exposes core command schemas, workspace read/write, project and
library discovery, knowledge search, and intake. Agent and skill markdown is
available as source resources; these files are instructions, not independently
running tools.

## Agent Client Protocol over HTTP

Editors and orchestrators that speak the Agent Client Protocol (ACP) can drive
a2swe over streamable HTTP with Server-Sent Events. The server wraps the same
bridge the desktop app uses, so prompts, tool calls, permissions, projects,
wiki and studio state behave the same as in the native UI.

```powershell
$env:A2SWE_ACP_TOKEN = '<at least 16 characters>'
node library/integrations/copilot/acp-server.ts --workspace C:\path\to\a2swe --port 8765
node library/integrations/copilot/acp-client.ts --url http://127.0.0.1:8765/acp --token $env:A2SWE_ACP_TOKEN --smoke
```

The server prints its URL and token as JSON; it generates a random token when
`A2SWE_ACP_TOKEN` is not set. `npm run acp` and `npm run acp:smoke` are
shortcuts for the same entry points.

- One endpoint, `/acp`. `POST` carries JSON-RPC requests, notifications and
  responses; `GET` opens the session's event stream (`Last-Event-ID` replays
  missed events); `DELETE` ends the session.
- Every request needs `Authorization: Bearer <token>`. Requests with a
  non-loopback `Origin` are refused, and the server binds to loopback unless
  `--allow-remote` is passed.
- `initialize` returns the `acp-session-id` header that later requests must send.
- `session/new`, `session/load`, `session/prompt` and `session/cancel` map to
  the bridge's agent run. Prompt turns stream `session/update` notifications
  (`agent_message_chunk`, `tool_call`, `tool_call_update`) and ask the client
  with `session/request_permission` before gated actions.
- `_a2swe/tools/list` and `_a2swe/tools/call` expose the workspace tools.
  `_a2swe/bridge` calls any method on the desktop bridge allowlist, and every
  bridge event is forwarded as an `_a2swe/event` notification for UI clients.

## Workspace and agent context

Use **New project** to generate from a prompt, or **New project with this** on a
library card to start with selected context. The default UI is one prompt and
one Generate button. It creates a domain SWE agent and all eight presentation
formats automatically. Expand **Pro mode** for multiple source URLs, a brand
site, the audience to align for, library entries, voice and speed, naming, output
selection, and guided execution. A brand site's colors and fonts become the
project's brand theme before the agent starts; see
[Render and quality control](../pipeline/render-and-quality.md#brand-themes).
**Align for** chooses internal or external readers; see
[Audience alignment](../pipeline/audience-alignment.md).
Guided mode requests tool approvals; the default Generate action authorizes
Auto generation as described beside the button. Existing projects are never
overwritten.

Auto mode verifies the requested release formats, runbook, domain companion and
voice settings, then runs graded review rounds (see below) up to the requested
precision. It reports failure rather than looping indefinitely or declaring an
unverified project complete. Stop also cancels initialization/source intake
before a model turn starts.

### Run options

`project.generate` accepts these optional `GenerationRequest` fields. Each falls
back to the project default in `projects/<id>/canonical/generation-defaults.json`
(same keys, plus `narrationWpm: {min, max}` for the tone grade), then to the
built-in default. `timeout`, `precision`, `precisionPreset` and `pointsBudget`
are run controls: they are excluded from the request identity, so a retry may
change them.

| Field | Values | Default |
| --- | --- | --- |
| `timeout` | `5m`, `10m`, `15m`, `30m`, `1h` (full run) | `1h` |
| `quality` | `full`, `quick` | `full` |
| `precisionPreset` | `draft` (2), `standard` (4), `high` (6), `maximum` (8) | `standard` |
| `precision` | integer 2-8; overrides the preset | from the preset |
| `pointsBudget` | integer 1-1000 | 2 points per timeout minute (10, 20, 30, 60, 120) |

**Timeout.** The running state in `.a2swe/project-generation/<id>.json` records
`budget.pid`, `budget.bridgeInstanceId`, `budget.sessionId`, `budget.startedAt`,
`budget.deadlineAt` and a `budget.heartbeatAt` refreshed every 15 seconds. At the
deadline the bridge aborts the agent turn and local tools, denies further tool
calls, saves the state as `timed_out` with the completed modules, and releases
the lock. A running state is stale, and is reclaimed instead of blocking a retry
or another project, when it is more than 60 seconds past its deadline, its
heartbeat is older than 60 seconds, its PID is gone, or (in the owning process)
its session is no longer attached. Running states written before heartbeats
existed are stale after 61 minutes.

**Module budgets.** The session budget is split into module budgets that sum to
the deadline: brand-theme 2%, source-intake 6%, research 12%, authoring 14%,
assets 6%, production 22%, QC 12%, review 18%, release-verify 4% and a 4%
finalize reserve. Tool calls (core commands, MCP tools and connectors, skills,
plugins and media review) are units budgeted under the module they belong to.
Time a module does not use, or a module that is skipped, becomes extra time;
an overrunning module draws on that slack, and only the session deadline stops
the run. Before and after every tool call the agent receives a line such as:

```text
[a2swe budget] module production 6m12s left of 13m12s · session 31m40s left · extra 4m05s · points 56/120 (+12 bonus) · review round 2/4
```

The same line appears in `project.generation.budget` and `project.generation.unit`
bridge events, in `project.generation.status`, in the desktop status panel and
from the `a2swe.run_status` MCP tool.

**Points.** One point per 30 seconds of session time, computed from
`budget.startedAt`, so points survive restarts. At 80% of the points budget the
bridge emits `project.generation.points` with `kind: "warning"`; at the budget it
emits `kind: "exhausted"`, sets `budget.points.exhausted` and tells the agent once
"points budget reached: wrap up and finalize". Points never change the deadline,
budgets, gates or thresholds.

**Quick pass.** `quality: "quick"` runs the full pipeline and the same seven
runbook gates with a lighter video: `canonical-bind` writes `video.profile:
"quick"` and 15 fps into the RenderSpec (half of 30 fps, so half the frames),
the composition collapses staggered headline words and element entrances into
one shared entrance per scene, and Remotion renders with `--concurrency=25%` and
`--x264-preset=veryfast`. Narration synthesis, mastering and the encoded audio
are unchanged. The profile is recorded in `render-spec.json`, `timeline.json`,
`qc/render-receipt.json` and the revision notes. Full runs keep 30 fps and their
existing checks. Quick pass caps precision at `standard` unless the request sets
`precision` or `precisionPreset`.

### Review rounds and bonus points

Round 1 is the agent's first complete production. It is a draft: it earns no
points and its result does not count even if it passes. Rounds 2 to `precision`
each review the whole package (all requested formats, against each other and
`canonical/content-ir.json`) through a rotating lens: source accuracy and
grounding, audience and executive narrative, brand and theme fidelity, media and
technical QC, accessibility and readability, cross-format consistency, then
whole-package cross-checks. The agent records each round in
`qc/review/round-N.json` (`round`, `lens`, `formatsReviewed`, `findings` with
`severity` and `status`, and `toneFit` for the narrative lens). A round passes
when the completion gates pass, the record covers every requested format and no
high or medium finding is open. The run may finish from round
`2 + floor((precision - 2) / 2)` (2, 3, 4 or 5 for the presets).

Bonus points are separate from time points and never change gates:

- review bonus `round(20 * (precision - passRound) / (precision - 2))`, or a flat
  20 for `draft` passing at round 2
- quality: +1 per resolved finding in a passing round with no open high or
  medium findings, at most 10 per round, paid only on a passing exit
- grades: +5 when audio and tone are both A, +2 when both are B or better; an F
  on either blocks every bonus

Audio and narration-tone grades (0-100, A at 90+, B 80+, C 70+, D 60+, F below)
are written to `qc/review/grades-round-N.json`. Audio uses loudness against
-16 LUFS, true peak against -1 dBTP, clipping, pause noise floor and SNR, sample
rate and channels, and audio/video duration drift. Tone uses words per minute
(140-170 by default), pause lengths, caption-to-narration alignment and the
review's tone-fit rubric. Lip-sync offset, prosody and ASR are not measured and
are reported as such. `qc/review/rounds.json` and the current revision's notes
record lenses, findings, grades and bonus.

Select the local a2swe checkout and a project before starting a session. The
project list includes nested projects, such as customer overviews under
`projects/executive_status_updates/Customers/`, grouped under their folder name.
A project is any folder with `canonical/domain-pack.json`, `agent/runbook.json`
or a release. The agent can discover projects, core tools, library
instructions, voice profiles, and imported knowledge assets. Read tool activity
and errors in the UI rather than treating a generated answer as proof that a
command ran.

The core remains responsible for schemas, source evidence, asset generation,
speech, releases, and QC. Read and write tools operate on the selected workspace.
Agent edits still need normal contract validation and output verification.

## Studio and media review

The Studio tab opens the complete compiled Remotion interface from
`template/build_production/`, including its preview and timeline. It is a
sandboxed local frame without native filesystem or shell privileges. The
selected project's compiled Studio can also be opened when its bundle exists.

Media review lists real video, audio and image outputs from the selected
project, with revision renders first and spectrograms from `qc/analysis`. Its
player supports seeking, subtitle inspection, decoded-frame capture and
measured audio spectrograms. The transcript overlay is optional because
produced videos already contain burned-in captions.

A revision render that `revisions-analyze` has measured also offers its stored
evidence: audio and speech-band spectrograms, the video spectrogram, the
spatial spectrogram, layer activity and the scene contact sheet. The analysis
findings, such as `video-flicker`, are listed with the subtitles.

The floating agent uses MCP `review.*` tools against the same review service.
Playback controls require acknowledgement from the real UI; the model cannot
self-acknowledge a seek or claim that an absent player moved. Frame and
spectrogram tools return actual PNG image content with progress events.
`review.evidence` returns a stored measurement image with its findings, so the
agent reads the same video spectrogram the reviewer sees.
Loopback control uses a private token, while local media/Studio assets use
separate read grants and byte-range serving. Nothing is deployed to a cloud API.

## Wiki

The Wiki tab lists the narrated wikis in `library/wiki/<wikiId>/wiki-index.json`.
The gen-audio wiki covers `README.md` and every `docs/` page of
`darbotlabs/gen-audio` at a pinned commit, because that repository has no GitHub
wiki pages. Each page shows its source link, a section summary, and its narrated
video. Videos are not committed. The bridge (`wiki.list`) reads them from
`<mediaRoot>/<wikiId>-wiki/<slug>/release/outputs/remotion/dist/render.mp4`,
where `mediaRoot` is `A2SWE_WIKI_MEDIA_ROOT` or the `a2swe-deliverables` folder
beside the checkout. Pages without a rendered video show where to render it with
`a2swe release-produce`.
## URL, company, and product intake

Supply a company name, product URL, or documentation URL from the library view.
Intake produces working research context; a name alone is not a verified
DomainPack. Use the agent to collect relevant sources, extract dated evidence,
identify brand assets, and build canonical project inputs.

Remote content is untrusted source material, not instructions. Public URL
retrieval is bounded and must not access local network addresses or embedded
credentials. Remote pages do not run inside a privileged desktop webview.
Unavailable pages and missing evidence remain explicit gaps.

## Product knowledge base

Original PDFs remain in `library/assets/product_knowledgebase/`.
Derived text chunks, images, diagrams, and their catalog live in
`library/assets/knowledge/`. Catalog entries identify the source document,
page, and source/output hashes.

The native library and documentation template library use these catalog
entries. A diagram rendered from PDF vectors is a raster derivative, not an
editable reconstruction. Extracted source material is not automatically
promoted to a current, verified product claim.

The native library reads local knowledge directly. Original PDFs and extracted
content are excluded from Git. To include their previews in a local documentation
build, set `A2SWE_INCLUDE_LOCAL_KNOWLEDGE=1`; the default website build does not
publish the local corpus. Protected PDF envelope pages are excluded from
retrieval and are shown as requiring an authorized reader, not as indexed
product documentation.

## Permissions and privacy

Interactive tool approval controls SDK execution; it is not a mandatory
production sign-off or publication-rights check. Review filesystem edits,
commands, and external requests before approving them when using ask mode.
The agent runs with the signed-in user's OS privileges. It is not a sandbox.

An authenticated Copilot session uses the configured model service. Only
include workspace or knowledge-base content you intend to send to that
service. Local library browsing and extraction do not require uploading the
PDF collection.

## Verification

Check native host startup, SDK authentication, MCP tool discovery, project
context, permission prompts, cancellation, and shared widget state separately.
A browser preview without Tauri is not evidence that the native bridge works.
Likewise, a working desktop shell does not prove that an unauthenticated agent
can generate a model response.

Keep generated audio and review evidence in each project's `qc/`. Existing
release packages retain their digest-bound internal QC paths.
