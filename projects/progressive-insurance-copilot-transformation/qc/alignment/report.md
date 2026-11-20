---
title: progressive-insurance-copilot-transformation audience alignment
description: Semantic alignment ranking of claims, sections and video scenes for internal and external audiences.
---

Analyzed the canonical content on 2026-11-20 with sentence-transformers/all-MiniLM-L6-v2 at 1110a243, run locally.

* Declared distribution: external
* Derived from cited sources: external
* Evaluated as: **external**

| Audience | Ready | Readiness | Blockers | Warnings | Shareable evidence |
| --- | --- | --- | --- | --- | --- |
| Internal: account team and leadership | yes | 100% | 0 | 35 | 16 of 16 |
| External: customer and partner executives | yes | 100% | 0 | 35 | 16 of 16 |

## Sources

| Source | Host | Distribution | Basis |
| --- | --- | --- | --- |
| About Progressive | www.progressive.com | public | explicit |
| Microsoft Ignite 2026: Satya Nadella keynote transcript | news.microsoft.com | public | explicit |
| Microsoft Ignite 2026 Book of News | news.microsoft.com | public | explicit |
| Copilot at Microsoft Ignite: Expanding what is possible with intelligence built for work | www.microsoft.com | public | explicit |
| What is new in Microsoft Agent 365: Ignite 2026 | techcommunity.microsoft.com | public | explicit |
| Event trigger overview | learn.microsoft.com | public | explicit |
| Publish agents to channels and clients | learn.microsoft.com | public | explicit |
| ABN AMRO Bank enhances AI capabilities with Copilot Studio and Azure services | learn.microsoft.com | public | explicit |
| Microsoft uses Copilot Studio to reshape customer experience and drive higher engagement | www.microsoft.com | public | explicit |
| Microsoft accelerates customer support with an agent built on Copilot Studio | www.microsoft.com | public | explicit |
| The Microsoft Agent Factory, version 1.0 | cdn-dynmedia-1.microsoft.com | public | explicit |

## Internal: account team and leadership

### Section ranking

| Rank | Section | Score | Relevance | Best-matching priority | Grounding | Decision | Eligible claims | Leakage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 08:31 — show the identity | 0.54 | 0.42 | blockers | 0.29 | 0.40 | 1 of 1 | 0 |
| 2 | Before tomorrow — rehearse recovery | 0.48 | 0.41 | accountability | 0.20 | 0.44 | 2 of 2 | 0 |
| 3 | 08:35 — the exception matters | 0.47 | 0.32 | engagement-progress | 0.42 | 0.25 | 2 of 2 | 0 |
| 4 | 08:30 — the event arrives | 0.43 | 0.24 | accountability | 0.34 | 0.41 | 1 of 1 | 0 |
| 5 | 08:33 — hand off to a person | 0.41 | 0.33 | accountability | 0.19 | 0.43 | 1 of 1 | 0 |
| 6 | 09:00 — watch the estate | 0.34 | 0.28 | blockers | 0.25 | 0.27 | 1 of 1 | 0 |

### Claim ranking

| Rank | Claim | Score | Relevance | Priority | Evidence support | Eligible |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Microsoft documents live-agent handoff through Dynamics 365 Omnichannel or another engagement hub, with conversation context relayed through | 0.53 | 0.30 | engagement-progress | 0.71 | yes |
| 2 | Microsoft warns that event triggers use the agent maker's credentials and that trigger activity consumes Copilot Credits. | 0.51 | 0.27 | customer-signals | 0.70 | yes |
| 3 | In his November 17, 2026 Ignite keynote, Satya Nadella argued that authority over AI should be separated from the supply of intelligence. | 0.50 | 0.33 | decision | 0.55 | yes |
| 4 | Microsoft announced dynamic agent risk in preview, expanded connected-platform identity support with platform-dependent capabilities, and Ag | 0.49 | 0.29 | platform-strategy | 0.54 | yes |
| 5 | Microsoft reports that its Dynamic Resolution Agent increased autonomous case resolution from about 10% to nearly 35%; its architecture comb | 0.46 | 0.27 | engagement-progress | 0.59 | yes |
| 6 | Microsoft documents native Copilot Studio channels including Teams, Microsoft Copilot, SharePoint and Power Pages, and custom clients throug | 0.44 | 0.22 | platform-strategy | 0.68 | yes |
| 7 | Microsoft reports that ABN AMRO reduced operational and maintenance costs after migrating to Copilot Studio; its implementation uses Azure m | 0.35 | 0.24 | platform-strategy | 0.45 | yes |
| 8 | Microsoft documents event triggers for standard-harness agents with generative orchestration, including SharePoint item creation and schedul | 0.30 | 0.15 | accountability | 0.47 | yes |

### Blockers

* None.

### Warnings

* arrival: weakly grounded sentence (0.047): "Eight thirty."
* arrival: weakly grounded sentence (0.166): "A new employee-service request lands in an approved SharePoint list."
* arrival: weakly grounded sentence (0.259): "This is our proposed Progressive rehearsal, using test data."
* arrival: weakly grounded sentence (0.383): "The event can start work without a user message."
* arrival: weakly grounded sentence (0.266): "That changes the control problem."
* arrival: weakly grounded sentence (0.293): "Before processing anything, identify the request, validate required fields and define what happens when the same event arrives twice."
* identity-check: weakly grounded sentence (0.007): "Eight thirty-one."
* identity-check: weakly grounded sentence (0.231): "Stop at the credential boundary."
* identity-check: weakly grounded sentence (0.322): "Do not assume the employee's permissions follow a background run."
* identity-check: weakly grounded sentence (0.175): "Our proposed acceptance test uses a deliberately restricted connection and a denied-access case."
* identity-check: weakly grounded sentence (0.287): "The tenant owner checks the payload, connector policy and output destinations."
* identity-check: weakly grounded sentence (0.258): "The engineer proves that a permission failure stops the action and leaves an understandable receipt."
* review: weakly grounded sentence (-0.005): "Eight thirty-three."
* review: weakly grounded sentence (0.229): "The draft reaches the request owner in Teams."
* review: weakly grounded sentence (0.095): "The person sees the proposed change, its source and the record it would affect."
* review: weakly grounded sentence (0.051): "Approval is specific to that change."
* review: weakly grounded sentence (0.173): "Then a deterministic flow writes through a narrow application interface and returns a durable receipt."
* review: weakly grounded sentence (0.197): "This is the workflow we propose, not a statement about Progressive's systems."
* exception: weakly grounded sentence (0.077): "Eight thirty-five."
* exception: weakly grounded sentence (0.164): "The request is ambiguous."
* exception: weakly grounded sentence (0.268): "It is an integration, not a magic transfer button."
* exception: weakly grounded sentence (0.331): "That result belongs to Microsoft Support, not this proposed pilot."
* watch: weakly grounded sentence (-0.007): "Nine o'clock."
* watch: weakly grounded sentence (0.387): "Capabilities vary by platform."
* watch: weakly grounded sentence (0.201): "Our proposed runbook records the owner, tools, access and spending limit for every deployed workflow."
* watch: weakly grounded sentence (0.058): "Track completed requests and corrections beside credits consumed."
* watch: weakly grounded sentence (0.107): "A cheap failed run is still a failed run."
* watch: weakly grounded sentence (0.121): "Revoke or pause access when the boundary is crossed."
* rehearsal: weakly grounded sentence (0.09): "Before tomorrow, replay the shift."
* rehearsal: weakly grounded sentence (0.076): "Send a duplicate event."
* rehearsal: weakly grounded sentence (0.136): "Remove a permission."
* rehearsal: weakly grounded sentence (0.078): "Make the application unavailable."
* rehearsal: weakly grounded sentence (0.111): "Verify that the employee sees a clear status and the service owner gets a useful exception."
* rehearsal: weakly grounded sentence (0.29): "We ask for one bounded rehearsal, with engineering and tenant administration sharing the evidence."
* rehearsal: weakly grounded sentence (0.24): "No expansion until the team can show the completed work and the recovery path."

## External: customer and partner executives

### Section ranking

| Rank | Section | Score | Relevance | Best-matching priority | Grounding | Decision | Eligible claims | Leakage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 08:31 — show the identity | 0.48 | 0.34 | assurance | 0.29 | 0.40 | 1 of 1 | 0 |
| 2 | 08:35 — the exception matters | 0.48 | 0.32 | joint-actions | 0.42 | 0.25 | 2 of 2 | 0 |
| 3 | Before tomorrow — rehearse recovery | 0.44 | 0.35 | joint-actions | 0.20 | 0.44 | 2 of 2 | 0 |
| 4 | 08:30 — the event arrives | 0.43 | 0.24 | joint-actions | 0.34 | 0.41 | 1 of 1 | 0 |
| 5 | 08:33 — hand off to a person | 0.41 | 0.32 | architecture-choices | 0.19 | 0.43 | 1 of 1 | 0 |
| 6 | 09:00 — watch the estate | 0.31 | 0.25 | joint-actions | 0.25 | 0.27 | 1 of 1 | 0 |

### Claim ranking

| Rank | Claim | Score | Relevance | Priority | Evidence support | Eligible |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Microsoft documents native Copilot Studio channels including Teams, Microsoft Copilot, SharePoint and Power Pages, and custom clients throug | 0.55 | 0.33 | architecture-choices | 0.68 | yes |
| 2 | Microsoft documents live-agent handoff through Dynamics 365 Omnichannel or another engagement hub, with conversation context relayed through | 0.52 | 0.29 | architecture-choices | 0.71 | yes |
| 3 | Microsoft warns that event triggers use the agent maker's credentials and that trigger activity consumes Copilot Credits. | 0.45 | 0.21 | risk-mitigation | 0.70 | yes |
| 4 | Microsoft announced dynamic agent risk in preview, expanded connected-platform identity support with platform-dependent capabilities, and Ag | 0.45 | 0.25 | risk-mitigation | 0.54 | yes |
| 5 | Microsoft reports that its Dynamic Resolution Agent increased autonomous case resolution from about 10% to nearly 35%; its architecture comb | 0.42 | 0.23 | architecture-choices | 0.59 | yes |
| 6 | In his November 17, 2026 Ignite keynote, Satya Nadella argued that authority over AI should be separated from the supply of intelligence. | 0.38 | 0.21 | joint-actions | 0.55 | yes |
| 7 | Microsoft reports that ABN AMRO reduced operational and maintenance costs after migrating to Copilot Studio; its implementation uses Azure m | 0.36 | 0.25 | architecture-choices | 0.45 | yes |
| 8 | Microsoft documents event triggers for standard-harness agents with generative orchestration, including SharePoint item creation and schedul | 0.32 | 0.17 | joint-actions | 0.47 | yes |

### Blockers

* None.

### Warnings

* arrival: weakly grounded sentence (0.047): "Eight thirty."
* arrival: weakly grounded sentence (0.166): "A new employee-service request lands in an approved SharePoint list."
* arrival: weakly grounded sentence (0.259): "This is our proposed Progressive rehearsal, using test data."
* arrival: weakly grounded sentence (0.383): "The event can start work without a user message."
* arrival: weakly grounded sentence (0.266): "That changes the control problem."
* arrival: weakly grounded sentence (0.293): "Before processing anything, identify the request, validate required fields and define what happens when the same event arrives twice."
* identity-check: weakly grounded sentence (0.007): "Eight thirty-one."
* identity-check: weakly grounded sentence (0.231): "Stop at the credential boundary."
* identity-check: weakly grounded sentence (0.322): "Do not assume the employee's permissions follow a background run."
* identity-check: weakly grounded sentence (0.175): "Our proposed acceptance test uses a deliberately restricted connection and a denied-access case."
* identity-check: weakly grounded sentence (0.287): "The tenant owner checks the payload, connector policy and output destinations."
* identity-check: weakly grounded sentence (0.258): "The engineer proves that a permission failure stops the action and leaves an understandable receipt."
* review: weakly grounded sentence (-0.005): "Eight thirty-three."
* review: weakly grounded sentence (0.229): "The draft reaches the request owner in Teams."
* review: weakly grounded sentence (0.095): "The person sees the proposed change, its source and the record it would affect."
* review: weakly grounded sentence (0.051): "Approval is specific to that change."
* review: weakly grounded sentence (0.173): "Then a deterministic flow writes through a narrow application interface and returns a durable receipt."
* review: weakly grounded sentence (0.197): "This is the workflow we propose, not a statement about Progressive's systems."
* exception: weakly grounded sentence (0.077): "Eight thirty-five."
* exception: weakly grounded sentence (0.164): "The request is ambiguous."
* exception: weakly grounded sentence (0.268): "It is an integration, not a magic transfer button."
* exception: weakly grounded sentence (0.331): "That result belongs to Microsoft Support, not this proposed pilot."
* watch: weakly grounded sentence (-0.007): "Nine o'clock."
* watch: weakly grounded sentence (0.387): "Capabilities vary by platform."
* watch: weakly grounded sentence (0.201): "Our proposed runbook records the owner, tools, access and spending limit for every deployed workflow."
* watch: weakly grounded sentence (0.058): "Track completed requests and corrections beside credits consumed."
* watch: weakly grounded sentence (0.107): "A cheap failed run is still a failed run."
* watch: weakly grounded sentence (0.121): "Revoke or pause access when the boundary is crossed."
* rehearsal: weakly grounded sentence (0.09): "Before tomorrow, replay the shift."
* rehearsal: weakly grounded sentence (0.076): "Send a duplicate event."
* rehearsal: weakly grounded sentence (0.136): "Remove a permission."
* rehearsal: weakly grounded sentence (0.078): "Make the application unavailable."
* rehearsal: weakly grounded sentence (0.111): "Verify that the employee sees a clear status and the service owner gets a useful exception."
* rehearsal: weakly grounded sentence (0.29): "We ask for one bounded rehearsal, with engineering and tenant administration sharing the evidence."
* rehearsal: weakly grounded sentence (0.24): "No expansion until the team can show the completed work and the recovery path."

## Video scenes: what is said versus what is shown

The release has not been rendered, so scenes were not measured.

Scores are cosine similarities of local sentence embeddings, scaled to 0-1 for ranking. They measure semantic closeness, not truth; the ContentIR contract still binds every claim to verbatim evidence.

