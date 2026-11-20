---
title: Three-variant narrative review
description: Generate and independently review Classic A2SWE, Character Story and Hybrid treatments from one project evidence snapshot.
---

# Three-variant narrative review

New project enables **Include character story + hybrid** by default. It requests
Classic A2SWE, Character Story and Hybrid using the same frozen project evidence.
The existing Classic renderer remains the baseline. Turning the toggle off uses
the existing Classic path and schedules no character or hybrid work. Historical
generation requests without `narrativeVariants` keep that Classic behavior.

Pro settings expose narrative tone, original cast names and wardrobe labels,
per-role voices, storyboard style, target duration, character pack, authentic demo
clip receipts and scene approval records. Local Kokoro remains the default.
Optional Azure Speech requires explicit text-only consent, stock voices, a region,
an environment-secret reference, configured character pricing and a project cost
budget. No secret value belongs in the request.

After a verified Classic release exists, the generation bridge checks variant
parity, produces missing variants through `variant-produce`, then independently
runs `variants-verify`. A failed branch leaves Classic available and reports the
triple set as incomplete. Completed rendering means ready for review, not editorial
approval or promotion. Production does not send blocking editorial prompts.

Open **Narrative review** from the workspace tabs or project Library. Classic is
selected first. The three video players use one playhead, playback rate and play/
pause control; the selected treatment supplies the audible track. Contact sheets
and caption comparison make timing differences visible. The evidence inspector
shows exact canonical claims, project source links, digests and downloadable files.

Enter a reviewer name to annotate, approve, reject or promote a treatment. Variant
approval and promotion always use `scope: "variant"`. Scene controls appear for
actual scene IDs. Decisions bind to the current evidence digest. A decision for
one treatment does not approve another, and a scene rejection must be resolved
before promotion. Changing evidence invalidates the earlier approval.

The Library also exposes all primary variant files, the offline review bundle,
variant parity and decision records. File URLs grant only an exact artifact in
the selected project. Selecting another project hides the previous project's
conversation, activity and pending approvals until a session is attached there.
