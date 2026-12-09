// Live Copilot Studio build of the Claims Assist New York routing flow, from real captures.
//   node render.mjs
// Inputs: transcript.txt, speak.py and reference/copilot-studio-live/*.png (captured 2026-12-09 in the
// darbotlabs environment, flow 07889606-1e5f-07e4-71f9-234a27baeeb1). Output: review/candidates/node-builder-live/.
import {mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '../..'), root = path.resolve(project, '../..');
const captures = path.join(project, 'reference', 'copilot-studio-live');
const scratch = path.join(root, '.a2swe', 'workflow-node-builder-live');
const out = path.join(project, 'review', 'candidates', 'node-builder-live');
const python = process.env.NODE_BUILDER_PYTHON ?? path.join(root, '.a2swe', 'autobot-pipeline-venv', 'Scripts', 'python.exe');
const KOKORO_MODEL = process.env.KOKORO_MODEL ?? 'A:\\gen-audio\\models\\kokoro-v1.0.onnx';
const KOKORO_VOICES = process.env.KOKORO_VOICES ?? 'A:\\gen-audio\\models\\voices-v1.0.bin';
// The kokoro-onnx model-files-v1.0 release; the a2swe-pinned normalized export (38d9b4...) is not on this machine.
const MODEL_SHA = '7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5';
const VOICE = 'am_michael', FPS = 30, W = 1920, H = 1080;
const title = 'Route New York claims to a person';
const subtitle = 'A live Copilot Studio build of Claims Assist, Guided Intake and Review';

// Regions and highlights are in the coordinates of a 2000-px-wide view of each capture.
const steps = [
  {file: '01-workflows', head: 'Open Workflows', roi: [515, 45, 1170, 519],
    marks: [[532, 196, 1135, 32], [1538, 114, 134, 34]]},
  {file: '10-ny-flow-overview', head: 'The route: classify by state', roi: [420, 170, 1130, 501],
    marks: [[748, 377, 155, 136]]},
  {file: '33-trigger', head: 'Trigger: when a new email arrives', roi: [430, 40, 1360, 603],
    marks: [[446, 446, 156, 45], [1545, 110, 230, 106], [1547, 371, 118, 24]]},
  {file: '30-classify-nam-state', head: 'Classify node: New York or not', roi: [720, 190, 1080, 479],
    marks: [[748, 377, 155, 136], [1547, 336, 228, 160]]},
  {file: '31-human-review', head: 'New York: human review in Teams', roi: [960, 140, 840, 372],
    marks: [[1034, 282, 206, 44], [1547, 205, 227, 34], [1548, 456, 224, 22]]},
  {file: '32-draft-follow-up', head: 'An agent drafts the follow-up', roi: [1000, 180, 800, 355],
    marks: [[1316, 390, 201, 44], [1547, 272, 227, 78]]},
  {file: '13-ny-flow-problems', head: 'Review finds two problems', roi: [1000, 25, 800, 355],
    marks: [[1436, 88, 282, 30], [1436, 126, 186, 30]]},
  {file: '25-acp-human-review-added', head: 'Allow Human review in the connector policy', roi: [1270, 15, 725, 335],
    marks: [[1282, 74, 212, 20], [1288, 319, 682, 23]]},
  {file: '15-intake-properties', head: "Name the intake agent's outputs", roi: [1000, 390, 800, 355],
    marks: [[1549, 444, 212, 100], [1029, 628, 186, 46]]},
  {file: '35-post-message-done', head: 'Post the plan to Teams', roi: [980, 250, 820, 363],
    marks: [[1556, 283, 209, 110]]},
  {file: '38-published-overview', head: 'Save and publish', roi: [160, 0, 1540, 690],
    marks: [[313, 55, 1211, 32], [366, 10, 60, 18]]},
];

const sha = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function run(cmd, args, options = {}) {
  const child = spawnSync(cmd, args, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...options});
  if (child.status !== 0) throw Error(`${cmd} failed: ${child.stderr || child.stdout || child.error}`);
  return child.stdout;
}
const stamp = (s) => {
  const ms = Math.round(s * 1000);
  return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};
function wrap(text, size) {
  const lines = []; let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && `${line} ${word}`.length > size) { lines.push(line); line = word; } else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  return lines;
}

const FONT = "Segoe UI, 'Segoe UI Variable Display', Arial, sans-serif";
const background = (extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#06101F"/><stop offset="1" stop-color="#0B1F3D"/></linearGradient>
    <radialGradient id="g1" cx="0.12" cy="0.05" r="0.6"><stop offset="0" stop-color="#2F6BFF" stop-opacity="0.35"/><stop offset="1" stop-color="#2F6BFF" stop-opacity="0"/></radialGradient>
    <radialGradient id="g2" cx="0.92" cy="0.95" r="0.55"><stop offset="0" stop-color="#14B8A6" stop-opacity="0.22"/><stop offset="1" stop-color="#14B8A6" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/><rect width="${W}" height="${H}" fill="url(#g1)"/><rect width="${W}" height="${H}" fill="url(#g2)"/>
  ${extra}</svg>`;
const chrome = (index) => `
  <text x="80" y="66" font-family="${FONT}" font-size="24" font-weight="600" letter-spacing="3" fill="#E8F1FF">CLAIMS ASSIST  ·  LIVE BUILD IN COPILOT STUDIO</text>
  <text x="1840" y="66" text-anchor="end" font-family="${FONT}" font-size="21" fill="#8FB4E0">darbotlabs environment  ·  captured Dec 9, 2026</text>
  ${steps.map((_, n) => `<rect x="${80 + n * (1760 / steps.length)}" y="1046" width="${1760 / steps.length - 8}" height="6" rx="3" fill="${n <= index ? '#5EA2FF' : '#FFFFFF'}" fill-opacity="${n <= index ? 1 : 0.16}"/>`).join('')}`;

async function stepFrames(step, index) {
  const file = path.join(captures, `${step.file}.png`);
  const meta = await sharp(file).metadata();
  const s = meta.width / 2000;
  const [rx, ry, rw, rh] = step.roi;
  const crop = {left: Math.round(rx * s), top: Math.round(ry * s), width: Math.min(Math.round(rw * s), meta.width - Math.round(rx * s)),
    height: Math.min(Math.round(rh * s), meta.height - Math.round(ry * s))};
  const box = {x: 80, y: 104, w: 1760, h: 800};
  const k = Math.min(box.w / crop.width, box.h / crop.height);
  const pw = Math.round(crop.width * k), ph = Math.round(crop.height * k);
  const px = Math.round(box.x + (box.w - pw) / 2), py = Math.round(box.y + (box.h - ph) / 2);
  const shot = await sharp(file).extract(crop).resize(pw, ph, {kernel: 'lanczos3'})
    .composite([{input: Buffer.from(`<svg width="${pw}" height="${ph}"><rect width="${pw}" height="${ph}" rx="16" fill="#fff"/></svg>`), blend: 'dest-in'}])
    .png().toBuffer();
  const scale = (x, y) => [px + (x - rx) * s * k, py + (y - ry) * s * k];
  const marks = step.marks.map(([x, y, w, h]) => {
    const [ax, ay] = scale(x - 6, y - 6), [bx, by] = scale(x + w + 6, y + h + 6);
    return `<rect x="${ax.toFixed(1)}" y="${ay.toFixed(1)}" width="${(bx - ax).toFixed(1)}" height="${(by - ay).toFixed(1)}" rx="10" fill="#FFB547" fill-opacity="0.08" stroke="#FFB547" stroke-width="5" filter="url(#glow)"/>`;
  }).join('');
  const lower = `
    <text x="80" y="948" font-family="${FONT}" font-size="22" font-weight="700" letter-spacing="2.5" fill="#FFB547">STEP ${String(index + 1).padStart(2, '0')} / ${steps.length}</text>
    <text x="80" y="1006" font-family="${FONT}" font-size="46" font-weight="600" fill="#FFFFFF">${esc(step.head)}</text>`;
  const frame = `<rect x="${px - 1}" y="${py - 1}" width="${pw + 2}" height="${ph + 2}" rx="17" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="2"/>`;
  const shadow = `<rect x="${px}" y="${py + 14}" width="${pw}" height="${ph}" rx="16" fill="#000" fill-opacity="0.45" filter="url(#soft)"/>`;
  const defs = `<defs><filter id="soft" x="-10%" y="-10%" width="120%" height="130%"><feGaussianBlur stdDeviation="18"/></filter>
    <filter id="glow" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur in="SourceGraphic" stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
  const base = await sharp(Buffer.from(background(defs + shadow + chrome(index) + lower)))
    .composite([{input: shot, left: px, top: py}, {input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${frame}</svg>`), left: 0, top: 0}])
    .png().toBuffer();
  const marked = await sharp(base).composite([{input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${defs}${marks}</svg>`), left: 0, top: 0}]).png().toBuffer();
  return {base, marked, crop: {...crop, scale: k}};
}

async function card(lines) {
  return sharp(Buffer.from(background(lines))).png().toBuffer();
}

await rm(scratch, {recursive: true, force: true});
await mkdir(scratch, {recursive: true});
await mkdir(out, {recursive: true});
if (await sha(KOKORO_MODEL) !== MODEL_SHA) throw Error(`Kokoro model digest mismatch: ${KOKORO_MODEL}`);
const transcript = (await readFile(path.join(here, 'transcript.txt'), 'utf8')).trim();
const paragraphs = transcript.split(/\r?\n\s*\r?\n/);
if (paragraphs.length !== steps.length) throw Error(`transcript has ${paragraphs.length} paragraphs for ${steps.length} steps`);
const request = {voice: VOICE, speed: 1.0, leadIn: 4.2, lead: 0.7, gap: 0.3, tail: 0.9, outro: 5.0, paragraphs};
await writeFile(path.join(scratch, 'speech.json'), JSON.stringify(request));
run(python, [path.join(here, 'speak.py'), path.join(scratch, 'speech.json'), scratch],
  {env: {...process.env, KOKORO_MODEL, KOKORO_VOICES, PYTHONUTF8: '1'}});
const timings = JSON.parse(await readFile(path.join(scratch, 'timings.json'), 'utf8'));

const clips = [];
const encode = (name, inputs, filter, duration) => {
  const file = path.join(scratch, `${name}.mp4`);
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...inputs.flatMap((input) => ['-loop', '1', '-framerate', String(FPS), '-t', duration.toFixed(3), '-i', input]),
    '-filter_complex', filter, '-map', '[v]', '-r', String(FPS), '-t', duration.toFixed(3),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-g', '60', file]);
  clips.push(file);
};
const fadeBoth = (d) => `fade=t=in:st=0:d=0.35,fade=t=out:st=${(d - 0.35).toFixed(3)}:d=0.35`;

const titleCard = path.join(scratch, 'title.png');
await writeFile(titleCard, await card(`
  <text x="160" y="410" font-family="${FONT}" font-size="26" font-weight="700" letter-spacing="4" fill="#FFB547">CLAIMS ASSIST  ·  COPILOT STUDIO</text>
  <text x="160" y="510" font-family="${FONT}" font-size="84" font-weight="600" fill="#FFFFFF">${esc(title)}</text>
  <text x="160" y="580" font-family="${FONT}" font-size="34" fill="#A9C6EA">${esc(subtitle)}</text>
  <rect x="160" y="640" width="180" height="6" rx="3" fill="#5EA2FF"/>
  <text x="160" y="712" font-family="${FONT}" font-size="24" fill="#8FB4E0">Recorded in the darbotlabs environment on December 9, 2026. Every screen is a capture of the real flow.</text>`));
encode('00-title', [titleCard], `[0]${fadeBoth(request.leadIn)},format=yuv420p[v]`, request.leadIn);

const receipts = [];
for (const [index, step] of steps.entries()) {
  const scene = timings.scenes[index];
  const duration = scene.end - scene.start;
  const {base, marked, crop} = await stepFrames(step, index);
  const a = path.join(scratch, `step-${index + 1}-a.png`), b = path.join(scratch, `step-${index + 1}-b.png`);
  await writeFile(a, base); await writeFile(b, marked);
  if (index === 1) await sharp(marked).jpeg({quality: 88}).toFile(path.join(out, 'poster.jpg'));
  encode(`step-${String(index + 1).padStart(2, '0')}`, [a, b],
    `[1]format=rgba,fade=t=in:st=1.0:d=0.6:alpha=1[h];[0][h]overlay,${fadeBoth(duration)},format=yuv420p[v]`, duration);
  receipts.push({step: index + 1, heading: step.head, capture: `reference/copilot-studio-live/${step.file}.png`,
    captureSha256: await sha(path.join(captures, `${step.file}.png`)), crop, startSeconds: scene.start, endSeconds: scene.end});
}

const endStart = timings.scenes.at(-1).end, endDuration = timings.durationSeconds - endStart;
const endCard = path.join(scratch, 'end.png');
await writeFile(endCard, await card(`
  <text x="160" y="330" font-family="${FONT}" font-size="26" font-weight="700" letter-spacing="4" fill="#5EA2FF">PUBLISHED</text>
  <text x="160" y="430" font-family="${FONT}" font-size="76" font-weight="600" fill="#FFFFFF">Claims Assist is live</text>
  ${[['New York', 'Human review in Teams, then an agent drafts the follow-up'],
     ['Not New York', 'Intake agent returns plan, missing evidence and next owner'],
     ['Governance', 'Human review allowed in the advanced connector policy']].map(([k, v], n) => `
  <text x="160" y="${540 + n * 78}" font-family="${FONT}" font-size="32" font-weight="700" fill="#FFB547">${esc(k)}</text>
  <text x="470" y="${540 + n * 78}" font-family="${FONT}" font-size="32" fill="#E8F1FF">${esc(v)}</text>`).join('')}`));
encode('99-end', [endCard], `[0]${fadeBoth(endDuration)},format=yuv420p[v]`, endDuration);

const list = path.join(scratch, 'clips.txt');
await writeFile(list, clips.map((file) => `file '${file.replaceAll('\\', '/')}'`).join('\n') + '\n');
const film = path.join(out, 'film.mp4');
run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-i', path.join(scratch, 'narration.wav'),
  '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', 'highpass=f=60,loudnorm=I=-16:TP=-1.5:LRA=9', '-ar', '48000', '-ac', '2',
  '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', film]);

const cues = timings.scenes.flatMap((scene) => scene.sentences)
  .map((cue) => `${stamp(cue.start)} --> ${stamp(cue.end)}\n${wrap(cue.text, 64).join('\n')}`);
await writeFile(path.join(out, 'captions.vtt'), `WEBVTT\n\n${cues.join('\n\n')}\n`);
await writeFile(path.join(out, 'transcript.txt'), transcript + '\n');
await writeFile(path.join(out, 'chapters.json'), JSON.stringify([{startSeconds: 0, title}, ...steps.map((step, i) =>
  ({startSeconds: timings.scenes[i].start, title: step.head}))], null, 2) + '\n');
await writeFile(path.join(out, 'catalog-entry.json'), JSON.stringify({title: `${title}: live Copilot Studio build`,
  revision: 'node-builder-02', visualLabel: 'Live capture'}, null, 2) + '\n');
const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height', '-of', 'json', film]));
const movieSha256 = await sha(film);
await writeFile(path.join(out, 'sources.json'), JSON.stringify({
  kind: 'live-capture-tutorial',
  flow: {name: 'Claims Assist - Guided Intake and Review', id: '07889606-1e5f-07e4-71f9-234a27baeeb1',
    environment: 'darbotlabs (cf7ff9ef-f698-e22d-b864-28f0b7851614)', state: 'Published 2026-12-09'},
  captures: receipts.map(({step, capture, captureSha256}) => ({step, capture, sha256: captureSha256})),
  narration: {engine: 'kokoro-onnx', voice: VOICE, speed: request.speed, modelSha256: timings.modelSha256, voicesSha256: timings.voicesSha256,
    note: 'Kokoro v1.0 model-files release. The a2swe-pinned normalized ONNX export was not available on this machine.'},
  movieSha256,
}, null, 2) + '\n');
await writeFile(path.join(out, 'render-receipt.json'), JSON.stringify({schemaVersion: '1.0.0', kind: 'node-builder-live',
  movieSha256, durationSeconds: Number(probe.format.duration), fps: FPS, width: W, height: H, steps: receipts,
  sourceBoundary: 'Every step frame is a crop of a real Copilot Studio or Power Platform admin center capture; highlights mark the edited controls.'}, null, 2) + '\n');
console.log(JSON.stringify({film, durationSeconds: Number(probe.format.duration), movieSha256}, null, 2));
