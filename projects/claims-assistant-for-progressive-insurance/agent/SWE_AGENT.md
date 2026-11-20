# SWE agent runbook: Claims Assistant for Progressive Insurance

Project: `claims-assistant-for-progressive-insurance`. Audience: Progressive claims leaders, technical leaders and tenant owners (EBC, technical-operations overlay in `agent/audience-perspective.json`).

## Resume
1. `runbook-verify` and `release-verify` (root `projects/claims-assistant-for-progressive-insurance/release`) both pass at digest `71ce7673…`.
2. Canonical inputs (`canonical/domain-pack.json`, `content-ir.json`, `render-spec.json`, `approval-manifest.json`) are bound; edit them only from cited sources, then `canonical-bind`.
3. Baseline revision `claims-assistant-for-progressive-insurance-2026-01` (am_michael, speed 1) is archived under `renders/`.

## Open work
- Bakeoff challengers 2 and 3 (distinct transcript, perspective, pace, visuals) are not produced; do not fabricate `qc/bakeoff-treatments.json`.
- Author `narrative/authored-story.json`, then `variant-produce` and `variants-verify`.
- Surface the synthetic $4,200 / $900 / $5,100 versioned-approval example in narration; it is absent from release outputs.

## Rules
- Facts only from cited evidence; fictional DEMO-A17 data is labelled synthetic.
- Copilot Studio multistage/AI approvals are a published preview; Power Automate approvals and request-information are proposed patterns.
- No savings forecast, private-tenant claim, universal total-loss percentage or real coverage calculation.
- YouTube source is metadata-only; no footage, actor or voice reuse.
