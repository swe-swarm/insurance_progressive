# Claims Assistant for Progressive Insurance: one claim, seven stages

Audience: Progressive claims leaders, technical leaders and tenant owners, with a Microsoft presenter in an executive briefing and demonstration context. (ebc)

A fictional auto claim, DEMO-A17, follows seven stages with a human-owned decision at each step. Versioned approval, receipts and proposed pilot measures are shown; no savings, private-tenant or deployment claim is made.

## Source decision

Agree architectural fit and tenant readiness, name engineering and administration owners, and define a shared validation gate for a proposed pilot.

## Audience decision focus (interpretation)

Agree architectural fit and tenant readiness, name engineering and administration owners, and define a shared validation gate.

## Stage 1 — Report the claim

Meet DEMO-A17, a fictional auto claim. Maya reports it. Progressive documents that customers can file online, in the mobile app or by phone. Our demonstration starts there. The assistant opens a case record and a checklist, and it states one rule up front: it organizes evidence and work, while qualified people own decisions. This workspace is original, synthetic and not Progressive product UI.

### Canonical claims

- Progressive documents that a customer can file an auto claim online, in the mobile app or by phone; this is the first of its published claim steps. [ev-report]
- Progressive states a purpose of helping people move forward and live fully. [ev-purpose]

### Audience questions (to evaluate)

- Stage 1 — Report the claim: How do integration and security boundaries map to tenant permissions and policies?
- Stage 1 — Report the claim: Which engineering and tenant administration owners must validate prerequisites?
- Stage 1 — Report the claim: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Fictional claim. Published channels are sourced; the case record is demonstration content.

## Stage 2 — Assign an accountable representative

Next, the case needs a named owner. Jordan, a fictional claims representative, is assigned and accepts. The assistant can ask humans for missing information by pausing a flow. Microsoft documents a request-information action that collects input from designated reviewers before the flow continues. Here that is a proposed pattern, not a Progressive deployment.

### Canonical claims

- Microsoft documents a Copilot Studio request-information action that collects input from designated human reviewers before a flow proceeds; here it is a proposed pattern, not a Progressive deployment. [ev-rfi]

### Audience questions (to evaluate)

- Stage 2 — Assign an accountable representative: How do integration and security boundaries map to tenant permissions and policies?
- Stage 2 — Assign an accountable representative: Which engineering and tenant administration owners must validate prerequisites?
- Stage 2 — Assign an accountable representative: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Ownership is the control. The request-information action is a documented Microsoft capability used as a proposed pattern.

## Stage 3 — Gather evidence

Maya shares photos. Progressive describes Guided Photo as a quick way to upload photos and videos of damage to its app for the representative. The assistant lists what arrived and what is missing, then asks Maya for it. It does not judge damage. Progressive also publishes a video about next steps after an estimate; we reviewed only its public title, not its footage or speech.

### Canonical claims

- Progressive documents Guided Photo as a way to upload photos and videos of vehicle damage to the Progressive app to share with the representative. [ev-photo]
- Progressive publishes a Guided Photo video about next steps after a repair estimate; only its public title metadata was reviewed, not its footage or speech. [ev-yt]

### Audience questions (to evaluate)

- Stage 3 — Gather evidence: How do integration and security boundaries map to tenant permissions and policies?
- Stage 3 — Gather evidence: Which engineering and tenant administration owners must validate prerequisites?
- Stage 3 — Gather evidence: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

The video was not watched; metadata only. No actor, voice or footage is reused.

## Stage 4 — Inspect and discuss routes

Jordan inspects and talks through routes. Progressive documents that a representative asks whether the customer wants repairs completed or payment. Total loss is handled separately, generally when repair cost exceeds the vehicle value. Some states use a percentage threshold, so we apply none. Payment and total loss are alternative discussions. In this story, Maya follows the repair path.

### Canonical claims

- Progressive documents that a representative asks whether the customer wants repairs completed or payment, so repair and payment are distinct choices. [ev-route]
- Progressive documents total loss as a separate route, generally when the cost to return a vehicle to pre-loss condition exceeds its value. [ev-total]
- Progressive notes that some states may apply a percentage threshold for total loss, so this demonstration applies no universal percentage. [ev-pct]

### Audience questions (to evaluate)

- Stage 4 — Inspect and discuss routes: How do integration and security boundaries map to tenant permissions and policies?
- Stage 4 — Inspect and discuss routes: Which engineering and tenant administration owners must validate prerequisites?
- Stage 4 — Inspect and discuss routes: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Alternatives, not three outcomes of one case. No coverage, deductible, valuation or deadline is calculated.

## Stage 5 — Authorize a specific packet version

Jordan authorizes repair packet version one, a synthetic estimate of four thousand two hundred dollars. The approval names that version. A duplicate command returns the original receipt, and a denied permission or unavailable application changes nothing. Power Automate documents human approvals through a start-and-wait approval action, shown here as a proposed pattern. Progressive says its representative schedules the repairs.

### Canonical claims

- Microsoft documents Power Automate approvals added with a Start and wait for an approval action; here they are a proposed pattern, not a Progressive deployment. [ev-appr]
- Progressive documents that its representative schedules repairs through a network shop or another shop. [ev-schedule]

### Audience questions (to evaluate)

- Stage 5 — Authorize a specific packet version: How do integration and security boundaries map to tenant permissions and policies?
- Stage 5 — Authorize a specific packet version: Which engineering and tenant administration owners must validate prerequisites?
- Stage 5 — Authorize a specific packet version: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Approval is bound to version v1. Synthetic amounts only.

## Stage 6 — Pause and review the supplement

During repair, extra damage appears. Progressive says this is sometimes found and the estimate is updated. A nine hundred dollar supplement creates version two at fifty one hundred dollars. The version one approval does not carry over, so the work pauses. Microsoft documents multistage and AI approvals as a preview, so the important decision stays with Jordan.

### Canonical claims

- Progressive documents that additional damage is sometimes found during repairs, which is why an estimate can be updated; the demonstration uses this to explain versioned approval. [ev-supp]
- Microsoft documents multistage and AI approvals in agent flows as preview functionality combining human and AI review, so important decisions stay human-owned. [ev-multi]

### Audience questions (to evaluate)

- Stage 6 — Pause and review the supplement: How do integration and security boundaries map to tenant permissions and policies?
- Stage 6 — Pause and review the supplement: Which engineering and tenant administration owners must validate prerequisites?
- Stage 6 — Pause and review the supplement: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Preview status is explicit. v1 approval must not authorize v2.

## Stage 7 — Close with receipts and pilot measures

We close with receipts for every action. Proposed pilot measures are completed requests, missing-information rework, approval latency, exception recovery and full cost per completed case. Baselines and targets are still to be agreed, and there is no savings forecast. Style follows Progressive public brand guidance. Decision for owners: name engineering and administration owners and agree one validation gate.

### Canonical claims

- Progressive publishes brand guidance describing blue and white as its primary palette and a customer-commitment voice, used here for style only. [ev-color, ev-voice]

### Audience questions (to evaluate)

- Stage 7 — Close with receipts and pilot measures: How do integration and security boundaries map to tenant permissions and policies?
- Stage 7 — Close with receipts and pilot measures: Which engineering and tenant administration owners must validate prerequisites?
- Stage 7 — Close with receipts and pilot measures: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

No private tenant access, no savings claim. Owners and gate are decisions for the meeting.

## Evidence and sources

- ev-report: Auto Insurance Claims Process — https://www.progressive.com/claims/auto-process/ (retrieved 2026-11-20T03:15:52.855Z)

- ev-route: Auto Insurance Claims Process — https://www.progressive.com/claims/auto-process/ (retrieved 2026-11-20T03:15:52.855Z)

- ev-schedule: Auto Insurance Claims Process — https://www.progressive.com/claims/auto-process/ (retrieved 2026-11-20T03:15:52.855Z)

- ev-photo: Guided Photo — https://www.progressive.com/claims/faq/guided-photo/ (retrieved 2026-11-20T03:15:54.059Z)

- ev-supp: Car Repair Estimates FAQ — https://www.progressive.com/claims/faq/repair-estimates/ (retrieved 2026-11-20T03:15:55.427Z)

- ev-total: Total Loss Claims — https://www.progressive.com/claims/faq/total-loss/ (retrieved 2026-11-20T03:15:55.671Z)

- ev-pct: Total Loss Claims — https://www.progressive.com/claims/faq/total-loss/ (retrieved 2026-11-20T03:15:55.671Z)

- ev-yt: What to do after your Guided Photo car repair estimate (metadata only) — https://www.youtube.com/watch?v=7LjBSAD5gZE (retrieved 2026-11-20T03:15:55.755Z)

- ev-rfi: Request information from human review in agent flows — https://learn.microsoft.com/en-us/microsoft-copilot-studio/flows-request-for-information (retrieved 2026-11-20T03:16:06.161Z)

- ev-appr: Create and test an approval workflow with Power Automate — https://learn.microsoft.com/en-us/power-automate/modern-approvals (retrieved 2026-11-20T03:16:06.273Z)

- ev-multi: Multistage and AI approvals in agent flows (preview) — https://learn.microsoft.com/en-us/microsoft-copilot-studio/flows-advanced-approvals (retrieved 2026-11-20T03:16:06.393Z)

- ev-color: Brand.Progressive | Color — https://design.progressive.com/color (retrieved 2026-11-20T03:16:06.827Z)

- ev-voice: Brand.Progressive | Brand Voice — https://design.progressive.com/brand-voice (retrieved 2026-11-20T03:16:07.456Z)

- ev-purpose: Our Purpose — https://www.progressive.com/about/purpose/ (retrieved 2026-11-20T03:16:07.838Z)

Content digest: 7a55e6a67bb20eeafe23f34a0043ec8ccd505e478447766711c9e43fc707fc6b

Domain digest: 7e579784d754233c34d2d248341ecc54bdbe1ff5c36ee11e36dee33217022c66