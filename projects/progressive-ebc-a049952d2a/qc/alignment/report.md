---
title: progressive-ebc-a049952d2a audience alignment
description: Semantic alignment ranking of claims, sections and video scenes for internal and external audiences.
---

Analyzed the release content on 2026-11-19 with sentence-transformers/all-MiniLM-L6-v2 at 1110a243, run locally.

* Declared distribution: external
* Derived from cited sources: external
* Evaluated as: **external**

| Audience | Ready | Readiness | Blockers | Warnings | Shareable evidence |
| --- | --- | --- | --- | --- | --- |
| Internal: account team and leadership | yes | 100% | 0 | 4 | 6 of 6 |
| External: customer and partner executives | yes | 100% | 0 | 4 | 6 of 6 |

## Sources

| Source | Host | Distribution | Basis |
| --- | --- | --- | --- |
| About Progressive | www.progressive.com | public | explicit |
| Microsoft Responsible AI: Principles and approach | www.microsoft.com | public | explicit |

## Internal: account team and leadership

### Section ranking

| Rank | Section | Score | Relevance | Best-matching priority | Grounding | Decision | Eligible claims | Leakage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Governance handoff | 0.70 | 0.35 | governance | 0.60 | 0.39 | 3 of 3 | 0 |
| 2 | Outcome scorecard | 0.62 | 0.25 | decision | 0.63 | 0.40 | 2 of 2 | 0 |
| 3 | The leader decision | 0.61 | 0.54 | decision | 0.24 | 0.42 | 1 of 1 | 0 |

### Claim ranking

| Rank | Claim | Score | Relevance | Priority | Evidence support | Eligible |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Microsoft documents memory in Microsoft 365 Copilot, which retains information about users across conversations, as a case reviewed for priv | 0.56 | 0.24 | customer-signals | 0.73 | yes |
| 2 | Microsoft says people should be accountable for AI systems. | 0.53 | 0.24 | decision | 0.85 | yes |
| 3 | Microsoft says AI systems should be secure and respect privacy. | 0.51 | 0.23 | governance | 0.86 | yes |
| 4 | Microsoft says AI systems should perform reliably and safely. | 0.46 | 0.17 | platform-strategy | 0.88 | yes |
| 5 | Progressive states that at its heart is a dedication to helping customers make progress. | 0.45 | 0.24 | account-risk | 0.91 | yes |
| 6 | Progressive has operated since its founding in 1937. | 0.41 | 0.22 | accountability | 0.57 | yes |

### Blockers

* None.

### Warnings

* leader: weakly grounded sentence (0.237): "One leader decision opens the pilot: name the accountable sponsor."
* handoff: weakly grounded sentence (0.119): "The sponsor hands governance to a named owner for each use case."
* scorecard: weakly grounded sentence (0.123): "The scorecard tracks three outcomes, each with an owner and a rule."
* Scene title: what is shown does not match what is said (0.207).

## External: customer and partner executives

### Section ranking

| Rank | Section | Score | Relevance | Best-matching priority | Grounding | Decision | Eligible claims | Leakage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Governance handoff | 0.64 | 0.28 | capabilities | 0.60 | 0.39 | 3 of 3 | 0 |
| 2 | Outcome scorecard | 0.63 | 0.26 | outcomes | 0.63 | 0.40 | 2 of 2 | 0 |
| 3 | The leader decision | 0.50 | 0.40 | joint-actions | 0.24 | 0.42 | 1 of 1 | 0 |

### Claim ranking

| Rank | Claim | Score | Relevance | Priority | Evidence support | Eligible |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Progressive states that at its heart is a dedication to helping customers make progress. | 0.70 | 0.49 | progress | 0.91 | yes |
| 2 | Microsoft says AI systems should be secure and respect privacy. | 0.51 | 0.23 | assurance | 0.86 | yes |
| 3 | Microsoft says people should be accountable for AI systems. | 0.49 | 0.20 | outcomes | 0.85 | yes |
| 4 | Microsoft documents memory in Microsoft 365 Copilot, which retains information about users across conversations, as a case reviewed for priv | 0.48 | 0.16 | architecture-choices | 0.73 | yes |
| 5 | Microsoft says AI systems should perform reliably and safely. | 0.47 | 0.18 | risk-mitigation | 0.88 | yes |
| 6 | Progressive has operated since its founding in 1937. | 0.40 | 0.21 | progress | 0.57 | yes |

### Blockers

* None.

### Warnings

* leader: weakly grounded sentence (0.237): "One leader decision opens the pilot: name the accountable sponsor."
* handoff: weakly grounded sentence (0.119): "The sponsor hands governance to a named owner for each use case."
* scorecard: weakly grounded sentence (0.123): "The scorecard tracks three outcomes, each with an owner and a rule."
* Scene title: what is shown does not match what is said (0.207).

## Video scenes: what is said versus what is shown

| Scene | Visual | Similarity | Status |
| --- | --- | --- | --- |
| title | cards | 0.21 | misaligned |
| leader | cards | 0.38 | weak |
| handoff | mermaid | 0.50 | aligned |
| scorecard | marp | 0.59 | aligned |

Scores are cosine similarities of local sentence embeddings, scaled to 0-1 for ranking. They measure semantic closeness, not truth; the ContentIR contract still binds every claim to verbatim evidence.

