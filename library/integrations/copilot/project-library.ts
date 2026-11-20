import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { digest, sha256File } from '../../../packages/core/src/canonical.ts';
import { isProjectDirectory, safePath } from './helpers.ts';
import type { ProjectLibrary, ProjectLibraryItem, ProjectLibraryPreview } from './project-library.types.ts';

const run = promisify(execFile);
const pdfPython =
  process.env.A2SWE_PYTHON || fileURLToPath(new URL('../../../.a2swe/speech315/python.exe', import.meta.url));
const readPdf =
  'import pymupdf,sys\ndoc=pymupdf.open(sys.argv[1])\nif len(sys.argv)==2: print(len(doc))\nelse:\n p=doc[int(sys.argv[2])-1]; s=min(2,1300/max(1,p.rect.width,p.rect.height)); sys.stdout.buffer.write(p.get_pixmap(matrix=pymupdf.Matrix(s,s),alpha=False).tobytes("png"))';
type Kind = [format: string, mediaType: string, preview?: ProjectLibraryPreview];
const kinds: Record<string, Kind> = {
  pptx: ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ppt: ['ppt', 'application/vnd.ms-powerpoint'],
  docx: ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  doc: ['doc', 'application/msword'],
  xlsx: ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  pdf: ['pdf', 'application/pdf', 'pdf'],
  html: ['html', 'text/html; charset=utf-8', 'html'],
  png: ['png', 'image/png', 'image'],
  jpg: ['jpeg', 'image/jpeg', 'image'],
  jpeg: ['jpeg', 'image/jpeg', 'image'],
  webp: ['webp', 'image/webp', 'image'],
  gif: ['gif', 'image/gif', 'image'],
  mp4: ['video', 'video/mp4', 'video'],
  webm: ['video', 'video/webm', 'video'],
  mov: ['video', 'video/quicktime', 'video'],
  wav: ['audio', 'audio/wav', 'audio'],
  mp3: ['audio', 'audio/mpeg', 'audio'],
  m4a: ['audio', 'audio/mp4', 'audio'],
  aac: ['audio', 'audio/aac', 'audio'],
  flac: ['audio', 'audio/flac', 'audio'],
  ogg: ['audio', 'audio/ogg', 'audio'],
  vtt: ['captions', 'text/vtt; charset=utf-8'],
  srt: ['captions', 'application/x-subrip'],
  md: ['markdown', 'text/markdown; charset=utf-8'],
  zip: ['zip', 'application/zip']
};

function kindOf(name: string): Kind | undefined {
  if(/^qc\/native-production\/[a-f0-9]{20}\/deck\.json$/.test(name))return ['adaptiveDeck','application/vnd.adaptive-deck+json'];
  if(/^qc\/native-production\/[a-f0-9]{20}\/(?:manifest|caption-cues|video-acceptance|scene-notes|audio\/(?:raw\.wav|normalization-receipt))\.json$/.test(name))return ['json','application/json; charset=utf-8'];
  if(/^intake\/video-context\/[a-f0-9]{64}\/context\.json$/.test(name))return ['json','application/json; charset=utf-8'];
  if (/(?:release\/variant-parity|review\/decisions)\.json$/i.test(name))
    return ['json', 'application/json; charset=utf-8'];
  if (name.toLowerCase().endsWith('/qc/bakeoff/report.json') || name.toLowerCase() === 'qc/bakeoff/report.json')
    return ['bakeoff', 'application/json; charset=utf-8'];
  if (name.toLowerCase().endsWith('/agentcard.json')) return ['agentcard', 'application/json; charset=utf-8'];
  if (name.toLowerCase().endsWith('/generation-handoff.json')) return ['handoff', 'application/json; charset=utf-8'];
  if (name.toLowerCase().endsWith('.deck.json')) return ['adaptiveDeck', 'application/vnd.adaptive-deck+json'];
  const extension = path.extname(name).slice(1).toLowerCase();
  return Object.hasOwn(kinds, extension) ? kinds[extension] : undefined;
}

function relativeName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !/[\\:\x00-\x1f]/.test(value) &&
    value.split('/').every((part) => part.length > 0 && !part.startsWith('.') && !/[ .]$/.test(part))
  );
}

// Use the physical workspace to support junction-mounted workspaces, but never follow links between projects.
async function physicalFile(workspace: string, projectId: string, relative: string) {
  if (!relativeName(projectId) || !relativeName(relative)) throw new Error('invalid_library_path');
  const requested = path.join(await realpath(workspace), 'projects', projectId, relative);
  const allowed = await safePath(workspace, requested, { mustExist: true });
  const physical = await realpath(allowed);
  if (path.relative(requested, physical) !== '') throw new Error('library_link_outside_scope');
  return physical;
}

async function entries(workspace: string, projectId: string, relative = '') {
  const physical = relative
    ? await physicalFile(workspace, projectId, relative).catch(() => undefined)
    : await physicalProject(workspace, projectId);
  return physical ? readdir(physical, { withFileTypes: true }) : [];
}

async function physicalProject(workspace: string, projectId: string) {
  if (!relativeName(projectId)) throw new Error('invalid_library_project');
  const root = path.join(await realpath(workspace), 'projects', projectId);
  const physical = await realpath(await safePath(workspace, root, { mustExist: true }));
  if (path.relative(root, physical) !== '') throw new Error('invalid_library_project');
  return physical;
}

async function optionalJson<T>(workspace: string, projectId: string, relative: string): Promise<T | undefined> {
  const absolute = await physicalFile(workspace, projectId, relative).catch(() => undefined);
  if (!absolute) return undefined;
  try {
    return JSON.parse(await readFile(absolute, 'utf8')) as T;
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

type Output = {
  path?: string;
  package?: string;
  digest?: string;
  durationSeconds?: number;
  role?: string;
  releaseDigest?: string;
  voice?: { voiceName?: string; profileId?: string; engine?: string };
  visualRegeneration?: { variant?: number };
};
type OfficeProof = { pptx?: { sha256?: string; slides?: number }; docx?: { sha256?: string; pages?: number } };
type Candidate = { relative: string; digest?: string; title?: string; tags?: string[]; detail?: string };
type FileGrant = { projectId: string; relative: string; mediaType: string; review?: boolean };

// Resolve titles against each edition's own archived package, including after it is superseded.
export async function projectRevisionLabels(workspace: string, projectId: string) {
  const labels = new Map<string, Omit<Candidate, 'relative'>>();
  for (const folder of await entries(workspace, projectId, 'renders')) {
    if (!folder.isDirectory() || !relativeName(folder.name)) continue;
    const directory = `renders/${folder.name}`;
    const revision = await optionalJson<{ number?: number; status?: string; source?: string; contentDigest?: string; outputs?: Output[] }>(
      workspace,
      projectId,
      `${directory}/revision.json`
    );
    if (!revision?.number || !Array.isArray(revision.outputs)) continue;
    const archived = (value: unknown): value is string => relativeName(value) && /^(?:qc\/revisions|qc\/releases)\//.test(value);
    const packages = revision.outputs.map(output => output?.package).filter(archived);
    const archiveRoots = [...new Set([revision.source, `qc/revisions/${folder.name}`, ...packages].filter(archived))];
    const primary = revision.outputs.find(output => output?.role === 'video' && output.package);
    const packageCache = new Map<string, Promise<{content?:Record<string,unknown>;parity?:{releaseDigest?:string;contentDigest?:string}}>>();
    const contentFor = async (output: Output) => {
      const voice = output.voice ?? primary?.voice;
      const slug = voice?.profileId && voice.engine && /^[a-zA-Z0-9_-]+$/.test(voice.profileId) && /^[a-zA-Z0-9_-]+$/.test(voice.engine)
        ? `${voice.profileId}-${voice.engine}` : undefined;
      // A promoted package's old output.package can still say release. Resolve
      // its own archived voice package before considering that mutable alias.
      const candidates = [...new Set([
        ...(archived(output.package) ? [output.package] : []),
        ...archiveRoots.flatMap(root => [...(slug ? [`${root}/${slug}`] : []),root]),
        ...(revision.status === 'current' ? ['release'] : [])
      ])];
      const expectedRelease = output.releaseDigest ?? primary?.releaseDigest;
      for (const candidate of candidates) {
        if (!packageCache.has(candidate)) packageCache.set(candidate, Promise.all([
          optionalJson<Record<string,unknown>>(workspace,projectId,`${candidate}/content-ir.json`),
          optionalJson<{releaseDigest?:string;contentDigest?:string}>(workspace,projectId,`${candidate}/parity-manifest.json`)
        ]).then(([content,parity])=>({content,parity})));
        const {content,parity}=await packageCache.get(candidate)!;
        if (!content || typeof content.title !== 'string') continue;
        if (expectedRelease && parity?.releaseDigest !== expectedRelease) continue;
        if (parity?.contentDigest && digest(content) !== parity.contentDigest) continue;
        if (!expectedRelease && revision.contentDigest && digest(content) !== revision.contentDigest) continue;
        return content;
      }
    };
    const revisionName = `Revision ${String(revision.number).padStart(2, '0')}`;
    for (const output of revision.outputs) {
      if (!relativeName(output?.path)) continue;
      const content = await contentFor(output);
      const subject = content && typeof content.title === 'string' ? content.title.trim() : '';
      const variant = output.visualRegeneration?.variant;
      const edition =
        variant === 1
          ? 'Editorial'
          : variant === 2
            ? 'Studio'
            : output.role === 'video'
              ? 'Original'
              : output.role === 'video-raw'
                ? 'Raw video'
                : output.role === 'captions'
                  ? 'Captions'
                  : undefined;
      const voice = output.voice?.voiceName ?? output.voice?.profileId;
      const tags = [revisionName, edition, revision.status, voice, content && content.audience].filter(
        (tag): tag is string => Boolean(tag) && typeof tag === 'string'
      );
      labels.set(`${directory}/${output.path}`, {
        digest: output.digest,
        tags,
        title: [subject, revisionName, edition].filter(Boolean).join(' · '),
        detail: [
          voice,
          typeof output.durationSeconds === 'number' && `${Math.round(output.durationSeconds)} s`,
          revision.status
        ]
          .filter(Boolean)
          .join(' · ')
      });
    }
  }
  return labels;
}

export class ProjectLibraryService {
  private readonly files = new Map<string, FileGrant>();
  private readonly pdfCounts = new Map<string, { version: string; count: Promise<number> }>();
  private readonly workspace: string;
  constructor(workspace: string) {
    this.workspace = workspace;
  }

  /** Grant exactly one review artifact; never grant a directory or follow a link outside the selected project. */
  async narrativeFile(projectId: string, relative: string, viewBase: string) {
    if (!relativeName(relative) || !/^(?:release\/variants\/(?:classic|character|hybrid)\/|review\/)/.test(relative))
      throw new Error('invalid_narrative_artifact');
    const root = await physicalProject(this.workspace, projectId);
    if (!(await isProjectDirectory(root))) throw new Error('library_project_not_found');
    const absolute = await physicalFile(this.workspace, projectId, relative);
    const info = await stat(absolute);
    const kind = kindOf(relative);
    if (!info.isFile() || !kind) throw new Error('unsupported_narrative_artifact');
    const id = createHash('sha256')
      .update(JSON.stringify([projectId, relative]))
      .digest('hex');
    this.files.set(id, { projectId, relative, mediaType: kind[1], review: true });
    return {
      url: `${viewBase}/library/${id}/${encodeURIComponent(path.posix.basename(relative))}?v=${info.size}-${info.mtimeMs}`,
      mediaType: kind[1]
    };
  }

  async videoContextFile(projectId:string,relative:string,viewBase:string) {
    if(!relativeName(relative)||!/^intake\/video-context\/[a-f0-9]{64}\/(?:context\.json|card\.html|thumbnail\.png|frames\/frame-\d{4}\.png)$/.test(relative))throw new Error('invalid_video_context_artifact');
    const absolute=await physicalFile(this.workspace,projectId,relative),info=await stat(absolute),kind=kindOf(relative);
    if(!info.isFile()||!kind)throw new Error('unsupported_video_context_artifact');
    const id=createHash('sha256').update(JSON.stringify([projectId,relative])).digest('hex');
    this.files.set(id,{projectId,relative,mediaType:kind[1],review:true});
    return {url:`${viewBase}/library/${id}/${encodeURIComponent(path.posix.basename(relative))}?v=${info.size}-${info.mtimeMs}`,mediaType:kind[1]};
  }

  async list(projectId: string, viewBase: string): Promise<ProjectLibrary> {
    const root = await physicalProject(this.workspace, projectId);
    if (!(await isProjectDirectory(root))) throw new Error('library_project_not_found');
    const candidates = new Map<string, Candidate>();
    const nativePreviews=new Map<string,string[]>();
    const add = (relative: string, info: Omit<Candidate, 'relative'> = {}) => {
      if (relativeName(relative) && kindOf(relative) && !candidates.has(relative))
        candidates.set(relative, { relative, ...info });
    };
    const manifest = await optionalJson<{ outputs?: Output[] }>(
      this.workspace,
      projectId,
      'release/parity-manifest.json'
    );
    for (const output of Array.isArray(manifest?.outputs) ? manifest.outputs : []) {
      if (!relativeName(output?.path) || !output.path.startsWith('outputs/')) continue;
      // Remotion also ships a build tree. Its user-facing outputs are the final movie and mastered narration.
      if (
        output.path.startsWith('outputs/remotion/') &&
        !/^outputs\/remotion\/(?:dist\/[^/]+\.(?:mp4|webm|mov)|public\/assets\/(?:[^/]+\/)*audio\.(?:wav|mp3|m4a))$/i.test(
          output.path
        )
      )
        continue;
      add(`release/${output.path}`, { digest: output.digest });
    }
    const addFiles = async (directory: string, accept: (name: string) => boolean) => {
      for (const entry of await entries(this.workspace, projectId, directory)) {
        if (entry.isFile() && accept(entry.name)) add(directory ? `${directory}/${entry.name}` : entry.name);
      }
    };
    // Historical projects can ship standalone deliverables or a raw outputs directory without parity data.
    for (const directory of ['', 'release', 'release/outputs', 'outputs']) {
      await addFiles(directory, (name) => !/^readme\.md$/i.test(name));
    }
    const {readProjectVideoContexts}=await import('./video-context.ts');
    for(const context of (await readProjectVideoContexts(this.workspace,projectId)).contexts){
      add(context.artifacts.card,{title:`Video evidence · ${context.title}`,tags:['Research','Video context',context.coverage.status],detail:`${context.coverage.frameCount} sampled frames · ${context.coverage.ocrFrameCount} OCR observations · ${context.rights.usage}`});
      add(context.artifacts.manifest,{title:`Video provenance · ${context.title}`,tags:['Research','Video context','Provenance']});
    }
    if (await optionalJson(this.workspace, projectId, 'release/variant-parity.json')) {
      const { readNarrativeReview } = await import('../../../packages/core/src/narrative-workflow.ts');
      const review = await readNarrativeReview(root).catch(() => undefined);
      for (const variant of Array.isArray(review?.variants) ? review.variants : [])
        for (const [format, file] of Object.entries(variant.formats ?? {})) {
          if (!file || !relativeName(file.path) || !file.path.startsWith(`release/variants/${variant.id}/`)) continue;
          add(file.path, {
            digest: file.sha256,
            title: `${variant.id === 'classic' ? 'Classic A2SWE' : variant.id === 'character' ? 'Character Story' : 'Hybrid'} · ${format}`,
            tags: ['Narrative', variant.id],
            detail: `${variant.status}${variant.issue ? ` · ${variant.issue}` : ''}`
          });
        }
      add('review/index.html', { title: 'Three-variant narrative review bundle', tags: ['Narrative', 'Review'] });
      add('release/variant-parity.json', {
        title: 'Narrative variant parity and checksums',
        tags: ['Narrative', 'QC']
      });
      add('review/decisions.json', { title: 'Independent narrative review decisions', tags: ['Narrative', 'Review'] });
    }
    for (const extension of ['html', 'md', 'json'])
      add(`qc/bakeoff/report.${extension}`, {
        title: extension === 'html' ? 'Adversarial video bakeoff' : `Bakeoff evidence · ${extension.toUpperCase()}`,
        tags: ['QC', 'Bakeoff'],
        detail: 'Scored archived originals, pairwise diversity and rejection reasons'
      });
    // Audience variants are independent views of the same canonical facts, all visible from this project's Library.
    for (const profile of await entries(this.workspace, projectId, 'release/outputs/audience')) {
      if (!profile.isDirectory() || !relativeName(profile.name)) continue;
      const directory = `release/outputs/audience/${profile.name}`;
      const manifest = await optionalJson<{
        audience?: { label?: string };
        provenance?: { contentDigest?: string };
        files?: Array<{ name?: string; digest?: string }>;
      }>(this.workspace, projectId, `${directory}/manifest.json`);
      for (const file of manifest?.files ?? []) {
        if (!file.name || !relativeName(file.name) || file.name.includes('/')) continue;
        const view =
          file.name === 'present.html'
            ? 'Present slides'
            : file.name === 'wiki.html'
              ? 'Human wiki'
              : file.name === 'agentcard.json'
                ? 'Agent card'
                : file.name === 'wiki.md'
                  ? 'Wiki source'
                  : 'Generation handoff';
        add(`${directory}/${file.name}`, {
          digest: file.digest,
          title: `${view} · ${manifest?.audience?.label ?? profile.name}`,
          detail: `${manifest?.audience?.label ?? profile.name} · shared facts ${manifest?.provenance?.contentDigest?.slice(0, 12) ?? 'unknown'}`
        });
      }
    }
    const revisionLabels = await projectRevisionLabels(this.workspace, projectId);
    const {readNativeProductionRuns}=await import('./native-production-library.ts');
    for(const native of await readNativeProductionRuns(this.workspace,projectId)){
      for(const file of native.files){
        const name=path.posix.basename(file.relative),label=name==='movie.mp4'?'Movie':name==='deck.json'?'AdaptiveDeck':name==='captions.vtt'?'Measured captions':name==='manifest.json'?'Production receipt':name;
        add(file.relative,{digest:file.sha256,title:`${native.title} · Native · ${label}`,tags:['Native production','Review',native.current?'Current canonical':'Archived canonical'],detail:'Native Windows canonical engine · separate editorial review required'});
        if(native.pages.length&&/\.(?:pptx|docx|pdf)$/.test(name))nativePreviews.set(file.relative,native.pages.map(page=>page.relative));
      }
    }
    for (const [relative, label] of revisionLabels) add(relative, label);
    for (const folder of await entries(this.workspace, projectId, 'renders')) {
      if (!folder.isDirectory() || !relativeName(folder.name)) continue;
      const directory = `renders/${folder.name}`;
      await addFiles(directory, (name) => Boolean(kindOf(name)));
    }
    for (const episode of await entries(this.workspace, projectId, 'episodes')) {
      if (episode.isDirectory() && relativeName(episode.name))
        await addFiles(`episodes/${episode.name}`, (name) => Boolean(kindOf(name)));
    }
    const proof = await optionalJson<OfficeProof>(this.workspace, projectId, 'qc/native-office/native-render.json');
    const items: ProjectLibraryItem[] = [];
    const mediaDigests = new Map<string, ProjectLibraryItem>();
    const mediaSizes = new Set<string>();
    const active = new Set<string>();
    const urlFor = (relative: string, mediaType: string, version: string) => {
      const id = createHash('sha256')
        .update(JSON.stringify([projectId, relative]))
        .digest('hex');
      active.add(id);
      this.files.set(id, { projectId, relative, mediaType });
      return `${viewBase}/library/${id}/${encodeURIComponent(path.posix.basename(relative))}?v=${encodeURIComponent(version)}`;
    };
    for (const candidate of candidates.values()) {
      const { relative, digest, detail } = candidate;
      const physical = await physicalFile(this.workspace, projectId, relative).catch(() => undefined);
      const info = physical && (await stat(physical).catch(() => undefined));
      if (!physical || !info || !info.isFile() || !info.size) continue;
      const [format, mediaType, previewType] = kindOf(relative)!;
      const sizeKey = `${format}-${info.size}`;
      const media = ['video', 'audio', 'captions'].includes(format);
      // Old revisions sometimes have an extra alias of the named render without a receipt entry.
      const fileDigest = digest ?? (media && mediaSizes.has(sizeKey) ? await sha256File(physical) : undefined);
      const dedupKey =
        media && fileDigest && /^[\da-f]{64}$/i.test(fileDigest) ? `${sizeKey}-${fileDigest}${relative.startsWith('qc/native-production/')?'-'+relative:''}` : undefined;
      const existing = dedupKey && mediaDigests.get(dedupKey);
      if (existing) {
        if (candidate.title && !existing.tags)
          Object.assign(existing, { title: candidate.title, tags: candidate.tags, detail });
        continue;
      }
      const url = urlFor(relative, mediaType, `${info.size}-${info.mtimeMs}`);
      const item: ProjectLibraryItem = {
        path: `projects/${projectId}/${relative}`,
        title: candidate.title ?? path.posix.basename(relative),
        format,
        mediaType,
        ...(candidate.tags ? { tags: candidate.tags } : {}),
        byteSize: info.size,
        modifiedAt: info.mtime.toISOString(),
        url: `${url}&download=1`,
        ...(previewType ? { previewType, previewUrl: url } : {}),
        ...(detail ? { detail } : {})
      };
      const nativePages=nativePreviews.get(relative);
      if(nativePages?.length){
        item.previewPages=await Promise.all(nativePages.map(async page=>{const pageInfo=await stat(await physicalFile(this.workspace,projectId,page));return urlFor(page,'image/png',`${pageInfo.size}-${pageInfo.mtimeMs}`);}));
        item.previewType='image';item.previewUrl=item.previewPages[0];item.detail=`${nativePages.length} native pages · review required`;
      }
      if (relative === 'release/outputs/deck.pptx' || relative === 'release/outputs/document.docx') {
        const isDeck = format === 'pptx';
        const proofDigest = isDeck ? proof?.pptx?.sha256 : proof?.docx?.sha256;
        const count = isDeck ? proof?.pptx?.slides : proof?.docx?.pages;
        if (proofDigest && typeof count === 'number' && Number.isSafeInteger(count) && count > 0 && (await sha256File(physical)) === proofDigest) {
          const dir = isDeck ? 'qc/native-office/slides' : 'qc/native-office/pages';
          const pattern = isDeck ? /^slide(\d+)\.png$/i : /^word-(\d+)\.png$/i;
          const numbered = new Map<number,string>();
          let duplicate = false;
          for (const file of await entries(this.workspace, projectId, dir)) {
            const match = file.isFile() && pattern.exec(file.name);
            const number = match ? Number(match[1]) : 0;
            // Extra pages from an older export do not belong to this receipt.
            if (!Number.isSafeInteger(number) || number < 1 || number > count) continue;
            if (numbered.has(number)) duplicate = true;
            numbered.set(number,file.name);
          }
          item.detail = `${count} ${isDeck ? (count === 1 ? 'slide' : 'slides') : count === 1 ? 'page' : 'pages'}`;
          if (!duplicate && numbered.size === count) {
            item.previewPages = await Promise.all(
              Array.from({length:count}, (_,index) => numbered.get(index+1)!).map(async (name) => {
                const page = `${dir}/${name}`;
                const pageInfo = await stat(await physicalFile(this.workspace, projectId, page));
                return urlFor(page, 'image/png', `${pageInfo.size}-${pageInfo.mtimeMs}`);
              })
            );
            item.previewType = 'image';
            item.previewUrl = item.previewPages[0];
          }
        }
      }
      if (format === 'adaptiveDeck') {
        const deck = await optionalJson<{ slides?: Array<{ title?: string; body?: unknown }> }>(
          this.workspace,
          projectId,
          relative
        );
        if (Array.isArray(deck?.slides)) {
          item.slides = deck.slides.map((slide) => ({
            title: typeof slide?.title === 'string' ? slide.title : '',
            text: tileText(slide?.body)
          }));
          item.detail = `${item.slides.length} ${item.slides.length === 1 ? 'slide' : 'slides'}`;
        }
      }
      if (format === 'pdf' && !item.previewPages && path.isAbsolute(pdfPython)) {
        const version = `${info.size}-${info.mtimeMs}`;
        let cached = this.pdfCounts.get(physical);
        if (!cached || cached.version !== version) {
          const count = run(pdfPython, ['-I', '-c', readPdf, physical], { timeout: 15000, windowsHide: true })
            .then((result) => Number(result.stdout.trim()))
            .catch(() => 0);
          this.pdfCounts.set(physical, (cached = { version, count }));
        }
        const count = await cached.count;
        if (Number.isSafeInteger(count) && count > 0) {
          item.previewPages = Array.from({ length: count }, (_, i) => `${url}&page=${i + 1}`);
          item.previewUrl = item.previewPages[0];
          item.previewType = 'image';
          item.detail = `${count} ${count === 1 ? 'page' : 'pages'}`;
        }
      }
      if (media) mediaSizes.add(sizeKey);
      if (dedupKey) mediaDigests.set(dedupKey, item);
      items.push(item);
    }
    for (const [id, grant] of this.files)
      if (grant.projectId === projectId && !active.has(id) && !grant.review) this.files.delete(id);
    return { projectId, items };
  }

  async resolve(id: string, name: string) {
    const file = this.files.get(id);
    if (!file || !relativeName(name)) throw new Error('library_file_not_found');
    if (name === path.posix.basename(file.relative)) {
      return {
        absolute: await physicalFile(this.workspace, file.projectId, file.relative),
        mediaType: file.mediaType,
        ...(file.relative === 'review/index.html' ? { narrativeReviewProject: file.projectId } : {})
      };
    }
    // Cross-links in generated wikis may open another already-inventoried file in the same view directory.
    const sibling = path.posix.join(path.posix.dirname(file.relative), name);
    const siblingGrant = [...this.files.values()].find(
      (grant) => grant.projectId === file.projectId && grant.relative === sibling
    );
    if (file.mediaType.startsWith('text/html') && siblingGrant) {
      return {
        absolute: await physicalFile(this.workspace, file.projectId, sibling),
        mediaType: siblingGrant.mediaType
      };
    }
    // HTML can use adjacent non-executable design assets. Other deliverables expose only their registered original.
    const assetTypes: Record<string, string> = {
      '.css': 'text/css',
      '.svg': 'image/svg+xml',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2'
    };
    const kind = kindOf(name);
    const type = assetTypes[path.posix.extname(name).toLowerCase()] ?? (kind?.[2] === 'image' ? kind[1] : undefined);
    if (!file.mediaType.startsWith('text/html') || !type) throw new Error('library_file_not_found');
    return {
      absolute: await physicalFile(
        this.workspace,
        file.projectId,
        path.posix.join(path.posix.dirname(file.relative), name)
      ),
      mediaType: type
    };
  }

  async pdfPage(absolute: string, page: number) {
    const cached = this.pdfCounts.get(absolute);
    if (!cached || !Number.isSafeInteger(page) || page < 1 || page > (await cached.count))
      throw new Error('library_page_not_found');
    const result = await run(pdfPython, ['-I', '-c', readPdf, absolute, String(page)], {
      windowsHide: true,
      timeout: 20000,
      encoding: 'buffer',
      maxBuffer: 10 * 1024 * 1024
    });
    return result.stdout;
  }

  async open(projectId: string, repoPath: string, viewBase: string) {
    const inventory = await this.list(projectId, viewBase);
    if (!inventory.items.some((item) => item.path === repoPath)) throw new Error('file_not_in_project_library');
    const absolute = await physicalFile(this.workspace, projectId, repoPath.slice(`projects/${projectId}/`.length));
    if (process.platform === 'win32') {
      const script =
        '$ErrorActionPreference = "Stop"; $start = New-Object System.Diagnostics.ProcessStartInfo; $start.FileName = $env:A2SWE_LIBRARY_DOCUMENT; $start.UseShellExecute = $true; [void][System.Diagnostics.Process]::Start($start)';
      await run('powershell.exe', ['-NoLogo', '-NonInteractive', '-NoProfile', '-Command', script], {
        env: { ...process.env, A2SWE_LIBRARY_DOCUMENT: absolute },
        windowsHide: true,
        timeout: 30000
      });
    } else await run(process.platform === 'darwin' ? 'open' : 'xdg-open', [absolute], { timeout: 30000 });
    return { opened: true };
  }
}

function tileText(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(tileText);
  if (!value || typeof value !== 'object') return [];
  const tile = value as { type?: string; text?: unknown; items?: unknown; columns?: unknown; body?: unknown };
  if (typeof tile.text === 'string') return [tile.text];
  return [tile.items, tile.columns, tile.body].flatMap(tileText);
}
