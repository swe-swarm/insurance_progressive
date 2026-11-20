import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { writeHighlightPlan, HighlightReviewError } from '../../packages/core/src/agentyankers-highlights.ts';
import { containsPhoneNumber, phoneRefusal, readWav, RECORDING_DISCLOSURE, reviewAgentYankersEpisode, writeFixtureEpisode, writeJson, writeWav } from '../../packages/core/src/agentyankers-review.ts';
import { MediaReviewService } from '../../library/integrations/copilot/media-review.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cli = path.join(repoRoot, 'packages', 'core', 'src', 'cli.ts');
// Repository-authored source fixtures travel with the curated framework archive;
// tests never require customer projects or archived recordings in projects/.
const fixtureSource = path.join(repoRoot, 'tests', 'fixtures', 'agentyankers');

async function tempEpisode(): Promise<{ root: string; episode: string; cleanup: () => Promise<void> }> {
  const root = await mkdtemp(path.join(tmpdir(), 'agentyankers-'));
  const episode = path.join(root, 'episode');
  await writeFixtureEpisode(episode);
  return { root, episode, cleanup: () => rm(root, { recursive: true, force: true }) };
}

function wavWithFormat(bits: number, dataLength: number, options: { format?: number; channels?: number; blockAlign?: number; fmtSize?: number } = {}): Buffer {
  const format = options.format ?? 1;
  const channels = options.channels ?? 1;
  const fmtSize = options.fmtSize ?? 16;
  const blockAlign = options.blockAlign ?? Math.max(1, channels * Math.floor(bits / 8));
  const fmt = Buffer.alloc(8 + fmtSize);
  fmt.write('fmt ', 0, 'ascii');
  fmt.writeUInt32LE(fmtSize, 4);
  if (fmtSize >= 16) {
    fmt.writeUInt16LE(format, 8);
    fmt.writeUInt16LE(channels, 10);
    fmt.writeUInt32LE(24_000, 12);
    fmt.writeUInt32LE(24_000 * blockAlign, 16);
    fmt.writeUInt16LE(blockAlign, 20);
    fmt.writeUInt16LE(bits, 22);
  }
  const data = Buffer.alloc(8 + dataLength);
  data.write('data', 0, 'ascii');
  data.writeUInt32LE(dataLength, 4);
  const body = Buffer.concat([fmt, data]);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WAVE', 8, 'ascii');
  return Buffer.concat([header, body]);
}

test('WAV reader accepts 16-bit PCM and 32-bit float and refuses an unvalidated bit depth', () => {
  const pcm = writeWav(Float64Array.from([0, 0.5, -0.5, 1]), 24_000);
  assert.equal(readWav(pcm).samples.length, 4);
  assert.ok(Math.abs(readWav(pcm).samples[1]! - 0.5) < 0.001);
  const floatData = Buffer.alloc(4);
  floatData.writeFloatLE(0.25, 0);
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'ascii');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(3, 8);
  fmt.writeUInt16LE(1, 10);
  fmt.writeUInt32LE(24_000, 12);
  fmt.writeUInt32LE(96_000, 16);
  fmt.writeUInt16LE(4, 20);
  fmt.writeUInt16LE(32, 22);
  const data = Buffer.concat([Buffer.from('data'), Buffer.alloc(4), floatData]);
  data.writeUInt32LE(4, 4);
  const body = Buffer.concat([fmt, data]);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WAVE', 8, 'ascii');
  assert.ok(Math.abs(readWav(Buffer.concat([header, body])).samples[0]! - 0.25) < 1e-6);
  for (const bytes of [
    wavWithFormat(0, 4),
    wavWithFormat(24, 6),
    wavWithFormat(12, 4),
    wavWithFormat(16, 3),
    wavWithFormat(16, 4, { fmtSize: 8 }),
    wavWithFormat(16, 2, { channels: 0 }),
    wavWithFormat(16, 2, { blockAlign: 1 })
  ]) assert.throws(() => readWav(bytes), /wav_header/);
});

test('fixture episode passes spectrogram, disclosure, publish consent, and chapter checks', async () => {
  const episode = await writeFixtureEpisode(path.join(await mkdtemp(path.join(tmpdir(), 'agentyankers-pass-')), 'episode'));
  const review = await reviewAgentYankersEpisode(episode);
  assert.equal(review.passed, true);
  assert.deepEqual(review.checks, { spectrogram: 'passed', disclosure: 'passed', publishConsent: 'passed', chapters: 'passed' });
  assert.equal(review.episodeId, 'ep-fixture-moonlight');
  assert.deepEqual(review.marks, [{ markId: 'mark-night-desk', consentId: 'cons-night-desk', scope: 'call_and_publish' }]);
  assert.ok((review.audio?.spectrogramFrames ?? 0) > 0);
  assert.ok((review.audio?.durationSeconds ?? 0) >= 0.5);
  assert.equal(review.audio?.sampleRate, 24000);
  const notes = await readFile(path.join(episode, 'show_notes.md'), 'utf8');
  assert.ok(notes.includes(RECORDING_DISCLOSURE));
  assert.equal(notes.includes('agent:fixture-night-desk'), false);
  assert.equal(containsPhoneNumber(notes), false);
});

test('phone numbers are refused without echoing the matched text', async () => {
  const { episode, cleanup } = await tempEpisode();
  try {
    const planted = '555-010-0199';
    const notes = await readFile(path.join(episode, 'show_notes.md'), 'utf8');
    await writeFile(path.join(episode, 'show_notes.md'), `${notes}\nFixture rejected contact ${planted}\n`);
    const review = await reviewAgentYankersEpisode(episode);
    assert.equal(review.passed, false);
    const finding = review.findings.find((item) => item.code === 'phone_number_forbidden');
    assert.ok(finding);
    assert.equal(finding?.message.includes(planted), false);
    assert.equal(JSON.stringify(review).includes(planted), false);
    assert.equal(phoneRefusal('show_notes.md').message.includes(planted), false);
  } finally { await cleanup(); }
});

test('call-only and missing disclosure fail closed', async () => {
  const { episode, cleanup } = await tempEpisode();
  try {
    const notes = JSON.parse(await readFile(path.join(episode, 'show_notes.json'), 'utf8')) as { marks: Array<Record<string, string>> };
    notes.marks = [{ mark_id: 'mark-glen-accounting', display_name: 'Glen from Accounting', kind: 'person', consent_id: 'cons-glen-accounting' }];
    await writeJson(path.join(episode, 'show_notes.json'), notes);
    const sessions = JSON.parse(await readFile(path.join(episode, 'sessions.json'), 'utf8')) as { sessions: Array<Record<string, unknown>> };
    sessions.sessions = [{
      session_id: 'call-glen-accounting',
      mark_id: 'mark-glen-accounting',
      status: 'recorded',
      disclosure_played: true,
      disclosure_text: RECORDING_DISCLOSURE,
      consent_snapshot: { opted_in: true, consent_id: 'cons-glen-accounting', scope: 'call', disclosure_accepted: true }
    }];
    await writeJson(path.join(episode, 'sessions.json'), sessions);
    const consent = await reviewAgentYankersEpisode(episode);
    assert.equal(consent.passed, false);
    assert.ok(consent.findings.some((finding) => finding.code === 'consent_scope'));

    const { episode: second, cleanup: cleanupSecond } = await tempEpisode();
    try {
      const rundown = JSON.parse(await readFile(path.join(second, 'rundown.json'), 'utf8')) as { disclosure_text: string; segments: Array<Record<string, unknown>> };
      rundown.disclosure_text = 'A different disclosure.';
      for (const segment of rundown.segments) if (segment.kind === 'disclosure') segment.text = rundown.disclosure_text;
      await writeJson(path.join(second, 'rundown.json'), rundown);
      const disclosure = await reviewAgentYankersEpisode(second);
      assert.equal(disclosure.checks.disclosure, 'failed');
    } finally { await cleanupSecond(); }
  } finally { await cleanup(); }
});

test('chapter drift and a silent wav fail the episode', async () => {
  const { episode, cleanup } = await tempEpisode();
  try {
    const chapters = JSON.parse(await readFile(path.join(episode, 'chapters.json'), 'utf8')) as Array<{ title: string }>;
    chapters[0]!.title = 'Unlisted chapter';
    await writeJson(path.join(episode, 'chapters.json'), chapters);
    const drifted = await reviewAgentYankersEpisode(episode);
    assert.ok(drifted.findings.some((finding) => finding.code === 'chapter_mismatch'));
  } finally { await cleanup(); }

  const silent = await tempEpisode();
  try {
    const wav = await readFile(path.join(silent.episode, 'episode.wav'));
    wav.fill(0, 44);
    await writeFile(path.join(silent.episode, 'episode.wav'), wav);
    const review = await reviewAgentYankersEpisode(silent.episode);
    assert.equal(review.checks.spectrogram, 'failed');
    assert.ok(review.findings.some((finding) => finding.code === 'spectrogram_gate'));
  } finally { await silent.cleanup(); }
});

test('highlight plan keeps the disclosure and refuses a failed review', async () => {
  const { episode, root, cleanup } = await tempEpisode();
  try {
    const plan = await writeHighlightPlan(episode, path.join(root, 'highlights'), { repoRoot });
    assert.equal(plan.compositionId, 'AgentYankersHighlight');
    assert.equal(plan.disclosure, RECORDING_DISCLOSURE);
    assert.equal(plan.clips.length, 1);
    assert.equal(plan.clips[0]?.id, 'clip-night-desk');
    assert.equal(plan.clips[0]?.bars.length, 48);
    assert.ok(plan.durationInFrames >= 30);
    assert.equal(JSON.stringify(plan).includes('agent:fixture-night-desk'), false);
    const composition = await readFile(path.join(fixtureSource, 'remotion', 'src', 'index.tsx'), 'utf8');
    assert.ok(composition.includes('AgentYankersHighlight'));
    assert.ok(composition.includes(RECORDING_DISCLOSURE));
    const notes = await readFile(path.join(episode, 'show_notes.json'), 'utf8');
    await writeFile(path.join(episode, 'show_notes.json'), notes.replace(RECORDING_DISCLOSURE, 'replaced disclosure'));
    await assert.rejects(() => writeHighlightPlan(episode, path.join(root, 'blocked'), { repoRoot }), HighlightReviewError);
  } finally { await cleanup(); }
});

test('media review attaches episode findings and the disclosure cue', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'agentyankers-review-'));
  const episode = path.join(workspace, 'projects', 'agentyankers', 'episodes', 'ep-fixture-moonlight');
  await writeFixtureEpisode(episode);
  const service = new MediaReviewService(workspace);
  try {
    const opened = await service.open({ path: 'projects/agentyankers/episodes/ep-fixture-moonlight/episode.wav', kind: 'audio' });
    assert.equal(opened.state.analysis?.findings.some((finding) => finding.code === 'episode_review_passed'), true);
    assert.equal(opened.state.analysis?.findings.some((finding) => finding.severity === 'error'), false);
    assert.equal(opened.state.qc.receipts[0]?.kind, 'agentyankers-episode');
    assert.equal(opened.state.qc.receipts[0]?.summary, 'passed');
    assert.ok(opened.state.tracks.subtitleCues?.some((cue) => cue.text === RECORDING_DISCLOSURE));
  } finally {
    await service.close();
    await rm(workspace, { recursive: true, force: true });
  }
});

test('CLI review and highlight commands agree on the fixture episode', async () => {
  const {episode:fixture,cleanup}=await tempEpisode();
  try{
  const review = spawnSync(process.execPath, [cli, 'agentyankers-review', '--root', fixture], { encoding: 'utf8' });
  assert.equal(review.status, 0, review.stderr);
  const report = JSON.parse(review.stdout) as { passed: boolean; episodeId: string };
  assert.equal(report.passed, true);
  assert.equal(report.episodeId, 'ep-fixture-moonlight');
  const out = await mkdtemp(path.join(tmpdir(), 'agentyankers-highlights-'));
  try {
    const highlights = spawnSync(process.execPath, [cli, 'agentyankers-highlights', '--root', fixture, '--out', out], { encoding: 'utf8' });
    assert.equal(highlights.status, 0, highlights.stderr);
    assert.equal(JSON.parse(highlights.stdout).compositionId, 'AgentYankersHighlight');
  } finally { await rm(out, { recursive: true, force: true }); }
  }finally{await cleanup();}
});

test('project media and brand selections are isolated and list finished renders once', async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'a2swe-project-review-'));
  const checkout = path.join(fixture, 'checkout');
  const workspace = path.join(fixture, 'workspace');
  await mkdir(checkout);
  await symlink(checkout, workspace, process.platform === 'win32' ? 'junction' : 'dir');
  const service = new MediaReviewService(workspace);
  try {
    const north = path.join(workspace, 'projects', 'north');
    await mkdir(path.join(north, 'renders'), { recursive: true });
    await mkdir(path.join(north, 'release'), { recursive: true });
    await mkdir(path.join(north, 'brand'), { recursive: true });
    await mkdir(path.join(workspace, 'projects', 'south'), { recursive: true });
    const video = 'projects/north/renders/briefing.mp4';
    await writeFile(path.join(workspace, video), 'first video');
    await writeFile(path.join(north, 'release', 'copy.mp4'), 'first video');
    await writeFile(path.join(north, 'brand', 'wordmark.png'), 'project asset');
    await writeFile(path.join(workspace, 'projects', 'south', 'other.mp4'), 'second video');
    assert.deepEqual((await service.list('north')).items.filter(item => item.kind === 'video').map(item => item.path), [video]);
    await assert.rejects(service.open({ projectId: 'south', path: video }), /outside_selected_project/);
    assert.equal((await service.projectBrand('north')).assets[0]?.title, 'wordmark.png');
    assert.deepEqual((await service.projectBrand('south')).assets, []);
  } finally {
    await service.close();
    await rm(fixture, { recursive: true, force: true });
  }
});

test('producer script exits when the darbot-vllm dependency is absent and does not print env secrets', () => {
  const script = path.join(fixtureSource, 'scripts', 'produce_episode.py');
  const source = readFileSync(script, 'utf8');
  assert.equal(source.includes('LIVEKIT_API_SECRET'), true);
  assert.equal(/os\.environ\[.LIVEKIT_API_SECRET.\]/.test(source), false);
  const python = process.env.A2SWE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const run = spawnSync(python, [script, '--out', path.join(tmpdir(), 'agentyankers-missing')], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONPATH: '', LIVEKIT_API_SECRET: 'super-secret-value' }
  });
  if (run.status === 0) {
    assert.equal(run.stdout.includes('super-secret-value'), false);
    assert.equal(run.stderr.includes('super-secret-value'), false);
  } else {
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, /not importable/);
    assert.equal(run.stderr.includes('super-secret-value'), false);
  }
});

test('audio QA agent copies stay identical', async () => {
  const library = await readFile(path.join(repoRoot, 'library', 'agents', 'a2swe-audio-qa.agent.md'), 'utf8');
  const plugin = await readFile(path.join(repoRoot, 'library', 'plugins', 'a2swe', 'agents', 'a2swe-audio-qa.agent.md'), 'utf8');
  assert.equal(library, plugin);
  assert.match(library, /agentyankers-review/);
  const conductor = await readFile(path.join(repoRoot, 'library', 'agents', 'a2swe-conductor.agent.md'), 'utf8');
  const conductorPlugin = await readFile(path.join(repoRoot, 'library', 'plugins', 'a2swe', 'agents', 'a2swe-conductor.agent.md'), 'utf8');
  assert.equal(conductor, conductorPlugin);
});
