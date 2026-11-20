# Progressive Insurance Private Account SWE Agent

Private SWE Swarm repository for Progressive Insurance account knowledge, agent
context, research, QC evidence, release artifacts, and production variants.

## Projects

- `projects/claims-assistant-for-progressive-insurance`
- `projects/custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822`
- `projects/progressive-ebc-a049952d2a`
- `projects/progressive-insurance-copilot-transformation`
- `projects/progressive-insurance-copilot-workshop-1cc1c8dbc4`

The project trees preserve their original paths from `DarbotLM/a2swe`.
Media files are stored with Git LFS.

## Run the a2swe desktop app

Open this private checkout in PowerShell 7. Sign in to GitHub Copilot with an
authorized account and use a Windows x64 development machine.

```powershell
git lfs pull
.\Flobot.ps1 -Step Setup
.\Flobot.ps1 -Step Build
.\Flobot.ps1 -Profile flobot-claims
```

The launcher opens a2swe with this checkout as its workspace. Use
`-Profile flobot-analyst`, `flobot-flashcard`, `flobot-swe`, or `flobot-claims`
to choose an agent. Analyst is the default. The selected role stays active for
that app process and applies to chat and project authoring. Each profile keeps
its own chat history. SDK clients can connect using the selected profile's
`.a2swe/protocol/<profile>.json` descriptor. Use the full setup
for Remotion and narrative variants. `-NativeOnly` selects the Rust and .NET
runtime for standard project production.

The claims profile includes [seven operating stages and their human checkpoints](agent/workflows/claims.md).
Use **Claims Assistant for Progressive Insurance** in the app to review the
existing synthetic case. The framework revision is recorded in [FRAMEWORK_UPSTREAM.json](FRAMEWORK_UPSTREAM.json).

## Agent

The account-level agent instructions are in `agent/SWE_AGENT.md`. The portable
metadata and complete migrated-file inventory are in `agent-card.json`.

Portfolio: https://github.com/swe-swarm/library

