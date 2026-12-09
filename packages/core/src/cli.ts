import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { userInfo } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalJson, digest, sha256, windowStart } from './canonical.ts';
import { isContractName, validate } from './contracts.ts';
import { inventory } from './registry.ts';

async function writeJson(filename: string, data: unknown, exclusive = false): Promise<void> {
  const destination = path.resolve(filename);
  await mkdir(path.dirname(destination), { recursive: true });
  const text = `${JSON.stringify(data, null, 2)}\n`;
  if (exclusive) {
    await writeFile(destination, text, { flag: 'wx', mode: 0o600 });
    return;
  }
  const staging = `${destination}.${randomUUID()}.tmp`;
  try {
    await writeFile(staging, text, { flag: 'wx', mode: 0o600 });
    await rename(staging, destination);
  } finally { await rm(staging, { force: true }); }
}

function draftDomain(id: string, name: string, kind: string, asOf: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) throw new Error('invalid_domain_slug');
  return validate('DomainPack', { schemaVersion: '1.0.0', domainId: id, kind, canonicalName: name,
    asOf, windowStart: windowStart(asOf), timezone: 'UTC', state: 'draft', sources: [], evidence: [], claims: [],
    knownGaps: ['Public evidence not collected', 'Engineering context and source applicability not reviewed',
      'Brand and visual assets not selected', 'Evidence evaluation pending'] });
}

function git(root: string, args: string[]): string {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30000, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('git_snapshot_unavailable');
  return result.stdout;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    root: { type: 'string' }, source: { type: 'string' }, kind: { type: 'string' }, out: { type: 'string' },
    file: { type: 'string' }, schema: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' },
    'as-of': { type: 'string' }, state: { type: 'string' }, help: { type: 'boolean' },
    endpoint: { type: 'string' }, checkpoint: { type: 'string' }, url: { type: 'string' }, domain: { type: 'string' },
    review: { type: 'string' }, approvals: { type: 'string' }, trust: { type: 'string' },
    content: { type: 'string' }, render: { type: 'string' }, approval: { type: 'string' }, assets: { type: 'string' },
    engine: { type: 'string' }, voice: { type: 'string' }, cleanup: { type: 'string' }, variants: { type: 'string' }, force: { type: 'boolean' }, 'keep-release': { type: 'boolean' }, 'defer-visual-variations': { type: 'boolean' },
    'skip-media-probe': { type: 'boolean' }, install: { type: 'boolean' }, canonical: { type: 'boolean' }, audience: { type: 'string' }, scope: { type: 'string' },
    marks: { type: 'string' }, variant: {type:'string'}, 'narrative-variants': {type:'string'}, 'dry-run': {type:'boolean'}
  } });
  const namedWorkflow = positionals[0]?.replace(/^a2swe_(bob|avatar)$/, 'a2swe-$1');
  const command = namedWorkflow === 'a2swe-bob' ? 'variant-produce' : namedWorkflow;
  function required(name: keyof typeof values): string {
    const value = values[name];
    if (typeof value !== 'string' || !value.trim()) throw new Error(`missing_argument: --${name}`);
    return value;
  }
  if (!command || values.help) {
    console.log([
      'a2swe local CLI', '', 'Commands:',
      '  capabilities',
      '  inventory --root PATH --source ALIAS --kind repository|installed --out FILE',
      '  snapshot --root PATH --out FILE',
      '  validate --schema DomainPack|SourceDocument|WorkItem|TaskResult|LibraryEntry|AssetRequest|AssetRecord|ApprovalManifest|ContentIR|RenderSpec|RenderTheme|AssetInventory|FormatParityManifest|ReleasePlan|Runbook|GenerationRequest --file FILE',
      '  runbook-verify --root PROJECT_DIRECTORY',
      '  domain-init --id SLUG --name NAME --kind company|customer|topic|framework|repository|tool --as-of YYYY-MM-DD [--out FILE]',
      '  project-init --id SLUG --name NAME --kind company|customer|topic|framework|repository|tool --as-of YYYY-MM-DD --out NEW_DIRECTORY',
      '  voice-profiles',
      '  audio-render --root PROJECT_DIRECTORY [--engine both|kokoro|kokoro_onnx] [--voice PROFILE_ID] [--cleanup off|auto|on]',
      '  qc-index --root PROJECT_DIRECTORY',
      '  media-analyze --file MEDIA --out NEW_DIRECTORY',
      '  agentyankers-review --root EPISODE_DIRECTORY [--marks MARK_INDEX_JSON] [--out REPORT_JSON]',
      '  agentyankers-highlights --root EPISODE_DIRECTORY --out PLAN_DIRECTORY [--marks MARK_INDEX_JSON]',
      '  revisions-organize --root PROJECT_DIRECTORY',
      '  revisions-analyze --root PROJECT_DIRECTORY [--force]',
      '  bakeoff --root PROJECT_DIRECTORY [--file TREATMENTS_JSON] [--out REPORT_DIRECTORY] [--force]',
      '  narrative-plan | character-assets-build | demo-track-build --root PROJECT [--narrative-variants all|classic] [--dry-run]',
      '  a2swe-avatar --root PROJECT --file AVATAR_JOB [--dry-run]',
      '  a2swe-bob --root PROJECT [--narrative-variants all|classic] [--variant classic|character|hybrid] [--dry-run]',
      '  scene-render --root PROJECT --id SCENE [--dry-run]',
      '  variant-produce --root PROJECT [--narrative-variants all|classic] [--variant classic|character|hybrid] [--dry-run]',
      '  variant-analyze | variants-verify | variants-review-bundle --root PROJECT [--variant NAME]',
      '  variant-promote --root PROJECT --file REVIEW_DECISION_JSON',
      '  revisions-regenerate --root PROJECT_OR_REPOSITORY [--id REVISION_TITLE] [--scope primary|all]',
      '  revision-produce --root PROJECT_DIRECTORY [--variants PROFILE:ENGINE,...] [--keep-release] [--defer-visual-variations]',
      '  revision-promote --root PROJECT_DIRECTORY --id REVISION_TITLE [--voice PROFILE-ENGINE]',
      '  office-render --root PROJECT_DIRECTORY',
      '  runbook-project --root PROJECT_DIRECTORY',
      '  account-import --source LAYERED_CARDS_CUSTOMER_DIRECTORY --root PROJECT_DIRECTORY',
      '  brand-theme --root PROJECT_DIRECTORY (--url HTTPS_BRAND_SITE | --source KIT_THEME_JSON | --file RENDER_THEME_JSON) [--name NAME]',
      '  workspace-init --root PROJECT_DIRECTORY',
      '  semantic-model [--install]',
      '  alignment-rank --root PROJECT_DIRECTORY [--canonical]',
      '  alignment-apply --root PROJECT_DIRECTORY --audience internal|external',
      '  canonical-bind --root PROJECT_DIRECTORY',
      '  domain-certify --file DOMAIN --review REPORT --approvals SIGNATURES --trust POLICY [--out NEW_FILE]',
      '  job-submit --file FILE [--state DIRECTORY]',
      '  job-status --id TASK [--state DIRECTORY]',
      '  job-events --id TASK [--state DIRECTORY]',
      '  asset-generate --file REQUEST --out NEW_DIRECTORY',
      '  asset-import --file REQUEST --source RASTER --url HTTPS_PROVENANCE --out NEW_DIRECTORY',
      '  asset-fetch --file REQUEST --url HTTPS_RASTER --out NEW_DIRECTORY',
      '  asset-verify --root DIRECTORY',
      '  release-plan --content CONTENT_IR --render RENDER_SPEC --approval APPROVAL_MANIFEST --out NEW_FILE',
      '  release-produce --domain READY_DOMAIN --content CONTENT_IR --render RENDER_SPEC --approval APPROVAL_MANIFEST [--assets BUNDLE_DIRECTORY] --out NEW_DIRECTORY',
      '  release-verify --root DIRECTORY [--skip-media-probe]',
      '  knowledge-graph --root REPOSITORY --out FILE',
      '  asset-job-submit --file REQUEST --domain DOMAIN [--state DIRECTORY]',
      '  asset-job-run --id TASK [--state DIRECTORY]',
      '  asset-job-export --id TASK --out NEW_DIRECTORY [--state DIRECTORY]',
      '  asset-diffusion-submit --file REQUEST --endpoint http://127.0.0.1:8188 --checkpoint MODEL.safetensors --out NEW_RECEIPT',
      '  asset-diffusion-collect --file RECEIPT --out NEW_DIRECTORY', '',
      'Assets are generated as evaluation candidates and recorded with an ApprovalManifest. Output parent directories must exist.',
      'Diffusion uses a fixed loopback workflow; no cloud service or model download is invoked.',
      'release-produce requires a ready DomainPack with supported, cited claims and writes a digest-verified multi-format output set. a2swe does not publish or distribute outputs.'
    ].join('\n'));
    return;
  }
  if (positionals.length !== 1) throw new Error('unexpected_positional_argument');
  if(command==='a2swe-avatar') {
    const {produceAvatarProject}=await import('./avatar-workflow.ts');
    console.log(JSON.stringify(await produceAvatarProject(required('root'),required('file'),{dryRun:values['dry-run']}),null,2));return;
  }
  const mode=values['narrative-variants'];
  if(mode && mode!=='all' && mode!=='classic') throw new Error('invalid_narrative_mode');
  const variant=values.variant;
  if(variant && variant!=='classic' && variant!=='character' && variant!=='hybrid') throw new Error('invalid_narrative_variant');
  if(['narrative-plan','character-assets-build','demo-track-build','scene-render','variant-produce','variant-analyze','variants-verify','variants-review-bundle','variant-promote'].includes(command)) {
    const flow=await import('./narrative-workflow.ts');
    const root=required('root'),options={mode:mode as 'all'|'classic'|undefined,variant:variant as 'classic'|'character'|'hybrid'|undefined,dryRun:values['dry-run']};
    let result:unknown;
    if(command==='variant-produce'){
      result=await flow.produceNarrativeVariants(root,{...options,onProgress:event=>console.error(JSON.stringify(event))});
      if((result as {status?:string}).status==='partial' && !variant) process.exitCode=1;
      if(variant && (result as {variants?:{id:string;status:string}[]}).variants?.some(r=>r.id===variant&&r.status!=='ready')) process.exitCode=1;
    } else if(command==='narrative-plan'||command==='demo-track-build'){
      const plan=await flow.planNarrative(root,options);
      result=command==='demo-track-build' ? {clips:plan.narrative?.demoTrack??[],warnings:plan.warnings} : {plans:plan.variantPlans,scenes:plan.scenes.map(s=>s.sceneId),warnings:plan.warnings};
    } else if(command==='scene-render') result=await flow.renderNarrativeScene(root,required('id'),options);
    else if(command==='character-assets-build'&&!options.dryRun) result=await flow.buildNarrativeKit(root,options);
    else if(command==='variants-verify'||command==='variant-analyze'){
      const verified=await flow.verifyNarrativeVariants(root,options.variant);
      result=verified;
      if(command==='variant-analyze'){
        const review=await flow.readNarrativeReview(root);
        result={...verified,qc:await Promise.all(review.variants.filter(row=>!variant||row.id===variant).map(async row=>({id:row.id,measurements:JSON.parse(await readFile(path.join(root,'release','variants',row.id,verified.runId,'qc.json'),'utf8'))})))};
      }
    } else if(command==='variant-promote'&&!options.dryRun) result=await flow.decideNarrativeVariant(root,JSON.parse(await readFile(required('file'),'utf8')));
    else if(command==='variants-review-bundle'&&!options.dryRun) result=await flow.writeReviewBundle(root);
    else result=await flow.produceNarrativeVariants(root,{...options,dryRun:true});
    console.log(JSON.stringify(result,null,2));return;
  }
  if (command === 'bakeoff') {
    const {runBakeoff} = await import('./bakeoff.ts');
    const result = await runBakeoff(required('root'), {file: values.file, out: values.out, force: values.force});
    console.log(JSON.stringify(result, null, 2));
    if (result.decision === 'no_eligible_candidate') process.exitCode = 1;
    return;
  }
  if (command === 'revisions-regenerate') {
    const { regenerateRevisions } = await import('./regenerations.ts');
    const scope = values.scope ?? 'primary';
    if (scope !== 'primary' && scope !== 'all') throw new Error('invalid_regeneration_scope');
    const result = await regenerateRevisions(required('root'), { id: values.id, scope, onProgress: (message) => console.error(message) });
    console.log(JSON.stringify(result));
    if (result.failures.length) process.exitCode = 1;
    return;
  }
  if (command === 'voice-profiles' || command === 'audio-render') {
    const { voiceProfiles, renderProjectAudio } = await import('./media-remotion.ts');
    const result = command === 'voice-profiles' ? voiceProfiles()
      : await renderProjectAudio(required('root'), values.engine ?? 'both', values.voice, undefined,
        (values.cleanup ?? 'off') as 'auto' | 'off' | 'on');
    if (command === 'audio-render') {
      const { indexProjectQc } = await import('./release.ts');
      await indexProjectQc(required('root'));
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === 'qc-index') {
    const { indexProjectQc } = await import('./release.ts');
    console.log(JSON.stringify(await indexProjectQc(required('root')), null, 2));
    return;
  }
  if (command === 'media-analyze') {
    const { analyzeMedia } = await import('./media-analysis.ts');
    const report = await analyzeMedia(required('file'), required('out'));
    console.log(JSON.stringify({ out: path.resolve(required('out')), probe: report.probe, loudness: report.audio?.loudness ?? null, findings: report.findings }, null, 2));
    return;
  }
  if (command === 'agentyankers-review' || command === 'agentyankers-highlights') {
    const episodeRoot = required('root');
    const marks = typeof values.marks === 'string' ? values.marks : undefined;
    if (command === 'agentyankers-review') {
      const { reviewAgentYankersEpisode, writeJson } = await import('./agentyankers-review.ts');
      const report = await reviewAgentYankersEpisode(episodeRoot, { marksPath: marks });
      if (values.out) await writeJson(values.out, report);
      console.log(JSON.stringify(report, null, 2));
      if (!report.passed) process.exitCode = 1;
      return;
    }
    const { writeHighlightPlan, HighlightReviewError } = await import('./agentyankers-highlights.ts');
    try {
      const plan = await writeHighlightPlan(episodeRoot, required('out'), { marksPath: marks });
      console.log(JSON.stringify({ out: path.resolve(required('out')), compositionId: plan.compositionId, clips: plan.clips.length, durationInFrames: plan.durationInFrames, renderAvailable: plan.render.available }, null, 2));
    } catch (error) {
      if (error instanceof HighlightReviewError) {
        console.log(JSON.stringify(error.review, null, 2));
        process.exitCode = 1;
        return;
      }
      throw error;
    }
    return;
  }
  if (['revisions-organize', 'revisions-analyze', 'revision-produce', 'revision-promote'].includes(command)) {
    const revisions = await import('./revisions.ts');
    const root = required('root');
    const result = command === 'revisions-organize' ? await revisions.organizeRevisions(root)
      : command === 'revisions-analyze' ? await revisions.analyzeRevisions(root, { force: values.force === true })
        : command === 'revision-promote' ? await revisions.promoteRevision(root, required('id'), values.voice)
          : await revisions.produceRevision(root, { variants: values['defer-visual-variations'] === true && !values.variants ? undefined : revisions.parseVariants(values.variants), promote: values['keep-release'] !== true,
            regenerate: values['defer-visual-variations'] !== true });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === 'office-render') {
    const { renderNativeOffice } = await import('./office.ts');
    console.log(JSON.stringify(await renderNativeOffice(required('root')), null, 2));
    return;
  }
  if (command === 'runbook-project') {
    const { projectRunbook } = await import('./runbook.ts');
    console.log(JSON.stringify(await projectRunbook(required('root'))));
    return;
  }
  if (command === 'account-import') {
    const { importAccountIntake } = await import('./account-intake.ts');
    const { writeProjectWorkspace } = await import('./workspace.ts');
    const result = await importAccountIntake(required('source'), required('root'));
    console.log(JSON.stringify({ ...result, workspace: (await writeProjectWorkspace(required('root'))).workspace }, null, 2));
    return;
  }
  if (command === 'brand-theme') {
    const { brandThemeCommand } = await import('./brand.ts');
    const { bindCanonicalInputs, indexProjectQc } = await import('./release.ts');
    const root = required('root');
    const installed = await brandThemeCommand(root, { url: values.url, kit: values.source, file: values.file, name: values.name });
    // A project that already has authored content is rebound so render-spec.json carries the new theme immediately.
    const bound = existsSync(path.join(root, 'canonical', 'content-ir.json')) ? await bindCanonicalInputs(root) : null;
    await indexProjectQc(root);
    console.log(JSON.stringify({ theme: installed.theme, themePath: installed.themePath, evidencePath: installed.evidencePath, rethemedAssets: installed.assets, releaseDigest: bound?.releaseDigest ?? null }, null, 2));
    return;
  }
  if (command === 'workspace-init') {
    const { writeProjectWorkspace } = await import('./workspace.ts');
    console.log(JSON.stringify(await writeProjectWorkspace(required('root'))));
    return;
  }
  if (command === 'semantic-model') {
    const { installSemanticModel, semanticModel } = await import('./semantic.ts');
    console.log(JSON.stringify(values.install === true ? await installSemanticModel() : await semanticModel(), null, 2));
    return;
  }
  if (command === 'alignment-rank' || command === 'alignment-apply') {
    const { applyAlignment, rankAlignment } = await import('./alignment.ts');
    if (command === 'alignment-rank') {
      console.log(JSON.stringify(await rankAlignment(required('root'), { canonical: values.canonical === true }), null, 2));
      return;
    }
    const audience = required('audience');
    if (audience !== 'internal' && audience !== 'external') throw new Error('invalid_audience: use internal or external');
    console.log(JSON.stringify(await applyAlignment(required('root'), audience), null, 2));
    return;
  }
  if (command === 'canonical-bind') {
    const { bindCanonicalInputs } = await import('./release.ts');
    console.log(JSON.stringify(await bindCanonicalInputs(required('root'))));
    return;
  }
  if (command === 'knowledge-graph') {
    const { buildKnowledgeGraph } = await import('./knowledge-graph.ts');
    const graph = await buildKnowledgeGraph(required('root'), { exclude: [required('out')] });
    await writeJson(required('out'), graph);
    console.log(JSON.stringify({ output: required('out'), ...graph.summary }));
    return;
  }
  if (command === 'domain-certify') {
    const { certifyDomain } = await import('./approvals.ts');
    const domain = JSON.parse(await readFile(required('file'), 'utf8'));
    const review = JSON.parse(await readFile(required('review'), 'utf8'));
    const approvals = JSON.parse(await readFile(required('approvals'), 'utf8'));
    const policy = JSON.parse(await readFile(required('trust'), 'utf8'));
    const certificate = certifyDomain(domain, review, approvals, policy);
    if (values.out) await writeJson(values.out, { domain, review, certificate }, true);
    console.log(JSON.stringify({ status: certificate.status, domainDigest: certificate.domainDigest, profileDigest: certificate.profileDigest,
      output: values.out ?? null, trustBoundary: 'Optional signed domain certificate; production requires a digest-matched ready domain input.' }));
    return;
  }
  if (['asset-job-submit', 'asset-job-run', 'asset-job-export'].includes(command)) {
    const { submitAssetJob, runAssetJob, exportAssetJob } = await import('./asset-jobs.ts');
    const root = values.state ?? '.a2swe';
    const principal = userInfo().username;
    if (command === 'asset-job-submit') {
      const job = submitAssetJob(root, principal, JSON.parse(await readFile(required('file'), 'utf8')), JSON.parse(await readFile(required('domain'), 'utf8')));
      console.log(JSON.stringify({ taskId: job.taskId, state: job.state, inputDigest: job.inputDigest }));
    } else if (command === 'asset-job-run') {
      const job = await runAssetJob(root, principal, required('id'));
      console.log(JSON.stringify({ taskId: job.taskId, state: job.state, outputs: job.result?.outputs }));
    } else {
      await exportAssetJob(root, principal, required('id'), required('out'));
      console.log(JSON.stringify({ output: required('out'), status: 'evaluation_only' }));
    }
    return;
  }
  if (command === 'capabilities') {
    console.log(JSON.stringify({ schemaVersion: '1.0.0', node: process.version,
      implemented: ['passive_inventory', 'contract_validation', 'draft_intake', 'local_job_receipts', 'leases', 'checkpoints', 'artifact_hashes',
        'evaluation_asset_contracts', 'raster_normalization', 'semantic_diagram_generation', 'comfyui_loopback_adapter', 'asset_bundle_verification',
        'approval_manifest_contracts', 'content_ir_contracts', 'render_spec_contracts', 'brand_theme_contracts', 'kit_brand_themes', 'site_brand_extraction',
        'html_adapter', 'adaptive_deck_adapter', 'pptx_adapter', 'docx_adapter', 'pdf_adapter', 'remotion_mp4_project_adapter', 'vscode_project_workspace',
        'local_mp4_encoding_and_qc_when_dependencies_available', 'multi_format_generation', 'output_set_verification',
        'shared_voice_profiles', 'matched_audio_comparison', 'project_qc_index', 'copilot_sdk_sessions', 'mcp',
        'native_tauri_workspace', 'source_linked_knowledge_search', 'guarded_document_intake', 'a2swe_avatar', 'a2swe_bob', 'parallel_narrative_variants'],
      partial: ['bounded_public_raster_fetch', 'local_signed_domain_certification', 'durable_diagram_worker', 'optional_restricted_copilot_sdk_query'],
      unavailable: ['archive_import', 'acp'],
      trustBoundary: 'Trusted local OS user only; no network authentication or sandbox', sqlite: 'Node built-in experimental API' }, null, 2));
    return;
  }
  if (command === 'inventory' || command === 'snapshot') {
    const root = path.resolve(required('root'));
    const kind = command === 'snapshot' ? 'repository' : required('kind');
    if (kind !== 'repository' && kind !== 'installed') throw new Error('invalid_source_kind');
    const report = await inventory({ id: command === 'snapshot' ? 'repository' : required('source'), path: root, kind });
    if (command === 'snapshot') {
      const raw = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0');
      const changes: { status: string; path: string; contentHash: string | null; originalPath?: string }[] = [];
      for (let index = 0; index < raw.length; index++) {
        const record = raw[index];
        if (!record) continue;
        const status = record.slice(0, 2);
        const relative = record.slice(3).replaceAll('\\', '/');
        const change: typeof changes[number] = { status, path: relative, contentHash: report.files.find((file) => file.path === relative)?.contentHash ?? null };
        if (/[RC]/.test(status)) change.originalPath = raw[++index];
        changes.push(change);
      }
      const snapshot = { schemaVersion: '1.0.0', recordedAt: new Date().toISOString(),
        description: 'Current implementation checkpoint; not a pre-edit or clean-tree certification',
        commit: git(root, ['rev-parse', 'HEAD']).trim(), changes, inventory: report };
      await writeJson(required('out'), { ...snapshot, digest: digest(snapshot) });
    } else await writeJson(required('out'), report);
    console.log(JSON.stringify({ source: report.sourceRoot, files: report.files.length, entries: report.entries.length,
      findings: report.findings.length, digest: report.digest, output: required('out'), execution: 'none' }, null, 2));
    return;
  }
  if (command === 'validate') {
    const name = required('schema');
    const raw=JSON.parse(await readFile(required('file'),'utf8'));
    if(name.startsWith('a2swe_bob.')||name.startsWith('a2swe_avatar.')) {
      if(['a2swe_bob.VariantParityManifest','a2swe_bob.ReviewDecision'].includes(name)) (await import('./narrative-review.ts')).validateNarrativeRelease(name.slice(10),raw);
      else if(name.startsWith('a2swe_bob.')) (await import('./bob-narrative.ts')).validateBobContract(name.slice(10),raw);
      else (await import('./avatar-production.ts')).validateAvatarDocument(name.slice(13) as 'AvatarKit',raw);
      console.log(JSON.stringify({valid:true,schema:name,digest:digest(raw)}));return;
    }
    if (!isContractName(name)) throw new Error('unknown_schema');
    const data = validate(name, raw);
    console.log(JSON.stringify({ valid: true, schema: name, digest: digest(data) }));
    return;
  }
  if (command === 'runbook-verify') {
    const { verifyRunbook } = await import('./runbook.ts');
    const result = await verifyRunbook(required('root'));
    console.log(JSON.stringify({ valid: true, ...result, evidenceState: 'digest_verified_references_only' }));
    return;
  }
  if (['release-plan', 'release-produce', 'release-verify'].includes(command)) {
    const release = await import('./release.ts');
    if (command === 'release-verify') {
      const parity = await release.verifyRelease(required('root'), { probeMedia: !values['skip-media-probe'] });
      console.log(JSON.stringify({ valid: true, releaseDigest: parity.releaseDigest, contentDigest: parity.contentDigest, outputs: parity.outputs.length,
        mediaProbe: values['skip-media-probe'] ? 'skipped' : 'verified' }));
      return;
    }
    const content = JSON.parse(await readFile(required('content'), 'utf8'));
    const render = JSON.parse(await readFile(required('render'), 'utf8'));
    const approval = JSON.parse(await readFile(required('approval'), 'utf8'));
    if (command === 'release-plan') {
      const plan = release.createReleasePlan(content, render, approval);
      await writeJson(required('out'), plan, true);
      console.log(JSON.stringify({ releaseDigest: plan.releaseDigest, contentDigest: plan.contentDigest, output: required('out'), planningOnly: true }));
      return;
    }
    const domain = JSON.parse(await readFile(required('domain'), 'utf8'));
    const contentDirectory = path.dirname(path.resolve(required('content')));
    const projectDirectory = path.basename(contentDirectory) === 'canonical' ? path.dirname(contentDirectory) : undefined;
    const parity = await release.writeRelease(required('out'), content, render, approval, domain, values.assets, projectDirectory);
    console.log(JSON.stringify({ releaseDigest: parity.releaseDigest, contentDigest: parity.contentDigest,
      output: required('out'), outputs: parity.outputs.length }));
    return;
  }
  if (['asset-generate', 'asset-import', 'asset-fetch', 'asset-verify'].includes(command)) {
    const assets = await import('./assets.ts');
    if (command === 'asset-verify') {
      const record = await assets.verifyAssetBundle(required('root'));
      console.log(JSON.stringify({ valid: true, assetId: record.assetId, digest: record.artifact.digest, review: record.review }));
      return;
    }
    const request = validate('AssetRequest', JSON.parse(await readFile(required('file'), 'utf8')));
    if (command !== 'asset-generate' && request.method !== 'import') throw new Error('import_request_required');
    if (command !== 'asset-generate') {
      const source = new URL(required('url'));
      if (source.protocol !== 'https:' || source.username || source.password) throw new Error('invalid_source_url');
    }
    const fetched = command === 'asset-fetch' ? await (await import('./public-raster.ts')).fetchPublicRaster(required('url')) : null;
    const bytes = fetched?.bytes ?? (command === 'asset-generate' ? await assets.generateDiagram(request) : await assets.readRasterFile(required('source')));
    const origin = command === 'asset-generate' ? assets.diagramOrigin(request)
      : { method: 'import' as const, provider: fetched ? 'public-https-raster' : 'local-raster-import',
        version: fetched ? `1;retrieved=${fetched.retrievedAt}` : '1;source-url-user-declared-not-fetched', inputDigest: sha256(bytes), sourceUrl: fetched?.finalUrl ?? required('url') };
    const asset = await assets.createAsset(request, bytes, origin);
    await assets.writeAssetBundle(required('out'), request, asset);
    console.log(JSON.stringify({ assetId: request.assetId, output: required('out'), digest: asset.record.artifact.digest, review: 'pending' }));
    return;
  }
  if (command === 'asset-diffusion-submit' || command === 'asset-diffusion-collect') {
    const diffusion = await import('./diffusion.ts');
    if (command === 'asset-diffusion-submit') {
      const request = JSON.parse(await readFile(required('file'), 'utf8'));
      const receipt = await diffusion.submitDiffusion(request, required('endpoint'), required('checkpoint'), required('out'));
      console.log(JSON.stringify({ promptId: receipt.promptId, state: receipt.state, receipt: required('out'), action: 'Collect this receipt; do not automatically resubmit.' }));
    } else {
      const result = await diffusion.collectDiffusion(required('file'));
      if (result.state === 'succeeded') {
        const { writeAssetBundle } = await import('./assets.ts');
        await writeAssetBundle(required('out'), result.request, result.asset);
        console.log(JSON.stringify({ state: result.state, output: required('out'), digest: result.asset.record.artifact.digest, review: 'pending' }));
      } else console.log(JSON.stringify(result));
    }
    return;
  }
  if (command === 'project-init') {
    const id = required('id');
    const domain = draftDomain(id, required('name'), required('kind'), required('as-of'));
    const root = path.resolve(required('out'));
    await mkdir(root, { mode: 0o700 });
    try {
      const domainFile = path.join(root, 'canonical', 'domain-pack.json');
      const { indexProjectQc } = await import('./release.ts');
      await indexProjectQc(root);
      await writeJson(domainFile, domain, true);
      const {writeGenerationSpec,resolveGenerationSpec}=await import('./bob-narrative.ts');
      await writeGenerationSpec(root,resolveGenerationSpec(mode==='classic'||mode==='all'?{narrativeVariants:{mode}}:undefined,{newProject:true}));
      const starter = JSON.parse(await readFile(new URL('../../../library/assets/runbook/runbook-starter.json', import.meta.url), 'utf8'));
      const runbook = validate('Runbook', { ...starter, runbookId: id, projectId: id, updatedAt: new Date().toISOString(),
        domainDigest: digest(domain), stage: 'research',
        stages: starter.stages.map((stage: { name: string; status: string; evidencePaths: string[] }) => stage.name === 'scaffold'
          ? { ...stage, status: 'complete', evidencePaths: ['canonical/domain-pack.json'] } : stage),
        artifacts: [{ path: 'canonical/domain-pack.json', digest: sha256(await readFile(domainFile)),
          mediaType: 'application/vnd.a2swe.domain+json', stage: 'scaffold' }],
        nextAction: 'Collect sources and evidence for the draft domain.' });
      await writeJson(path.join(root, 'agent', 'runbook.json'), runbook, true);
      const { DEFAULT_THEME, installBrandTheme } = await import('./brand.ts');
      const { writeProjectWorkspace } = await import('./workspace.ts');
      const theme = await installBrandTheme(root, DEFAULT_THEME);
      const workspace = await writeProjectWorkspace(root);
      console.log(JSON.stringify({ projectId: id, project: root, domain: domainFile,
        runbook: path.join(root, 'agent', 'runbook.json'), theme: theme.themePath, workspace: workspace.workspace, state: 'draft' }));
    } catch (error) {
      await rm(root, { recursive: true, force: true });
      throw error;
    }
    return;
  }
  if (command === 'domain-init') {
    const id = required('id');
    const candidate = draftDomain(id, required('name'), required('kind'), required('as-of'));
    const output = values.out ?? `.a2swe/domains/${id}.json`;
    await writeJson(output, candidate, true);
    console.log(JSON.stringify({ domainId: id, state: 'draft', digest: digest(candidate), output, ready: false }, null, 2));
    return;
  }
  if (['job-submit', 'job-status', 'job-events'].includes(command)) {
    const { Store } = await import('./store.ts');
    const store = new Store(values.state ?? '.a2swe', { principalId: userInfo().username, role: 'coordinator', capabilities: new Set() });
    try {
      const result = command === 'job-submit' ? store.submit(JSON.parse(await readFile(required('file'), 'utf8')))
        : command === 'job-status' ? store.get(required('id')) : store.events(required('id'));
      console.log(canonicalJson(result));
    } finally { store.close(); }
    return;
  }
  throw new Error(`unknown_command: ${command}`);
}

main().catch((error: unknown) => {
  console.error(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown_error' }));
  process.exitCode = 1;
});
