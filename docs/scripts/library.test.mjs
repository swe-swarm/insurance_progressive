import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {parseAnnotations, validateAnnotation} from '../src/components/library/feedback.ts';
import {agentOutcome, flipcardProblems, makeFlipcard, parseReviews, reviewExtension, schemaUrl} from '../src/components/library/flipcards.mjs';

const docs = fileURLToPath(new URL('../', import.meta.url));
const root = path.resolve(docs, '..');
const catalog = JSON.parse(readFileSync(path.join(docs, 'src', 'data', 'library.json'), 'utf8'));
const videos = catalog.projects.flatMap((project) => project.revisions);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const walk = (dir) => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(file) : [file];
});
const subjects = [{id: 'copilot/v1.mp4', digest: 'a'.repeat(64), duration: 30, fps: 30},
  {id: 'copilot/v2.mp4', digest: 'b'.repeat(64), duration: 30, fps: 30}];
const sample = () => ({schemaVersion: 1, id: 'review-1', createdAt: '2026-09-21T18:00:00Z',
  subject: {id: subjects[0].id, digest: subjects[0].digest, fromSeconds: 0, toSeconds: 30},
  comparison: null, tags: ['readability'], rating: 3, comment: 'Title is readable.',
  status: 'unadjudicated', origin: 'browser-local-human-feedback'});

test('every repository project appears and local projects stay out of the public catalog', () => {
  const isProject = (name) => ['canonical', 'agent', 'renders', 'release'].some((part) => existsSync(path.join(root, 'projects', name, part)));
  const tracked = spawnSync('git', ['ls-files', '-z', '--', 'projects/'], {cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});
  const published = tracked.status === 0 ? new Set(tracked.stdout.split('\0').map((file) => file.split('/')[1])) : new Set([
    ...Object.keys(JSON.parse(readFileSync(path.join(docs, 'catalog/projects.json'), 'utf8'))),
    ...Object.keys(JSON.parse(readFileSync(path.join(docs, 'catalog/media.json'), 'utf8'))).map((file) => file.split('/')[1])
  ]);
  const projects = readdirSync(path.join(root, 'projects'), {withFileTypes: true}).filter((p) => p.isDirectory() && published.has(p.name) && isProject(p.name)).map((p) => p.name).sort();
  assert.deepEqual(catalog.projects.map((p) => p.id).sort(), projects);
  for (const project of catalog.projects) {
    assert.equal(project.state, project.revisions.length ? 'Generated' : 'Not rendered');
    if (!project.revisions.length) assert.ok(project.note);
    assert.ok(project.evidence.every((p) => existsSync(path.join(root, p))));
  }
});
test('every committed generated video is indexed and revision manifests are a subset', () => {
  const manifests = catalog.projects.flatMap((p) => {
    const dir = path.join(root, 'projects', p.id, 'renders');
    return existsSync(dir) ? readdirSync(dir, {withFileTypes: true}).filter((entry) => entry.isDirectory() && existsSync(path.join(dir, entry.name, 'revision.json')))
      .map((entry) => ({project: p.id, folder: entry.name, manifest: JSON.parse(readFileSync(path.join(dir, entry.name, 'revision.json'), 'utf8'))})) : [];
  });
  const revisionSources = manifests.flatMap(({project, folder, manifest}) => manifest.outputs.filter((output) => output.role === 'video')
    .map((output) => `projects/${project}/renders/${folder}/${output.path}`));
  if (catalog.projects.length) assert.ok(videos.length > 0);
  else {
    assert.equal(videos.length, 0, 'a source distribution with no public projects must publish no movies');
    assert.equal(manifests.length, 0);
  }
  const trackedMedia = spawnSync('git', ['ls-files', '-z', '--', 'projects/'], {cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024})
    .stdout.split('\0').filter((file) => /\.(mp4|webm|mov|m4v)$/i.test(file) && !/(^|\/)(intake|source|footage|incoming)\//.test(file)
      && !/\/video-context\/[^/]+\/source\.mp4$/.test(file) && !/\/qc\/continuous-rehearsals\/[^/]+\/source\//.test(file));
  assert.deepEqual(videos.map((v) => v.source).sort(), trackedMedia.sort());
  assert.ok(revisionSources.every((source) => videos.some((video) => video.source === source)));
  for (const project of catalog.projects) {
    if (project.revisions.length) assert.ok(project.revisions.some((video) => video.movie));
  }
  assert.equal(new Set(videos.map((v) => v.id)).size, videos.length);
  for (const video of videos) {
    const source = readFileSync(path.join(root, video.source));
    assert.equal(sha(source), video.digest);
    assert.match(video.movie, /^https:\/\/media\.githubusercontent\.com\/media\/swe-swarm\/insurance_progressive\/refs\/heads\/main\//);
    assert.equal(source.length, video.bytes);
    assert.ok(video.duration > 0 && video.fps > 0 && video.width > 0 && video.height > 0);
    assert.ok(existsSync(path.join(docs, 'static', video.poster)));
    assert.notEqual(video.state, 'approved');
    if (video.qc) {
      const report = JSON.parse(readFileSync(path.join(root, video.qc), 'utf8'));
      assert.equal(report.input?.sha256 ?? report.movieSha256, video.digest);
    }
    if (video.captions) assert.match(video.captions, /^https:\/\/raw\.githubusercontent\.com\/swe-swarm\/insurance_progressive\/main\/.+\.vtt$/);
  }
});

test('Flipcard v0.1 manifests include evidence and exact media identity without private reviews', () => {
  for (const project of catalog.projects) {
    const video = project.revisions[0];
    const manifest = makeFlipcard(project, video, {movie: video?.movie, poster: video?.poster, source: video?.source});
    assert.equal(manifest.$schema, schemaUrl);
    assert.equal(manifest.version, '0.1');
    assert.equal(manifest.id, video?.id ?? project.id);
    assert.equal(manifest.metadata.mediaDigest, video?.digest ?? null);
    assert.equal(manifest.metadata.localFeedbackIncluded, false);
    assert.deepEqual(manifest.design.back.tabs.map((tab) => tab.id), ['overview', 'evidence', 'ranking', 'comments', 'schema']);
    assert.deepEqual(flipcardProblems(manifest), []);
    if (!video) continue;
    const reviewed = makeFlipcard(project, video, {movie: video.movie}, {rating: 8, comment: 'Clear pacing.', submission: null});
    assert.deepEqual(flipcardProblems(reviewed), [], 'review data must stay inside metadata because v0.1 rejects extra top-level fields');
    assert.equal(reviewed.metadata[reviewExtension].rating, 8);
  }
});
test('version 1 thumbs reviews migrate onto the 1-10 rating scale and issue links are recognised', () => {
  const key = JSON.stringify(['copilot/v1.mp4', 'a'.repeat(64)]);
  const migrated = parseReviews(JSON.stringify({version: 1, reviews: {[key]: {vote: 1, comment: 'Good'}}}));
  assert.deepEqual({...migrated[key]}, {rating: 8, comment: 'Good', submission: null, legacyVote: 1});
  assert.equal(parseReviews(JSON.stringify({version: 1, reviews: {[key]: {vote: -1, comment: ''}}}))[key].rating, 3);
  assert.throws(() => parseReviews(JSON.stringify({version: 2, reviews: {[key]: {rating: 11, comment: ''}}})), /Invalid/);
  assert.deepEqual(agentOutcome([{type: 'message', text: 'Filed https://github.com/swe-swarm/insurance_progressive/issues/42'}]),
    {issueUrl: 'https://github.com/swe-swarm/insurance_progressive/issues/42', issueNumber: 42, reply: 'Filed https://github.com/swe-swarm/insurance_progressive/issues/42'});
  assert.equal(agentOutcome([{type: 'message', text: 'Thanks'}]).issueUrl, null);
});

test('revision library defaults to all 61 recorded renders', () => {
  const page = readFileSync(path.join(docs, 'src', 'pages', 'video-library.tsx'), 'utf8');
  const staticPage = readFileSync(path.join(docs, 'video-library', 'index.html'), 'utf8');
  assert.match(page, /useState\(true\)/);
  assert.match(staticPage, /id="all" type="checkbox" checked/);
  const videos = catalog.projects.flatMap((project) => project.revisions);
  assert.equal(videos.length, 61);
  assert.ok(videos.some((video) => video.source.includes('copilot-studio-workflows-441630b6c9/review/candidates/node-builder/film.mp4')));
  assert.ok(videos.some((video) => video.source.includes('copilot-studio-workflows-441630b6c9/review/candidates/node-builder-live/film.mp4')));
});
test('all skills, including nested Office skills, have source-backed template entries', () => {
  const entries = walk(path.join(root, 'library', 'skills')).filter((f) => /^skill\.md$/i.test(path.basename(f)));
  const actual = catalog.templates.filter((t) => t.category === 'Skills').map((t) => t.source).sort();
  assert.deepEqual(actual, entries.map((f) => path.relative(root, f).split(path.sep).join('/')).sort());
  assert.equal(new Set(catalog.templates.map((t) => t.id)).size, catalog.templates.length);
  for (const entry of catalog.templates) assert.equal(sha(readFileSync(path.join(root, entry.source))), entry.digest);
  for (const category of ['Agents', 'Graphics', 'Layouts', 'Projects', 'Skills', 'Plugins', ...(catalog.projects.length ? ['Storylines'] : [])]) {
    assert.ok(catalog.templates.some((t) => t.category === category), `Missing category: ${category}`);
  }
  if (!catalog.projects.length) assert.equal(catalog.templates.filter((entry) => entry.source.startsWith('projects/')).length, 0,
    'empty source archives must not retain project-derived catalog entries');
});
test('feedback round-trip remains local and unadjudicated', () => {
  const record = sample();
  validateAnnotation(record, subjects);
  assert.deepEqual(parseAnnotations(JSON.stringify([record]), subjects), [record]);
  assert.deepEqual(parseAnnotations(null, subjects), []);
});
test('feedback rejects invalid ranges, tags, ratings, and artifact drift', () => {
  for (const range of [[-1, 5], [10, 10], [10, 9], [0, 31], [NaN, 10]]) {
    const record = sample();
    [record.subject.fromSeconds, record.subject.toSeconds] = range;
    assert.throws(() => validateAnnotation(record, subjects), /Time range/);
  }
  for (const tags of [[], ['unknown'], ['pacing', 'pacing']]) assert.throws(() => validateAnnotation({...sample(), tags}, subjects), /tag/);
  for (const rating of [0, 6, 1.5, NaN]) assert.throws(() => validateAnnotation({...sample(), rating}, subjects), /Rating/);
  const changed = sample(); changed.subject.digest = 'c'.repeat(64);
  assert.throws(() => validateAnnotation(changed, subjects), /missing or changed movie/);
});
test('pairwise feedback requires two distinct known artifacts', () => {
  const record = {...sample(), comparison: {id: subjects[1].id, digest: subjects[1].digest, preference: 'comparison'}};
  validateAnnotation(record, subjects);
  assert.throws(() => validateAnnotation({...record, comparison: {id: subjects[0].id, digest: subjects[0].digest, preference: 'tie'}}, subjects), /different/);
  assert.throws(() => validateAnnotation({...record, comparison: {...record.comparison, preference: 'approved'}}, subjects), /preference/);
});
test('corrupt storage and duplicate IDs are surfaced rather than overwritten', () => {
  assert.throws(() => parseAnnotations('{broken', subjects));
  assert.throws(() => parseAnnotations('{}', subjects), /not an array/);
  assert.throws(() => parseAnnotations(JSON.stringify([sample(), sample()]), subjects), /duplicate/);
  assert.throws(() => validateAnnotation({...sample(), status: 'approved'}, subjects), /Invalid/);
});
