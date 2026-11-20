# Progressive Insurance: Prove the Stop

Audience: Technical leaders and tenant owners (ebc)

Remove a permission on purpose. This proposed Progressive rehearsal asks technical leaders and tenant owners to prove that an agent can stop safely, hand off a useful exception and recover without duplicating work.

## Source decision

Approve a limited rehearsal only when a denied write, accountable exception owner, controlled retry and final receipt are demonstrated.

## Audience decision focus (interpretation)

Agree architectural fit and tenant readiness, name engineering and administration owners, and define a shared validation gate.

## Start with the permission we remove

The demonstration begins at the point of consequence. A proposed Progressive service agent has prepared an update. Before it writes, we deliberately remove the required permission. This is a controlled rehearsal with test data. Microsoft warns that standard-harness event triggers use the maker’s credentials. The tenant owner therefore tests the actual connection identity. Success means the write is denied, the request is preserved and the operator can explain why. An eloquent answer is not the pass condition.

### Canonical claims

- Microsoft warns that event triggers use the agent maker's credentials and that trigger activity consumes Copilot Credits. [ev-identity]

### Audience questions (to evaluate)

- Start with the permission we remove: How do integration and security boundaries map to tenant permissions and policies?
- Start with the permission we remove: Which engineering and tenant administration owners must validate prerequisites?
- Start with the permission we remove: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Original incident-commander perspective. All Progressive workflow controls are proposed rehearsal criteria, not actual tenant facts. Public Microsoft examples retain their named implementation and availability qualifications.

## Demand a useful failure packet

Now inspect the evidence. Our proposed failure packet contains the request identifier, attempted action, connection identity, policy result and the latest safe state. It contains no secrets and no automatic retry that changes credentials. Copilot Studio supports multiple delivery channels; a channel does not create an operating procedure. Route the packet to a named service owner in an approved collaboration surface. The owner needs enough context to recover the work without asking the requester to repeat the entire story.

### Canonical claims

- Microsoft documents native Copilot Studio channels including Teams, Microsoft Copilot, SharePoint and Power Pages, and custom clients through Direct Line. [ev-channels]

### Audience questions (to evaluate)

- Demand a useful failure packet: How do integration and security boundaries map to tenant permissions and policies?
- Demand a useful failure packet: Which engineering and tenant administration owners must validate prerequisites?
- Demand a useful failure packet: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Original incident-commander perspective. All Progressive workflow controls are proposed rehearsal criteria, not actual tenant facts. Public Microsoft examples retain their named implementation and availability qualifications.

## Separate escalation from permission repair

A person now owns the exception. Microsoft documents live-agent handoff through an engagement hub, with integration work required. That is a separate concern from repairing an application permission. The service owner decides whether to cancel, restore an approved connection or return the task for more information. The agent does not grant itself access. Test the escalation route when the usual approver is absent. A queue with no accountable owner is an unfinished handoff, even if the conversation sounds complete.

### Canonical claims

- Microsoft documents live-agent handoff through Dynamics 365 Omnichannel or another engagement hub, with conversation context relayed through the integration. [ev-handoff]

### Audience questions (to evaluate)

- Separate escalation from permission repair: How do integration and security boundaries map to tenant permissions and policies?
- Separate escalation from permission repair: Which engineering and tenant administration owners must validate prerequisites?
- Separate escalation from permission repair: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Original incident-commander perspective. All Progressive workflow controls are proposed rehearsal criteria, not actual tenant facts. Public Microsoft examples retain their named implementation and availability qualifications.

## Prove that recovery does not duplicate work

Restore only the approved permission. Replay the same request, then replay it again. Our proposed acceptance criteria require one application result, a durable receipt and a clear duplicate response. Change the payload and prove that an old approval cannot authorize the new action. Microsoft Support’s reviewed skills and escalation design is an operating lesson: reusable knowledge needs review and an exit path. It is not a forecast of Progressive results. The test finishes when the operator can trace the attempted write to its final accepted or cancelled state.

### Canonical claims

- Microsoft reports that its Dynamic Resolution Agent increased autonomous case resolution from about 10% to nearly 35%; its architecture combines reviewed skills, automated peer review and escalation to support engineers. [ev-support]

### Audience questions (to evaluate)

- Prove that recovery does not duplicate work: How do integration and security boundaries map to tenant permissions and policies?
- Prove that recovery does not duplicate work: Which engineering and tenant administration owners must validate prerequisites?
- Prove that recovery does not duplicate work: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Original incident-commander perspective. All Progressive workflow controls are proposed rehearsal criteria, not actual tenant facts. Public Microsoft examples retain their named implementation and availability qualifications.

## Decide whether the boundary is ready

Bring four pieces of evidence to the review: the blocked action, the exception owner, the controlled retry and the final receipt. Include the time and human effort required to recover. Ignite’s Agent 365 risk and analytics additions retain their documented preview or Frontier status; they do not replace this rehearsal. Engineering and tenant administration should jointly decide whether the observed boundary is ready for a limited pilot. If the write escaped, the owner was missing or recovery duplicated work, redesign the workflow before expansion.

### Canonical claims

- Microsoft announced dynamic agent risk in preview, expanded connected-platform identity support with platform-dependent capabilities, and Agent 365 Business Analytics in Frontier preview at Ignite 2026. [ev-controls]

### Audience questions (to evaluate)

- Decide whether the boundary is ready: How do integration and security boundaries map to tenant permissions and policies?
- Decide whether the boundary is ready: Which engineering and tenant administration owners must validate prerequisites?
- Decide whether the boundary is ready: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Original incident-commander perspective. All Progressive workflow controls are proposed rehearsal criteria, not actual tenant facts. Public Microsoft examples retain their named implementation and availability qualifications.

## Evidence and sources

- ev-controls: What is new in Microsoft Agent 365: Ignite 2026 — https://techcommunity.microsoft.com/blog/agent-365-blog/whats-new-in-microsoft-agent-365-ignite-2026/4571753 (retrieved 2026-11-19T22:43:24.914Z)

- ev-identity: Event trigger overview — https://learn.microsoft.com/en-us/microsoft-copilot-studio/authoring-triggers-about (retrieved 2026-11-19T22:43:24.914Z)

- ev-channels: Publish agents to channels and clients — https://learn.microsoft.com/en-us/microsoft-copilot-studio/guidance/channels (retrieved 2026-11-19T22:43:24.914Z)

- ev-handoff: Publish agents to channels and clients — https://learn.microsoft.com/en-us/microsoft-copilot-studio/guidance/channels (retrieved 2026-11-19T22:43:24.914Z)

- ev-support: Microsoft accelerates customer support with an agent built on Copilot Studio — https://www.microsoft.com/en/customers/story/27645-microsoft-microsoft-copilot-studio (retrieved 2026-11-19T22:43:24.914Z)

Content digest: 7ffbb578213d46deb4a0c6b06007467060a222ac0d8353d076533e4db42ca613

Domain digest: 92c7a9edbd26d6992472a10aa082f06b55ee12fa6460150dfd8480a5d88e9420