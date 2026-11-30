# Copilot Studio workflows and extensibility context

Checked 2026-11-30 against the official sources below. This is a research and
authoring guide, not a workflow export, product schema, tenant configuration,
licensing commitment, or evidence of a successful deployment. It supersedes
August 2026 terminology in this skill's historical references.

## Evidence and source selection

Use only the sections relevant to the actual brief. Account identity, branding,
and an insurance profile do not make investor-relations material evidence for
Copilot Studio features. Prefer feature-specific official documentation over a
generic product overview. For a workflows brief, cover the modern overview,
designer, agent node, tool invocation, and governance before expanding into
plugins, runtime, or pricing. Do not silently replace modern workflows with
classic agent flows.

This guide is secondary context. Fetch the cited primary pages through the
existing source-intake pipeline before selecting literal quotes or authoring
canonical claims. Keep quote IDs, source IDs, captured content hashes, and
canonical digests bound to actual retrieved evidence. Do not make different
citations by repeating a single overview URL. A source collection is not proof
that every requested feature is covered.

Distinguish published date, documentation update date, and retrieval date.
An unknown publication date stays unknown; do not substitute today's date.
Treat examples, proposed designs, marketing claims, observed UI states, documented
capabilities, and successful runtime results as different evidence classes.
Never attribute another environment's screenshots or runs to the customer.

## Harness, host, and work shape

Current Studio harness labels are **Microsoft Copilot**, **Customer Conversation**,
and **standard**. Older references in this skill use GitHub Copilot and Copilot
chat labels. Do not assume a one-to-one migration or rename: recheck the current
harness documentation for behavior, channel, identity, and maturity constraints.

A harness controls agent reasoning and orchestration; a model performs inference;
a channel delivers the interaction. Copilot Managed Runtime is managed hosting
and execution for supported workloads, not a fourth Studio harness or a guarantee
that any arbitrary project is deployable. Copilot Code and Cowork are authoring
experiences, not interchangeable names for that host.

Choose agent, workflow, workflow with an agent node, or agent calling a workflow
explicitly. Modern workflows use the Microsoft Copilot harness. Standard-harness
agent flows and Power Automate cloud flows have separate contracts, lifecycle,
and metering. Explicit workflow branches do not make AI-generated output
deterministic. [Harnesses](https://learn.microsoft.com/en-us/microsoft-copilot-studio/harnesses-overview)
and [modern workflows](https://learn.microsoft.com/en-us/microsoft-copilot-studio/workflows-experience/flows-overview).

## Workflow structure and node inventory

Model a process using trigger, typed inputs, ordered actions, output bindings,
branches, identities, and failure paths. Triggers can be manual, scheduled,
event-driven, or agent-invoked where documented and available. Identify a
workflow by its environment, version, and flow type, not its display name alone.

The current reviewed designer exposes Agent, Classify, Extract, Copilot, Human
review, Connector, Function, Variable, If/Else, Loop, and Note in its Add palette.
Palette presence is evidence of discoverability, not a configured action or a
tested runtime. The earlier Coral node-enrichment documents are a hypothesis
backlog; do not promote their Switch, Scope, Parallel, Do until, End, or HTTP
examples into a current supported-schema inventory without new evidence.

- **Agent:** bounded reasoning, knowledge and tool use, with declared outputs.
- **Classify / Extract:** classification routing or extraction; verify actual
  categories, input binding, output shape, and unmatched/invalid-output handling.
- **Copilot:** distinguish this node from an Agent node and from the product
  name; inspect its own configuration rather than transferring another node's fields.
- **Human review:** verify approver identity, decision payload, timeout, rejection,
  and downstream branch behavior. A card on the canvas is not enforced approval.
- **Connector / Function:** inspect connector version, authenticated connection,
  selected operation, parameters, permissions, and write consequences.
- **Variable / If/Else / Loop:** verify types, expression scope, branch edges,
  collection binding, iteration behavior, and failure handling.
- **Note:** canvas documentation, not an executable fallback or connected action.

Treat UI labels and internal test IDs as version-sensitive selectors, not a public
serialization contract. A screenshot, DOM dump, or historical API map cannot be
imported as an executable workflow. [Designer](https://learn.microsoft.com/en-us/microsoft-copilot-studio/workflows-experience/flow-designer).

## Inline agents, existing agents, and evaluation

An Agent node can create an inline agent or invoke an existing published agent.
For inline agents, Instructions also provide the per-run prompt; an existing
agent uses a Message input. Do not conflate those fields. Capture tools,
MCP/connectors, knowledge, Work IQ configuration, human assistance, and text or
structured/custom outputs as separate configuration concerns.

The reviewed UI has Configure, Run node, and Evaluate tabs; documentation can
use Test terminology. Selecting a tab does not establish that a test ran.
Evaluation requires a successful test and configured graders/test methods, with
current inline-agent limitations. Agent success criteria are preview and separate
from runtime completion or human approval. Report Passed, Failed, and Not
measurable distinctly; absence of evaluated runs is not 0% measured quality.
AI-generated evaluation is not definitive correctness evidence.

[Agent node](https://learn.microsoft.com/en-us/microsoft-copilot-studio/workflows-experience/agent-node-workflow)
and [success criteria](https://learn.microsoft.com/en-us/microsoft-copilot-studio/workflows-experience/agent-success-criteria).

## Agent calling a workflow

This is the reverse of a workflow calling an Agent node. The documented agent-tool
path needs a published workflow, an agent-call trigger, and Respond to agent.
The synchronous action has a documented 100-second limit; check current limits
when designing long work. Add it through the agent's Tools > Add tool > Workflows
surface. Tool discovery does not prove attachment, permission, invocation,
response compatibility, or publication to an end-user channel.

[Workflow agent tool](https://learn.microsoft.com/en-us/microsoft-copilot-studio/workflows-experience/flow-agent).

## Safe review, execution, and monitoring

Node tests can call live connector APIs. Whole-workflow Test can save/publish,
establish connections, and execute real actions. Never run, publish, provision,
install, share, or mutate tenant resources merely to collect review evidence.
Obtain authorization and use an appropriate test environment for execution.

Published status can coexist with invalid draft configuration and disabled
Run/Publish controls. Activity with no runs proves no displayed run history, not
success. Monitoring is scoped by workflow, environment, and selected time range.
Zero runs and 0% displayed error rate are an empty dataset, not reliability
evidence. Missing credits or N/A is not zero cost.

Preserve raw screenshots, visible DOM text, source URL, capture timestamp, hashes,
and capture method. Keep unredacted identity/tenant details local and separate
from reusable public context. Yumlog image analysis without OCR has no text
recognition result; companion browser DOM text is a different evidence source.

## Plugins, skills, connectors, and manifest boundaries

A plugin packages capabilities; a skill is progressively loaded instructions and
companion files; an MCP server exposes tools; an agent has its own behavior and
runtime. One registry package does not guarantee every component works on every
surface. Publication, approval/assignment, installation, service sign-in, and
runtime authorization are separate steps.

The current Cowork package documentation describes:

| Artifact | Contract to inspect |
| --- | --- |
| Microsoft 365 `manifest.json` | `$schema`, `manifestVersion`, app `version`/`id`, developer URLs, names/descriptions, icons, `agentSkills`, `agentConnectors`; package files at ZIP root. |
| `agentSkills[]` | Folder references to skills; each `SKILL.md` needs `name` and `description`, with name matching its folder. |
| `agentConnectors[]` | Identity/description and `toolSource.remoteMcpServer`; URL, tool-description reference where required, and authorization reference. Never store credentials in a manifest. |
| Tool-description JSON | A package file referenced by `mcpToolDescription.file`; not a substitute for runtime MCP tool discovery and authorization. |
| Declarative-agent manifest | Separate versioned agent contract; app-manifest and declarative-agent schema versions are not interchangeable. |
| Agent Plugins 1.0 | Top-level `plugin.json` and `mcp.json`; some import tools instead expect dot-prefixed plugin directories and `.mcp.json`. Check converter/version compatibility. |
| Workflow definition | Needs verified trigger/action types, typed bindings, edges and failure semantics. The local Coral evidence schema is not this contract. |

The Cowork article's hand-authored examples use app manifest 1.28; current WIQD
scaffolding uses 1.29. The article flags a tool-description-file requirement at
1.28 and URL-only connector entries with optional description at 1.29. Validate
against the exact selected schema; do not silently mix their examples.

Schema-recognized authentication is not necessarily implemented by a host:
the current Cowork documentation says API-key authentication is not yet supported,
and its automatic Dynamic Client Registration path is not supported in Copilot
Chat. Never weaken a protected endpoint to anonymous access to bypass this.
Imported OAuth reference IDs need real registration, not placeholders.

`wiqd plugin validate` is offline validation of declarative-agent artifacts; a
skills-only plugin can pass with nothing checked. Deep validation examines the
built Microsoft 365 package. Neither proves tool correctness, runtime permission,
successful workflow execution, or approval to publish. Current documentation
also flags incomplete package/provision/share support for WIQD-imported projects.
Tooling and limits remain version-sensitive.

[Cowork plugin development](https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugin-development),
[WIQD announcement](https://devblogs.microsoft.com/microsoft365dev/bring-your-plugin-to-microsoft-copilot-with-wiqd/),
and [plugin registry](https://techcommunity.microsoft.com/blog/microsoft-copilot-blog/introducing-the-plugin-registry---one-place-to-discover-and-govern-plugins-for-m/4559682).

## Governance and economics

Check identity and effective service permissions, environment boundaries, DLP,
connector policy, channels, triggers, ALM, auditability, and Agent 365 controls.
Plugin approval and MCP-server governance are separate. Blocking a shared server
can affect multiple dependents, but a governed-path block does not shut down
the endpoint globally or revoke all underlying service credentials.

For the Microsoft Copilot harness, include authoring, preview, tests, evaluations,
and runtime in consumption planning. Tokens, tools, and harness work contribute;
run counts are not credit estimates. New runs, including tests, can be blocked
when credits are unavailable while existing runs finish. Do not transplant
classic agent-flow action rates or August planning ranges into modern-workflow
estimates without current evidence. Entitlement and tenant controls need checking.

[Governance](https://learn.microsoft.com/en-us/microsoft-copilot-studio/security-and-governance),
[plugin/MCP administration](https://learn.microsoft.com/en-us/microsoft-agent-365/admin/manage-plugins-skills-mcp-servers),
and [credits](https://learn.microsoft.com/en-us/microsoft-copilot-studio/agents-experience/billing-credit-overview).

## Ignite announcement ledger, not tenant rollout proof

The November 17, 2026 announcement says Home, Office in Copilot, and Copilot
Managed Runtime are generally available; Code is described as generally
available in the coming weeks; Autopilot is rolling out through Frontier;
Today is private preview; Workspaces is Frontier; and Agent 365 Business
Analytics is Frontier Public. Preserve those dated qualifications rather than
upgrading them because time has passed.

Work IQ, Auto routing, skills/plugins, business-system integration, Entra Agent ID,
containment, and FinOps are distinct architectural or governance topics, not
evidence that a particular tenant has enabled them. Attribute marketing metrics
and adoption claims to the announcement; do not reuse them as measured customer ROI.

[Ignite announcement](https://www.microsoft.com/en-us/copilot/blog/2026/11/17/copilot-at-microsoft-ignite-expanding-whats-possible-with-intelligence-built-for-work/)
and [Managed Runtime](https://www.microsoft.com/en-us/copilot/products/copilot-managed-runtime).

## Generation acceptance

Before authoring, name the flow type, audience, relevant architecture layers,
primary source coverage, availability date, and evidence gaps. Before release,
verify the existing canonical schemas, quote bindings, digest chain, runbook,
rendered outputs, and editorial approval. A valid schema does not prove factual
coverage; an old project's digest mismatch is not repaired by changing context.
Never overwrite existing canonical inputs to retrofit a source upgrade.
