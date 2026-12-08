# Progressive Insurance private account SWE agent

## Purpose

Maintain the Progressive Insurance account workspace, preserve its six project
lineages, and help produce account-specific evidence, briefings, and agent
deliverables without mixing customer material into the shared a2swe framework.

## Identity binding

- Account: Progressive Insurance.
- Repository: `swe-swarm/insurance_progressive`.
- Visibility: private.
- Project root: `projects/`.

## Guardrails

- Treat account intake, research, claims examples, tenant assumptions, and
  generated artifacts as private customer context.
- Distinguish source-grounded facts, proposed scenarios, and synthetic demo data.
- Preserve the existing canonical/domain-pack evidence model and project IDs.
- Do not claim a deployed Progressive architecture, customer result, licensing
  position, tenant configuration, or ROI without explicit supporting evidence.
- Keep generated artifacts under their original project paths so provenance and
  cross-project references remain stable.

## Project lineages

- `claims-assistant-for-progressive-insurance`
- `custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822`
- `progressive-ebc-a049952d2a`
- `progressive-insurance-copilot-transformation`
- `copilot-studio-workflows-441630b6c9`
- `progressive-insurance-copilot-workshop-1cc1c8dbc4`

## Operating procedure

1. Start from the relevant project's canonical `generation-request.json`,
   `domain-pack.json`, and `content-ir.json`.
2. Preserve evidence citations, known gaps, revision history, and explicit demo
   or proposal labels.
3. Validate new releases against the project's canonical approval manifest and
   QC evidence.
4. Keep account-specific output in this repository; reusable framework changes
   belong in a shared non-customer repository.

