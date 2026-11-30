import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import sharp from 'sharp';
import {probeMedia} from '../packages/core/src/media-analysis.ts';
import {validate} from '../packages/core/src/contracts.ts';
import {resolveGenerationSpec, verifyDemoClips} from '../packages/core/src/bob-narrative.ts';
import {digest} from '../packages/core/src/canonical.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {values} = parseArgs({options: {'media-reuse-authorized': {type: 'boolean', default: false}}});
if (!values['media-reuse-authorized']) throw new Error('Import requires --media-reuse-authorized and permission to reuse Microsoft media.');
const pack = JSON.parse(await readFile(path.join(root, 'library', 'assets', 'knowledge', 'progressive-claims-ignite.json'), 'utf8'));
const project = path.join(root, 'projects', pack.projectId);
const target = path.join(project, 'intake', 'ignite-2026');
const assetDirectory = path.join(target, 'assets');
await mkdir(assetDirectory, {recursive: true});
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const allowedHosts = new Set(['www.microsoft.com', 'cdn-dynmedia-1.microsoft.com']);
async function response(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname)) throw new Error('Unapproved publisher media URL.');
  const result = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(180000)});
  if (!result.ok) throw new Error(`Publisher returned ${result.status}: ${url}`);
  return result;
}
const article = await (await response(pack.sourceUrl)).text();
const articleStart = article.indexOf('<article');
const articleEnd = article.indexOf('</article>', articleStart);
if (articleStart < 0 || articleEnd < 0) throw new Error('Article body was not found.');
const body = article.slice(articleStart, articleEnd);
const players = [...body.matchAll(/let options = (\{[^\n]+\});/g)].map(match => JSON.parse(match[1]));
if (players.length !== 2) throw new Error('Publisher player inventory changed; inspect it before importing.');
for (const section of pack.sections) {
  if (!body.includes(`id="${section.sourceAnchor}"`)) throw new Error(`Source section missing: ${section.sourceAnchor}`);
}
let previous;
try { previous = JSON.parse(await readFile(path.join(target, 'manifest.json'), 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const importedAt = new Date().toISOString();
const files = [];
async function download(id, url, filename, use) {
  const destination = path.join(assetDirectory, filename);
  const previousFile = previous?.files.find(file => file.id === id && file.sourceUrl === url);
  let bytes, mediaType;
  if (previousFile) {
    bytes = await readFile(destination);
    if (hash(bytes) !== previousFile.sha256) throw new Error(`Imported source changed locally: ${filename}`);
    mediaType = previousFile.mediaType;
  } else {
    const result = await response(url);
    const limit = 100 * 1024 * 1024;
    const declared = Number(result.headers.get('content-length'));
    if (declared > limit) throw new Error(`Publisher asset exceeds import limit: ${id}`);
    const chunks = [];
    let length = 0;
    for await (const chunk of result.body) {
      length += chunk.length;
      if (length > limit) throw new Error(`Publisher asset exceeds import limit: ${id}`);
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
    if (!bytes.length || (declared && !result.headers.get('content-encoding') && declared !== bytes.length)) throw new Error(`Incomplete publisher asset: ${id}`);
    mediaType = result.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
    const temporary = destination + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, bytes, {flag: 'wx'});
    await rename(temporary, destination);
  }
  const entry = {id, sourceUrl: url, path: `intake/ignite-2026/assets/${filename}`, mediaType, byteSize: bytes.length, sha256: hash(bytes), attribution: 'Microsoft', use};
  files.push(entry);
  console.log(`${id}: ${entry.byteSize} bytes, SHA-256 ${entry.sha256}`);
  return entry;
}
const imageTags = [...body.matchAll(/<img\b[^>]*>/g)].map(match => match[0]);
const imageSources = imageTags.map(tag => tag.match(/\bsrc="([^"]+)"/)?.[1]).filter(Boolean);
const heroUrl = imageSources.find(url => url.includes('Copilot-Blog-Header_'));
const impactUrl = imageSources.find(url => url.includes('/image-15-'));
const portraitUrl = imageSources.find(url => url.includes('JSpataro-'));
const logoUrl = imageSources.find(url => url.endsWith('/copilot-logo.svg'));
if (!heroUrl || !impactUrl || !portraitUrl || !logoUrl) throw new Error('Publisher image inventory changed.');
const hero = await download('article-hero', heroUrl, 'article-hero.png', 'Publisher reference only; not Progressive branding.');
const impact = await download('customer-impact', impactUrl.replace('-1024x576.webp', '-2048x1152.webp'), 'customer-impact.webp', 'Reference gallery only; excluded from claims outcome and ROI scenes.');
await download('author-portrait', portraitUrl, 'jared-spataro.jpg', 'Author attribution only; not a claims character.');
await download('copilot-logo', logoUrl, 'copilot-logo.svg', 'Publisher attribution; not a Progressive logo.');
const portableImages = [];
for (const entry of [hero, impact]) {
  const filename = entry.id + '-portable.jpg';
  const bytes = await sharp(await readFile(path.join(project, entry.path))).resize({width: 960, withoutEnlargement: true}).jpeg({quality: 78}).toBuffer();
  await writeFile(path.join(assetDirectory, filename), bytes);
  portableImages.push({id: entry.id, path: `intake/ignite-2026/assets/${filename}`, mediaType: 'image/jpeg', sha256: hash(bytes), byteSize: bytes.length, derivedFrom: entry.sha256});
}
const videos = [];
const clips = [];
const assets = [];
for (const player of players) {
  const id = player.title.includes('workspaces') ? 'workspaces' : player.title.includes('finops') ? 'finops' : null;
  if (!id) throw new Error('Unrecognized publisher demonstration.');
  const source = player.sources.find(source => source.quality === 'HQ');
  if (!source || source.type !== 'video/mp4') throw new Error(`Highest-quality source missing: ${id}`);
  const file = await download(id, source.src, `${id}.mp4`, 'Authentic Microsoft product demonstration; not Progressive systems or data.');
  const poster = await download(id + '-poster', player.poster, `${id}-poster.jpg`, 'Publisher demonstration poster.');
  const captions = await download(id + '-captions', player.ccFiles[0].url, `${id}-captions.ttml`, 'Original publisher captions; retain original timing.');
  const supplementary = [];
  for (const item of player.downloadableFiles) {
    const extension = item.mediaType === 'transcript' ? 'txt' : 'mp3';
    supplementary.push(await download(id + '-' + item.mediaType, item.url, `${id}-${item.mediaType}.${extension}`, 'Original publisher accessibility resource.'));
  }
  const info = probeMedia(path.join(project, file.path));
  if (!info.video || info.video.width !== 1920 || info.video.height !== 1080) throw new Error(`Unexpected source dimensions: ${id}`);
  const captionText = await readFile(path.join(project, captions.path), 'utf8');
  if (!captionText.includes('<tt ')) throw new Error(`Unexpected publisher caption format: ${id}`);
  const captionTimes = [...captionText.matchAll(/\b(?:begin|end)="(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)"/g)]
    .map(match => Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]));
  const captionReview = {
    status: captionTimes.length && captionTimes.every(seconds => seconds <= info.durationSeconds) ? 'source-timing-in-range' : 'review',
    maxCueSeconds: captionTimes.length ? Math.max(...captionTimes) : null,
    note: captionTimes.length && captionTimes.every(seconds => seconds <= info.durationSeconds)
      ? 'Original publisher captions are retained, not retimed or attached to the muted excerpt. Use the visual transcript for the product actions.'
      : 'Publisher caption timing exceeds this video or is unrecognized. Original bytes are retained for provenance; do not attach these captions without correction. The full visual transcript is available below.'
  };
  const startSeconds = 6, endSeconds = 18;
  if (info.durationSeconds < endSeconds) throw new Error(`Source is too short for the selected excerpt: ${id}`);
  const filename = `${id}-excerpt.mp4`;
  const preview = path.join(assetDirectory, filename);
  const result = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-ss', String(startSeconds), '-i', path.join(project, file.path), '-t', String(endSeconds - startSeconds),
    '-an', '-vf', 'scale=960:-2,fps=25', '-c:v', 'libx264', '-preset', 'fast', '-b:v', '600k',
    '-maxrate', '750k', '-bufsize', '1500k', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', preview],
  {encoding: 'utf8', windowsHide: true, timeout: 180000});
  if (result.status !== 0) throw new Error(`Excerpt render failed: ${id}: ${result.stderr}`);
  const previewBytes = await readFile(preview);
  const previewProbe = probeMedia(preview);
  if (!previewProbe.video || Math.abs(previewProbe.durationSeconds - 12) > 0.1) throw new Error(`Excerpt timing mismatch: ${id}`);
  const posterFilename = `${id}-excerpt-poster.jpg`;
  const makePoster = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-ss', '6', '-i', preview, '-frames:v', '1', '-q:v', '3', path.join(assetDirectory, posterFilename)],
  {encoding: 'utf8', windowsHide: true, timeout: 30000});
  if (makePoster.status !== 0) throw new Error(`Excerpt poster render failed: ${id}: ${makePoster.stderr}`);
  const posterBytes = await readFile(path.join(assetDirectory, posterFilename));
  const excerpt = {path: `intake/ignite-2026/assets/${filename}`, sha256: hash(previewBytes), byteSize: previewBytes.length, mediaType: 'video/mp4', startSeconds, endSeconds, muted: true, sourceSha256: file.sha256,
    poster: {path: `intake/ignite-2026/assets/${posterFilename}`, sha256: hash(posterBytes), byteSize: posterBytes.length, mediaType: 'image/jpeg', sourceSeconds: 12}};
  videos.push({id, title: id === 'workspaces' ? 'Microsoft Workspaces demonstration' : 'Microsoft Agent 365 FinOps demonstration',
    fileId: file.id, posterId: poster.id, captionsId: captions.id, supplementaryIds: supplementary.map(file => file.id),
    sourceUrl: file.sourceUrl, durationSeconds: info.durationSeconds, excerpt,
    captionReview,
    transcript: await readFile(path.join(project, supplementary.find(file => file.id.endsWith('-transcript')).path), 'utf8'),
    renditions: player.sources});
  assets.push({assetId: id, kind: 'demo', path: file.path, sha256: file.sha256, rights: 'licensed', sourceUri: source.src, approval: 'review', distribution: 'public'});
  clips.push({clipId: `${id}-claims-reference`, sectionId: id, assetId: id, sourcePath: file.path, sourceSha256: file.sha256,
    sourceUri: source.src, sourceFps: info.video.fps, sourceFrameCount: info.video.frames ?? Math.round(info.durationSeconds * info.video.fps),
    inFrame: Math.round(startSeconds * info.video.fps), outFrame: Math.round(endSeconds * info.video.fps),
    playbackRate: 1, freezeHoldFrames: 0, cropKeyframes: [], callouts: [], evidenceRefs: [`ignite-${id}`],
    distribution: 'public', approval: 'review', authentic: true, sourceKind: 'recorded-demo'});
}
const features = pack.sections.flatMap(section => section.features.map(feature => ({...feature, sourceAnchor: section.sourceAnchor})));
const content = validate('ContentIR', {
  schemaVersion: '1.0.0', contentId: pack.id, domainDigest: hash(body), title: pack.title,
  audience: 'Human Progressive Insurance claims handlers, supervisors and approved pilot owners',
  decision: 'Review a bounded synthetic-data handoff-assistance pilot before approving integrations or consequential actions.',
  language: 'en', distribution: 'external', summary: pack.disclosure,
  claims: features.map(feature => ({claimId: feature.id, text: feature.scenario, evidenceIds: [`ignite-${feature.id}`]})),
  citations: features.map(feature => ({evidenceId: `ignite-${feature.id}`, sourceTitle: `${pack.publisher}: ${pack.sourceTitle} - proposed claims adaptation`,
    canonicalUrl: pack.sourceUrl + '#' + feature.sourceAnchor, retrievedAt: importedAt})),
  assets: [],
  sections: features.map(feature => ({sectionId: feature.id, title: feature.title, body: feature.videoNarration || feature.scenario,
    claimIds: [feature.id], assetIds: [], speakerNotes: `Proposed workflow, not deployment evidence. ${feature.availability} Human gate: ${feature.humanReview} Visual direction: ${feature.visual}`})),
  voice: {style: 'clear', narration: features.map(feature => feature.videoNarration || feature.scenario).join('\n\n'),
    profileId: 'am_michael', speed: 1, externalTransfer: false}
});
await verifyDemoClips(clips, content, assets, project);
const generationSpec = resolveGenerationSpec({narrativeVariants: {enabled: true, mode: 'all', durationTargetSeconds: 600, demoClips: clips, tone: 'neutral'}});
const manifest = {
  schemaVersion: '1.0.0', packId: pack.id, projectId: pack.projectId, importedAt,
  source: {url: pack.sourceUrl, title: pack.sourceTitle, publisher: pack.publisher, author: pack.author, publishedAt: pack.publishedAt, articleBodySha256: hash(body)},
  permission: pack.mediaPermission, editorialStatus: 'review', sectionCoverage: pack.sections.map(section => ({id: section.id, sourceAnchor: section.sourceAnchor, featureIds: section.features.map(feature => feature.id)})),
  selectionPolicy: 'Import each distinct in-article image and highest-quality video once; inventory responsive image sizes and all video renditions rather than duplicating equivalent encodings. Preserve original captions, transcripts and audio. No navigation or related-post assets.',
  responsiveImageUrls: [...new Set([...body.matchAll(/\bsrcset="([^"]+)"/g)].flatMap(match => match[1].split(',').map(item => item.trim().split(/\s+/)[0])))],
  files, portableImages, videos,
  videoPolicy: 'Bind demonstrations to their matching section and evidence. Preserve source chronology, label Microsoft footage, exclude customer metrics and author portraits from claims scenes, and require editorial review before release.'
};
await writeFile(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
await writeFile(path.join(target, 'video-draft.json'), JSON.stringify({schemaVersion: '1.0.0', status: 'review',
  canonicalContentUnchanged: true, disclosure: pack.disclosure, contentDigest: digest(content), content,
  generationSpec, assets, requiredReviews: ['Source and availability accuracy', 'Human decision ownership', 'Media reuse scope and attribution', 'Claims and privacy review before production use'],
  promotion: 'Draft inputs only. No canonical approval, release manifest or production deployment is created by this import.'}, null, 2) + '\n');
const totalBytes = files.reduce((total, file) => total + file.byteSize, 0);
console.log(`Imported ${files.length} attributed source files (${totalBytes} bytes), ${features.length} proposed workflow sections and ${videos.length} verified video excerpts.`);
