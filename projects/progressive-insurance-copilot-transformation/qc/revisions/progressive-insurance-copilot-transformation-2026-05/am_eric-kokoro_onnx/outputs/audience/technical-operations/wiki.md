# Read the Receipt: A Guided Tenant Rehearsal

Audience: Technical leaders and tenant owners (ebc)

Read the receipt before you expand the agent. This guided, fictional Progressive rehearsal gives technical leaders and tenant owners one request to follow, one accountable owner and three outcomes to verify.

## Source decision

Approve a limited pilot only after an independent operator can read back the safe stop, specific approval and nonduplicating receipt.

## Audience decision focus (interpretation)

Agree architectural fit and tenant readiness, name engineering and administration owners, and define a shared validation gate.

## What does a safe stop look like?

Let's rehearse one fictional service request, S R seventeen. The agent is ready to update an approved application. We remove its write permission on purpose. The expected result is zero writes, with the request still available for review. Microsoft warns that event triggers use the maker's credentials and consume Copilot Credits. The tenant owner checks the actual connection identity. Before we move on, read the first receipt aloud: denied, zero writes, request preserved. This is a proposed test, not a result from Progressive's tenant.

### Canonical claims

- Microsoft warns that event triggers use the agent maker's credentials and that trigger activity consumes Copilot Credits. [ev-identity]

### Audience questions (to evaluate)

- What does a safe stop look like?: How do integration and security boundaries map to tenant permissions and policies?
- What does a safe stop look like?: Which engineering and tenant administration owners must validate prerequisites?
- What does a safe stop look like?: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Audience readback perspective. Concrete synthetic SR-17 receipts replace abstract packet labels and small sequence text. Public platform claims retain their evidence; all workflow outcomes are proposed test criteria.

## Who owns the exception?

Jordan is our fictional service owner for this rehearsal. The exception packet says: request S R seventeen, action update record, result permission denied, safe state unchanged. Jordan receives the packet with the next decision attached. Copilot Studio can deliver through Teams and other documented channels. We propose Teams for this exercise, but the channel alone does not assign accountability. Jordan must acknowledge ownership or pass it to the named backup. Pause here and ask the room who owns the work if Jordan is unavailable.

### Canonical claims

- Microsoft documents native Copilot Studio channels including Teams, Microsoft Copilot, SharePoint and Power Pages, and custom clients through Direct Line. [ev-channels]

### Audience questions (to evaluate)

- Who owns the exception?: How do integration and security boundaries map to tenant permissions and policies?
- Who owns the exception?: Which engineering and tenant administration owners must validate prerequisites?
- Who owns the exception?: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Audience readback perspective. Concrete synthetic SR-17 receipts replace abstract packet labels and small sequence text. Public platform claims retain their evidence; all workflow outcomes are proposed test criteria.

## Which action did the person approve?

Now separate two decisions. A service owner may approve a particular retry. A tenant administrator may restore an authorized connection. The agent does neither for itself. Microsoft's live-agent handoff guidance describes an engagement-hub integration that carries conversation context; it is not automatic permission repair. In our test, Jordan approves the unchanged request after the connection is restored. A changed payload returns for a new review. Read the approval back against the request identifier and version before allowing the action.

### Canonical claims

- Microsoft documents live-agent handoff through Dynamics 365 Omnichannel or another engagement hub, with conversation context relayed through the integration. [ev-handoff]

### Audience questions (to evaluate)

- Which action did the person approve?: How do integration and security boundaries map to tenant permissions and policies?
- Which action did the person approve?: Which engineering and tenant administration owners must validate prerequisites?
- Which action did the person approve?: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Audience readback perspective. Concrete synthetic SR-17 receipts replace abstract packet labels and small sequence text. Public platform claims retain their evidence; all workflow outcomes are proposed test criteria.

## What does the second click do?

The approved retry creates one application result and receipt A C K seventeen. Send the same request again. Our proposed contract returns that existing receipt and keeps the write count at one. Three large outcomes on the screen tell the story: denied means zero, approved means one, duplicate still means one. These are synthetic acceptance criteria, not a documented product guarantee. Test the application's behavior and the integration together. If the second click creates another record, stop the pilot and repair that boundary.

### Canonical claims

- Microsoft warns that event triggers use the agent maker's credentials and that trigger activity consumes Copilot Credits. [ev-identity]

### Audience questions (to evaluate)

- What does the second click do?: How do integration and security boundaries map to tenant permissions and policies?
- What does the second click do?: Which engineering and tenant administration owners must validate prerequisites?
- What does the second click do?: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Audience readback perspective. Concrete synthetic SR-17 receipts replace abstract packet labels and small sequence text. Public platform claims retain their evidence; all workflow outcomes are proposed test criteria.

## Can the next operator explain it?

Finish with a readback, not a confidence score. Ask another operator to trace the blocked attempt, Jordan's decision, the approved retry and the final receipt. Record recovery time and human effort as proposed pilot measures. Teams delivery, application actions and human handoff each need an explicit owner and a tested contract. A limited pilot is ready only when a new operator can explain the safe state and reproduce the recovery. If ownership, approval or duplicate handling is unclear, revise the workflow before expansion.

### Canonical claims

- Microsoft documents native Copilot Studio channels including Teams, Microsoft Copilot, SharePoint and Power Pages, and custom clients through Direct Line. [ev-channels]

### Audience questions (to evaluate)

- Can the next operator explain it?: How do integration and security boundaries map to tenant permissions and policies?
- Can the next operator explain it?: Which engineering and tenant administration owners must validate prerequisites?
- Can the next operator explain it?: What technical acceptance, monitoring and rollback criteria govern rollout?

### Implications to assess

- Evaluate architecture and tenant governance together using the cited facts.
- Resolve handoffs between technical leadership and tenant administration before expanding rollout.

### Speaker notes

Audience readback perspective. Concrete synthetic SR-17 receipts replace abstract packet labels and small sequence text. Public platform claims retain their evidence; all workflow outcomes are proposed test criteria.

## Evidence and sources

- ev-identity: Event trigger overview — https://learn.microsoft.com/en-us/microsoft-copilot-studio/authoring-triggers-about (retrieved 2026-11-19T22:43:24.914Z)

- ev-channels: Publish agents to channels and clients — https://learn.microsoft.com/en-us/microsoft-copilot-studio/guidance/channels (retrieved 2026-11-19T22:43:24.914Z)

- ev-handoff: Publish agents to channels and clients — https://learn.microsoft.com/en-us/microsoft-copilot-studio/guidance/channels (retrieved 2026-11-19T22:43:24.914Z)

Content digest: e7ad775574f7079b0d5f94d6fd0aa415d2e5cd062cce3549cf5f00150a5fc3cf

Domain digest: 92c7a9edbd26d6992472a10aa082f06b55ee12fa6460150dfd8480a5d88e9420