# Domain bakeoff

Decision: **eligible_candidates_available**. Recommended revision: **progressive-insurance-copilot-transformation-2026-02**.

The first original by archived revision sequence is always rejected and retained. Every selected pair, including the original, must differ in all four dimensions. Intent labels do not substitute for measured differences. Missing evidence fails closed. Scores are evidence checks, not human editorial approval.

Evidence digest: `db361099d67ed1daf42ca4460731d8a046fbfa530c5698b50f6777a16bcaecfd`. Rubric: `a2swe-domain-bakeoff-1`.

## Rubric

Each of context, story, agent receipts, output integrity and media quality carries 20 points. Every evidence check and all four pairwise diversity dimensions must pass; score cannot override a gate.

Transcript: >=60 words, >=24 unique words, pairwise trigram Jaccard <=0.65. Perspective: substantive declared lens plus a different actual story. Energy: >=8% words-per-minute change plus >=0.75 dB speech RMS, 0.5 LU dynamics, 0.04 activity, or 120 Hz centroid change. Visuals: nonempty disjoint source and rendered authored-asset hashes; shared logos do not count.

| Revision | Eligible | Context | Story | Agent | Output | Media | Total | WPM | Speech WPM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| progressive-insurance-copilot-transformation-2026-01 | false | 20 | 20 | 20 | 20 | 20 | 100 | 121.2 | 151.2 |
| progressive-insurance-copilot-transformation-2026-02 | true | 20 | 20 | 20 | 20 | 20 | 100 | 143.3 | 178.3 |
| progressive-insurance-copilot-transformation-2026-03 | true | 20 | 20 | 20 | 20 | 20 | 100 | 102.7 | 130.2 |
| progressive-insurance-copilot-transformation-2026-04 | false | 20 | 20 | 20 | 20 | 20 | 100 | 211.8 | 252.5 |
| progressive-insurance-copilot-transformation-2026-05 | false | 20 | 20 | 20 | 20 | 20 | 100 | 161.2 | 191.1 |

## Pairwise adversarial checks

| Pair | Transcript | Perspective | Energy | Authored visuals |
| --- | --- | --- | --- | --- |
| progressive-insurance-copilot-transformation-2026-01 / progressive-insurance-copilot-transformation-2026-02 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-01 / progressive-insurance-copilot-transformation-2026-03 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-01 / progressive-insurance-copilot-transformation-2026-04 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-01 / progressive-insurance-copilot-transformation-2026-05 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-02 / progressive-insurance-copilot-transformation-2026-03 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-02 / progressive-insurance-copilot-transformation-2026-04 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-02 / progressive-insurance-copilot-transformation-2026-05 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-03 / progressive-insurance-copilot-transformation-2026-04 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-03 / progressive-insurance-copilot-transformation-2026-05 | true | true | true | true |
| progressive-insurance-copilot-transformation-2026-04 / progressive-insurance-copilot-transformation-2026-05 | true | true | false | true |

## progressive-insurance-copilot-transformation-2026-01

Perspective: Microsoft solution architect overview: a feature-to-validation journey for shared engineering and tenant readiness.. Pace intent: Calm measured Microsoft presenter, Michael at speed1.0; native original reference. (annotation only).

Context notes: Genuine app-generated original retained unchanged as first archived original by revision sequence; baseline is automatically rejected under bakeoff policy.. Agent notes: Eight-section architect overview; actual baseline narration381words over189.12seconds. (annotations only).

- Rejected: original_rejected: first original retained for comparison; never eligible
- PASS story/treatment_declared: A substantive perspective annotation is required; labels alone cannot establish story differences.
- PASS output/archived_video_digest: Archived original MP4 bytes must match revision digest and byte size.
- PASS context/domain_grounding: Packaged ready domain, actual evidence IDs and source receipts must bind to this content.
- PASS context/source_dates_and_citations: Source retrievals cannot postdate domain as-of; citations must identify packaged evidence. Undated pages remain explicitly undated.
- PASS context/source_receipt_integrity: No separate source capture files supplied; packaged DomainPack evidence/quotes and source content hashes are retained. Live URL truth is not independently re-fetched.
- PASS story/substantive_transcript: 382 words; 212 unique words. Minimum 60/24.
- PASS story/decision_and_structure: Require a specific decision and at least three supported sections with narration notes.
- PASS agent/digest_chain: Archived content/domain/render/approval/inventory/plan/parity and selected video release receipts must agree.
- PASS output/package_output_receipts: Every archived output is hashed against parity; packaged and archived MP4 must be identical.
- PASS output/requested_formats: Requested formats html, adaptiveDeck, pptx, docx, pdf, png, jpeg, remotion must exist in the archived parity receipts.
- PASS agent/authored_visual_receipts: Non-logo authored visual source bytes and actual rendered assets must exist and bind to the packaged story; IDs are ignored for diversity.
- PASS agent/speech_receipts: Actual narration WAV, transcript/profile and local model/fork provenance must bind to this treatment.
- PASS media/media_streams: Decoded media must contain 1080p video and 48kHz stereo audio.
- PASS media/media_quality: No media error findings or clipping; true peak <= -1 dBTP and loudness -16 +/-4 LUFS. Warnings retained for review.
- PASS media/measured_energy_and_pace: Pace is words per decoded minute; speech pace/dynamics/activity/spectrum are measured, not inferred from voice IDs or intent labels.

Actual visual source hashes: 3b8bcb5cdb84ad0fe146894724a8d12eaefd73f1c9dd13c4e6e2f3580573c43c, 3f14b5695e5d32e59e5e1cf13dad3f1830aa13abc9146d6eb927989065071b5a, 8717ff5dab6d2bcc4279e5f341b3d9bc37da84513d9067a422712c0b3d12f464, cc3337ea552cde30a4508c4f5a21031e765e8ed3632677610513e55eac649914, d6948af7a20069c3b86252263375398fe2d56f841512907d11aa8736af1a9276, dc260dad74b1c2a817318a45f0fc7d09adc005068449f1dba5d8af1848ebd02d, ea20cda4e764ec3fa3562e64276424dadc3fc87a16d6d55d62b01eb7fbcb7bf7, f8d70f4b5881e44bea51a7d4ccff3dcf5129289d0ab49136c4bd29fcd10870e4.
Actual rendered visual hashes: 0585e4c68ce7daa8b1ff4ee63f748cc61c5ce0252f8bd240ef0dfdb5ca459eda, 0ffead6e051b5b50e7dff8e64e6351f397da95cf8313611c9b0251e6e69d41d4, 4c1b523cddc6ea5c9e7a03abb0374fe5add9df1fcb570311e9249051a992ba8d, 4f5ed7decf71c8c5efa21e156bf7447f49ab76251fe8da6cce49e9c88ddc499c, 618acea0a729bef0c9d4342e28a59a2292582bcae00cb3b456a8e103dba98a2d, 808ee6ef5cbd1a1331dd8c07e8d6245b426947ed389ab2fc0f2bf9d421f4fd9e, ae482ec1fe29e54d6e36ef4251aa966cbfe314351f1780fdf5ab55ee77e19bdf, b4b2e3a78f64d53812caac37129342cb85e5d4ff569ba231f83366c3fba143b0.

## progressive-insurance-copilot-transformation-2026-02

Perspective: Tenant owner and incident commander: event-to-action operating shift. Pace intent: Brisk narration at 1.08 with hard scene turns (annotation only).

Context notes: A Tenant Owner’s Production Shift: Microsoft presenter to Progressive technical leaders and tenant owners in an executive briefing. Proposed workflows labelled; reported customer outcomes scoped.. Agent notes: Crisp, urgent, concrete and reassuring; short sentences and decisive beats (annotations only).

- PASS story/treatment_declared: A substantive perspective annotation is required; labels alone cannot establish story differences.
- PASS output/archived_video_digest: Archived original MP4 bytes must match revision digest and byte size.
- PASS context/domain_grounding: Packaged ready domain, actual evidence IDs and source receipts must bind to this content.
- PASS context/source_dates_and_citations: Source retrievals cannot postdate domain as-of; citations must identify packaged evidence. Undated pages remain explicitly undated.
- PASS context/source_receipt_integrity: 6 local source captures hashed against DomainPack contentHash.
- PASS story/substantive_transcript: 472 words; 290 unique words. Minimum 60/24.
- PASS story/decision_and_structure: Require a specific decision and at least three supported sections with narration notes.
- PASS agent/digest_chain: Archived content/domain/render/approval/inventory/plan/parity and selected video release receipts must agree.
- PASS output/package_output_receipts: Every archived output is hashed against parity; packaged and archived MP4 must be identical.
- PASS output/requested_formats: Requested formats html, adaptiveDeck, pptx, docx, pdf, png, jpeg, remotion must exist in the archived parity receipts.
- PASS agent/authored_visual_receipts: Non-logo authored visual source bytes and actual rendered assets must exist and bind to the packaged story; IDs are ignored for diversity.
- PASS agent/speech_receipts: Actual narration WAV, transcript/profile and local model/fork provenance must bind to this treatment.
- PASS media/media_streams: Decoded media must contain 1080p video and 48kHz stereo audio.
- PASS media/media_quality: No media error findings or clipping; true peak <= -1 dBTP and loudness -16 +/-4 LUFS. Warnings retained for review.
- PASS media/measured_energy_and_pace: Pace is words per decoded minute; speech pace/dynamics/activity/spectrum are measured, not inferred from voice IDs or intent labels.

Actual visual source hashes: 052e295588fe309b0772f33c299c3153992ff0a98836cb18f58488515178cb86, affdd9f9aaf1f7037c771bb6d8c51654012d15e89485041484293c6c0e33b34b, bed73cf5b3d3255ea3ac5f3c5524bad53d73061f78f691e7fc289ff8e4307e21, c4a9845d5c605f3ded40768607788742047ce628efbbddb48fc80ac5393ea601, f1bf7a269b591d525d2372c3a8cd9e5a4381d285e7818f3ea810923441351da2, fb5092f5d0f25a452a9627042a9d867415788201d0cdaf6f1c73ace7e7aa7505.
Actual rendered visual hashes: 0c59ec6acfeeafa09e3520510c5ab78c4616b67772f49d1f51142f9daf0cff70, 2cc7321d86c9e4cd69c5b925914504bcd49278065865e33ba7f0daf63163fa79, 56479630bfb967009c141b6ca3c33e9d133c198216ae124c0a74b896ff520c25, 589fd8cb04ccb8564055cc5e86084581311a704a6932402bef53fe7cb3991b76, 9c536228152b84f733df63dee207969efef587f2315c6f64d71c61336f8b1ebf, eddd3e99c384cb3e1694bea66fe7b1bf2d1821de8519e699aaf33b177b9a3d4b.

## progressive-insurance-copilot-transformation-2026-03

Perspective: Business and platform investment committee: reusable capabilities and economic accountability. Pace intent: Deliberate, reflective investment-chair delivery at 0.80; longer connected arguments (annotation only).

Context notes: The Agent Factory Investment Committee: Microsoft presenter to Progressive technical leaders and tenant owners in an executive briefing. Proposed workflows labelled; reported customer outcomes scoped.. Agent notes: Confident and consultative; questions followed by reasoned answers (annotations only).

- PASS story/treatment_declared: A substantive perspective annotation is required; labels alone cannot establish story differences.
- PASS output/archived_video_digest: Archived original MP4 bytes must match revision digest and byte size.
- PASS context/domain_grounding: Packaged ready domain, actual evidence IDs and source receipts must bind to this content.
- PASS context/source_dates_and_citations: Source retrievals cannot postdate domain as-of; citations must identify packaged evidence. Undated pages remain explicitly undated.
- PASS context/source_receipt_integrity: 10 local source captures hashed against DomainPack contentHash.
- PASS story/substantive_transcript: 490 words; 297 unique words. Minimum 60/24.
- PASS story/decision_and_structure: Require a specific decision and at least three supported sections with narration notes.
- PASS agent/digest_chain: Archived content/domain/render/approval/inventory/plan/parity and selected video release receipts must agree.
- PASS output/package_output_receipts: Every archived output is hashed against parity; packaged and archived MP4 must be identical.
- PASS output/requested_formats: Requested formats html, adaptiveDeck, pptx, docx, pdf, png, jpeg, remotion must exist in the archived parity receipts.
- PASS agent/authored_visual_receipts: Non-logo authored visual source bytes and actual rendered assets must exist and bind to the packaged story; IDs are ignored for diversity.
- PASS agent/speech_receipts: Actual narration WAV, transcript/profile and local model/fork provenance must bind to this treatment.
- PASS media/media_streams: Decoded media must contain 1080p video and 48kHz stereo audio.
- PASS media/media_quality: No media error findings or clipping; true peak <= -1 dBTP and loudness -16 +/-4 LUFS. Warnings retained for review.
- PASS media/measured_energy_and_pace: Pace is words per decoded minute; speech pace/dynamics/activity/spectrum are measured, not inferred from voice IDs or intent labels.

Actual visual source hashes: 3fe13514213823955c1bfe5358c54d881b1a9036f11b4fcf0ee98fd4683ddadb, 80380b1600ad557469da193cfca9c5d51ab02178ef76b51738ed82e7b083c5f2, ceb85a429013ec8cddc28b4a87b9af06e62ba40b13bc6c61fa6062d974219d88, d10bcf661522c8310e83ced54dc5a836229428b92ed8c5fea98a488ae75fa3c2, d24c6bc68be33ba058fadb86f712cd4cef383f74e6437ec348f7965d45d8c781, d27f35e1d0af5688d185f41ed7cc69807ff25587ba375590a7e1014c30fd7012.
Actual rendered visual hashes: 296e3b4c3faae4842afe259931a0459e5313cf9ab172ab8d838f93546a20ad06, 32e0a540f565d8253880fa8aad570fedd31ff32838952c94214b4627826b5f1c, 4225a9a675d289c8cb35f9e9f83baa5d5d5f690c7fd1bc2553e6c5ec82195d0f, 8dc1dc6d33cf007ef50937dd0114ffbf754ddfe8be4738d46bc4fff204d59e95, 9125910995934aa41fb0b34339bbe113e1dac2f709c01ee76764fadb31a7d546, f5acade9ecd460430be289c0d8cad69eba9374bc990d22809efa0c8be4c8da51.

## progressive-insurance-copilot-transformation-2026-04

Perspective: Incident commander and assurance reviewer: prove safe refusal, accountable exception ownership and nonduplicating recovery before a pilot.. Pace intent: Deliberately brisk tactical Eric delivery at1.32, compared through decoded media rather than inferred from the profile. (annotation only).

Context notes: Permission-failure rehearsal proposed for Progressive technical leaders and tenant owners. Source cutoff2026-11-19; no new private-tenant or production-result assertions.. Agent notes: Brisk, precise incident briefing. Short decisions and clear pauses; calm authority. (annotations only).

- Rejected: progressive-insurance-copilot-transformation-2026-04 vs progressive-insurance-copilot-transformation-2026-05: energy: requires >=8% measured pace change plus a measured dynamics/activity/spectral difference; pace=0.239
- PASS story/treatment_declared: A substantive perspective annotation is required; labels alone cannot establish story differences.
- PASS output/archived_video_digest: Archived original MP4 bytes must match revision digest and byte size.
- PASS context/domain_grounding: Packaged ready domain, actual evidence IDs and source receipts must bind to this content.
- PASS context/source_dates_and_citations: Source retrievals cannot postdate domain as-of; citations must identify packaged evidence. Undated pages remain explicitly undated.
- PASS context/source_receipt_integrity: 4 local source captures hashed against DomainPack contentHash.
- PASS story/substantive_transcript: 440 words; 245 unique words. Minimum 60/24.
- PASS story/decision_and_structure: Require a specific decision and at least three supported sections with narration notes.
- PASS agent/digest_chain: Archived content/domain/render/approval/inventory/plan/parity and selected video release receipts must agree.
- PASS output/package_output_receipts: Every archived output is hashed against parity; packaged and archived MP4 must be identical.
- PASS output/requested_formats: Requested formats html, adaptiveDeck, pptx, docx, pdf, png, jpeg, remotion must exist in the archived parity receipts.
- PASS agent/authored_visual_receipts: Non-logo authored visual source bytes and actual rendered assets must exist and bind to the packaged story; IDs are ignored for diversity.
- PASS agent/speech_receipts: Actual narration WAV, transcript/profile and local model/fork provenance must bind to this treatment.
- PASS media/media_streams: Decoded media must contain 1080p video and 48kHz stereo audio.
- PASS media/media_quality: No media error findings or clipping; true peak <= -1 dBTP and loudness -16 +/-4 LUFS. Warnings retained for review.
- PASS media/measured_energy_and_pace: Pace is words per decoded minute; speech pace/dynamics/activity/spectrum are measured, not inferred from voice IDs or intent labels.

Actual visual source hashes: 1617d507a770a5f0f4b5c3fba9be9377933bdb3035a3b13fadcf05a1bd2587a0, 2a737fc193d66118a2cea007a735bd1ebf61a9a2e395818226dfdbac5aafe6f2, 627a569eb9abc85b7180712169f7fd138ef445443f4665738d588a682a975718, 6986a33bf92760c38016fb2a343024aa7dfb547cd9ba61ce9408c9643b9a43b4, b343733d61ddcb8b5cb0979b8a90fd9a840dd469344f82d669fd3a3f881c9263.
Actual rendered visual hashes: 19eaeb4bec01c4a3d76e8bb32bf24af505d5267654a923a6d9a177d53e05a0e9, 3025a085a5ecacda947e78fe62615d86af091e5e804d68a56c8fb64b2477f19f, 461eb5e3643a3cdc42f6cb0bce2a83c3f766ada2ac179ce5b10c449f0f5257ac, 8bf5ca880c66b026114729e3170229d3d297f8944f06bc2b7da247ac5e972973, 9ae7f6b3557f3a2122fa70fcfb396ec5c0b045eed232e8f69c86f90aa6cc8bcc.

## progressive-insurance-copilot-transformation-2026-05

Perspective: Workshop facilitator and independent operator readback: follow fictional SR-17 and explain the safe state, accountable owner, versioned approval and zero/one/one receipt outcomes.. Pace intent: Measured target150–165 words per minute after full narration preflight; actual decoded media governs acceptance. (annotation only).

Context notes: Facilitator-led receipt readback proposed for Progressive technical leaders and tenant owners. Source cutoff2026-11-19; no new private-tenant or production-result assertions.. Agent notes: Patient workshop facilitator. Natural connected phrasing with space to inspect each receipt; clear questions and calm readbacks. (annotations only).

- Rejected: progressive-insurance-copilot-transformation-2026-04 vs progressive-insurance-copilot-transformation-2026-05: energy: requires >=8% measured pace change plus a measured dynamics/activity/spectral difference; pace=0.239
- PASS story/treatment_declared: A substantive perspective annotation is required; labels alone cannot establish story differences.
- PASS output/archived_video_digest: Archived original MP4 bytes must match revision digest and byte size.
- PASS context/domain_grounding: Packaged ready domain, actual evidence IDs and source receipts must bind to this content.
- PASS context/source_dates_and_citations: Source retrievals cannot postdate domain as-of; citations must identify packaged evidence. Undated pages remain explicitly undated.
- PASS context/source_receipt_integrity: 2 local source captures hashed against DomainPack contentHash.
- PASS story/substantive_transcript: 444 words; 232 unique words. Minimum 60/24.
- PASS story/decision_and_structure: Require a specific decision and at least three supported sections with narration notes.
- PASS agent/digest_chain: Archived content/domain/render/approval/inventory/plan/parity and selected video release receipts must agree.
- PASS output/package_output_receipts: Every archived output is hashed against parity; packaged and archived MP4 must be identical.
- PASS output/requested_formats: Requested formats html, adaptiveDeck, pptx, docx, pdf, png, jpeg, remotion must exist in the archived parity receipts.
- PASS agent/authored_visual_receipts: Non-logo authored visual source bytes and actual rendered assets must exist and bind to the packaged story; IDs are ignored for diversity.
- PASS agent/speech_receipts: Actual narration WAV, transcript/profile and local model/fork provenance must bind to this treatment.
- PASS media/media_streams: Decoded media must contain 1080p video and 48kHz stereo audio.
- PASS media/media_quality: No media error findings or clipping; true peak <= -1 dBTP and loudness -16 +/-4 LUFS. Warnings retained for review.
- PASS media/measured_energy_and_pace: Pace is words per decoded minute; speech pace/dynamics/activity/spectrum are measured, not inferred from voice IDs or intent labels.

Actual visual source hashes: 06fbcabccb4756553128e870c299bcd5c571d403cf6e993287f0cedd23963c61, 156de265be4f0c6b1d8916ce691348d9ba9204ed12257eab3892cff34fa375ef, 6f5385ce364acaa870d0035af80830723b95c20e834607ca5c07003722a7c803, ce250424718ede3e17713cfd37d8cf99428204cd16c6e073dbd93cf75f4cddf3, f316b5cb9809358849e27d8110dda304af0310952b63b731f1fe1df26e12a7ec.
Actual rendered visual hashes: 0661c42e5421ac7e4594f8573052c734c31796c5cb58928837fb70a0ea9a3e67, 461561b337fc94017becce6d6e9324970c80405e16ee3ddd74796e408b88bcee, 8bc897c8d786930680dab6d74997cd5065efeacad7e5d6452349fedca227d4cc, a86bb13326ee872fe869fa0ee9f5d338e42bb3361d1f2a1a07512cb3f2391642, e76eb382b28be87ef58506d6d0ee3fbd9ec8b491470a2cf65b4f13bab77f9ddb.

## Limits

These local receipt and media checks do not establish factual truth beyond supplied evidence, human story quality, perceived voice similarity or accessibility in every viewer. Existing analysis is reused only for matching MP4 bytes and current measurement fields; use --force to remeasure. Full source URLs, package/file hashes, measurements and reasons are retained in report.json. No source render or package is modified.
