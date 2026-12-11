// Join a screening film, a bridge card and a render-live.mjs segment into one revision.
//   node scripts/live-capture/compose-revision.mjs <compose.json>
// compose.json (paths relative to it): {story, live, outDir, bridge: {eyebrow, heading, body}, catalogEntry}.
// Every part is normalized to 1920x1080, 30 fps CFR, yuv420p H.264 (crf 18) with 48 kHz stereo PCM, joined
// without re-encoding the picture, and the joined audio is two-pass loudness-normalized to -16 LUFS.
// Captions and chapters of the live segment are shifted by the measured story + bridge duration. See README.md.
import {access, copyFile, cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';

if (!process.argv[2]) {
  console.error('usage: node scripts/live-capture/compose-revision.mjs <compose.json>');
  process.exit(2);
}
const composePath = path.resolve(process.argv[2]);
const compose = JSON.parse(await readFile(composePath, 'utf8'));
const baseDir = path.dirname(composePath);
for (const key of ['story', 'live', 'outDir', 'bridge', 'catalogEntry']) if (!compose[key]) throw Error(`compose file is missing "${key}"`);
const storyDir = path.resolve(baseDir, compose.story);
const liveDir = path.resolve(baseDir, compose.live);
const out = path.resolve(baseDir, compose.outDir);
const work = path.join(out, '.compose-work');
const {bridge} = compose;
const W = 1920, H = 1080, FPS = 30, RATE = 48000, FADE = 0.35;
const BRIDGE_SECONDS = compose.bridgeSeconds ?? 3.5;
const TARGET_I = -16, MAX_TP = -1.5;

const sha = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
const exists = (file) => access(file).then(() => true, () => false);
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const round3 = (n) => Math.round(n * 1000) / 1000;
const posix = (from, to) => path.relative(from, to).split(path.sep).join('/');
function run(cmd, args) {
  const child = spawnSync(cmd, args, {encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true});
  if (child.status !== 0) throw Error(`${cmd} failed: ${child.stderr || child.stdout || child.error}`);
  return child;
}
const ffmpeg = (args) => run('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args]);
const probe = (file) => JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries',
  'format=duration:stream=index,codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,nb_frames,duration,sample_rate,channels',
  '-of', 'json', file]).stdout);
const stamp = (s) => {
  const ms = Math.max(0, Math.round(s * 1000));
  return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};
function wrap(text, size) {
  const lines = []; let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    if (line && `${line} ${word}`.length > size) { lines.push(line); line = word; } else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  return lines;
}

// WebVTT: skips the header, NOTE/STYLE/REGION blocks; keeps optional cue ids, cue settings and multi-line text.
const TIME = String.raw`(?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3}`;
const TIMING = new RegExp(String.raw`^\s*(${TIME})\s+-->\s+(${TIME})(.*)$`);
function seconds(value) {
  const [clock, frac] = value.split(/[.,]/);
  const parts = clock.split(':').map(Number);
  while (parts.length < 3) parts.unshift(0);
  return parts[0] * 3600 + parts[1] * 60 + parts[2] + Number(`0.${frac.padEnd(3, '0')}`);
}
function parseVtt(text) {
  const cues = [];
  for (const block of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/)) {
    const lines = block.split('\n').filter((line, i, all) => i < all.length - 1 || line.trim());
    if (!lines.length || /^(WEBVTT|NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
    const at = lines.findIndex((line) => TIMING.test(line));
    if (at < 0 || at > 1) continue;
    const [, start, end, settings] = lines[at].match(TIMING);
    cues.push({id: at === 1 ? lines[0].trim() : null, start: seconds(start), end: seconds(end), settings: settings.trim(),
      text: lines.slice(at + 1).join('\n')});
  }
  return cues;
}
const formatCue = (cue) => `${cue.id ? `${cue.id}\n` : ''}${stamp(cue.start)} --> ${stamp(cue.end)}${cue.settings ? ` ${cue.settings}` : ''}\n${cue.text}`;

const FONT = "Segoe UI, 'Segoe UI Variable Display', Arial, sans-serif";
// Same card background as render-live.mjs.
const background = (extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#06101F"/><stop offset="1" stop-color="#0B1F3D"/></linearGradient>
    <radialGradient id="g1" cx="0.12" cy="0.05" r="0.6"><stop offset="0" stop-color="#2F6BFF" stop-opacity="0.35"/><stop offset="1" stop-color="#2F6BFF" stop-opacity="0"/></radialGradient>
    <radialGradient id="g2" cx="0.92" cy="0.95" r="0.55"><stop offset="0" stop-color="#14B8A6" stop-opacity="0.22"/><stop offset="1" stop-color="#14B8A6" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/><rect width="${W}" height="${H}" fill="url(#g1)"/><rect width="${W}" height="${H}" fill="url(#g2)"/>
  ${extra}</svg>`;

function bridgeSvg() {
  const heading = wrap(bridge.heading ?? '', 40), body = wrap(bridge.body ?? '', 84);
  // Centre the block from the eyebrow cap line to the last body baseline.
  const height = 20 + 74 + (heading.length - 1) * 92 + 36 + (body.length ? 76 + (body.length - 1) * 46 + 10 : 6);
  let y = Math.round((H - height) / 2) + 20;
  const parts = [`<text x="160" y="${y}" font-family="${FONT}" font-size="26" font-weight="700" letter-spacing="4" fill="#FFB547">${esc(String(bridge.eyebrow ?? '').toUpperCase())}</text>`];
  y += 74;
  for (const line of heading) { y += line === heading[0] ? 0 : 92; parts.push(`<text x="160" y="${y}" font-family="${FONT}" font-size="76" font-weight="600" fill="#FFFFFF">${esc(line)}</text>`); }
  y += 36;
  parts.push(`<rect x="160" y="${y}" width="180" height="6" rx="3" fill="#5EA2FF"/>`);
  y += 30;
  for (const line of body) { y += 46; parts.push(`<text x="160" y="${y}" font-family="${FONT}" font-size="32" fill="#A9C6EA">${esc(line)}</text>`); }
  return background(parts.join('\n  '));
}

// Encodes one part as H.264 + PCM in .mov so the parts join sample-exactly; returns its measured duration.
function encodePart(name, inputs, videoChain, audioChain, frames) {
  const file = path.join(work, `${name}.mov`);
  const end = frames / FPS;
  ffmpeg(['-loglevel', 'error', ...inputs, '-filter_complex',
    `${videoChain},tpad=stop_mode=clone:stop_duration=2,trim=end_frame=${frames},setpts=PTS-STARTPTS[v];` +
    `${audioChain},aresample=${RATE},aformat=sample_fmts=s16:channel_layouts=stereo,apad,atrim=end_sample=${frames * RATE / FPS},asetpts=PTS-STARTPTS[a]`,
    '-map', '[v]', '-map', '[a]', '-r', String(FPS), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-profile:v', 'high', '-level:v', '4.1',
    '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-g', '60', '-c:a', 'pcm_s16le', '-ar', String(RATE), '-ac', '2', file]);
  const info = probe(file);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const duration = Number(video.duration ?? info.format.duration);
  if (Number(video.nb_frames) !== frames) throw Error(`${name}: encoded ${video.nb_frames} frames, expected ${frames}`);
  if (Math.abs(duration - end) > 0.5 / FPS) throw Error(`${name}: encoded duration ${duration}, expected ${end}`);
  return {file, duration, frames};
}

function normalizeFilm(name, film, {fadeIn = false, fadeOut = false}) {
  const info = probe(film);
  const video = info.streams.find((s) => s.codec_type === 'video');
  if (!video) throw Error(`${film} has no video stream`);
  const hasAudio = info.streams.some((s) => s.codec_type === 'audio');
  const frames = Math.round(Number(video.duration ?? info.format.duration) * FPS);
  const end = frames / FPS;
  const vFades = [fadeIn && `fade=t=in:st=0:d=${FADE}`, fadeOut && `fade=t=out:st=${(end - FADE).toFixed(3)}:d=${FADE}`].filter(Boolean);
  const aFades = [fadeIn && `afade=t=in:st=0:d=${FADE}`, fadeOut && `afade=t=out:st=${(end - FADE).toFixed(3)}:d=${FADE}`].filter(Boolean);
  const videoChain = [`[0:v:0]setpts=PTS-STARTPTS`, `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos:out_range=tv`,
    `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`, 'setsar=1', `fps=${FPS}`, 'format=yuv420p', ...vFades].join(',');
  const audioChain = [hasAudio ? '[0:a:0]asetpts=PTS-STARTPTS' : '[1:a]anull', ...aFades].join(',');
  const inputs = ['-i', film, ...(hasAudio ? [] : ['-f', 'lavfi', '-t', end.toFixed(3), '-i', `anullsrc=r=${RATE}:cl=stereo`])];
  return encodePart(name, inputs, videoChain, audioChain, frames);
}

function loudnormJson(stderr) {
  const at = stderr.lastIndexOf('{');
  return JSON.parse(stderr.slice(at, stderr.indexOf('}', at) + 1));
}
function measureLoudness(file) {
  const {stderr} = ffmpeg(['-nostdin', '-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-']);
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  return {integratedLufs: Number(summary.match(/I:\s+(-?[\d.]+|-inf) LUFS/)[1]),
    truePeakDbtp: Number(summary.match(/True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS/)[1])};
}

for (const [label, dir] of [['story', storyDir], ['live', liveDir]]) {
  if (!await exists(path.join(dir, 'film.mp4'))) throw Error(`${label} folder has no film.mp4: ${dir}`);
}
await mkdir(out, {recursive: true});
await rm(work, {recursive: true, force: true});
await mkdir(work, {recursive: true});

const storyFilm = path.join(storyDir, 'film.mp4'), liveFilm = path.join(liveDir, 'film.mp4');
const story = normalizeFilm('01-story', storyFilm, {fadeOut: true});
const bridgePng = path.join(work, 'bridge.png');
await sharp(Buffer.from(bridgeSvg())).png().toFile(bridgePng);
const bridgeFrames = Math.round(BRIDGE_SECONDS * FPS);
const bridgeEnd = bridgeFrames / FPS;
const bridgePart = encodePart('02-bridge',
  ['-loop', '1', '-framerate', String(FPS), '-t', bridgeEnd.toFixed(3), '-i', bridgePng, '-f', 'lavfi', '-t', bridgeEnd.toFixed(3), '-i', `anullsrc=r=${RATE}:cl=stereo`],
  `[0:v]fps=${FPS},format=yuv420p,fade=t=in:st=0:d=${FADE},fade=t=out:st=${(bridgeEnd - FADE).toFixed(3)}:d=${FADE}`, '[1:a]anull', bridgeFrames);
const live = normalizeFilm('03-live', liveFilm, {fadeIn: true});

const storyDurationSeconds = round3(story.duration);
const bridgeDurationSeconds = round3(bridgePart.duration);
const liveStartSeconds = round3(story.duration + bridgePart.duration);
const liveDurationSeconds = round3(live.duration);

const list = path.join(work, 'parts.txt');
await writeFile(list, [story, bridgePart, live].map(({file}) => `file '${file.replaceAll('\\', '/')}'`).join('\n') + '\n');
const concat = ['-f', 'concat', '-safe', '0', '-i', list];
const measured = loudnormJson(ffmpeg(['-nostdin', ...concat, '-map', '0:a:0',
  '-af', `loudnorm=I=${TARGET_I}:TP=-2:LRA=20:print_format=json`, '-f', 'null', '-']).stderr);
const film = path.join(out, 'film.mp4');
let loudness, normalization, tpTarget = -2;
for (let attempt = 1; ; attempt++) {
  const filter = `loudnorm=I=${TARGET_I}:TP=${tpTarget.toFixed(2)}:LRA=20:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}` +
    `:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true:print_format=json`;
  const {stderr} = ffmpeg(['-nostdin', ...concat, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy',
    '-af', `${filter},aresample=${RATE},atrim=end_sample=${(story.frames + bridgePart.frames + live.frames) * RATE / FPS}`,
    '-c:a', 'aac', '-b:a', '192k', '-ar', String(RATE), '-ac', '2', '-movflags', '+faststart', film]);
  normalization = loudnormJson(stderr).normalization_type;
  loudness = measureLoudness(film);
  if (loudness.truePeakDbtp <= MAX_TP || attempt === 4) break;
  tpTarget -= loudness.truePeakDbtp - MAX_TP + 0.3;
}
if (loudness.truePeakDbtp > MAX_TP) console.warn(`warning: true peak ${loudness.truePeakDbtp} dBTP is above ${MAX_TP}`);

const info = probe(film);
const video = info.streams.find((s) => s.codec_type === 'video'), audio = info.streams.find((s) => s.codec_type === 'audio');
const durationSeconds = round3(Number(info.format.duration));
const expected = story.duration + bridgePart.duration + live.duration;
if (!audio || video.width !== W || video.height !== H || video.r_frame_rate !== `${FPS}/1`) throw Error(`unexpected film streams: ${JSON.stringify(info.streams)}`);
if (Math.abs(durationSeconds - expected) > 0.1) throw Error(`film is ${durationSeconds}s, parts add up to ${expected}s`);
ffmpeg(['-loglevel', 'error', '-i', film, '-map', '0:a:0', '-c:a', 'copy', '-movflags', '+faststart', path.join(out, 'soundtrack.m4a')]);
const movieSha256 = await sha(film);

const storyCues = parseVtt(await readFile(path.join(storyDir, 'captions.vtt'), 'utf8'));
const ids = new Set(storyCues.map((cue) => cue.id).filter(Boolean));
const liveCues = parseVtt(await readFile(path.join(liveDir, 'captions.vtt'), 'utf8')).map((cue) => ({...cue,
  id: cue.id && ids.has(cue.id) ? `live-${cue.id}` : cue.id, start: cue.start + liveStartSeconds, end: cue.end + liveStartSeconds}));
await writeFile(path.join(out, 'captions.vtt'), `WEBVTT\n\n${[...storyCues, ...liveCues].map(formatCue).join('\n\n')}\n`);

const readJson = async (file, fallback) => (await exists(file)) ? JSON.parse(await readFile(file, 'utf8')) : fallback;
const storyChapters = await readJson(path.join(storyDir, 'chapters.json'), []);
const liveChapters = await readJson(path.join(liveDir, 'chapters.json'), []);
await writeFile(path.join(out, 'chapters.json'), JSON.stringify([
  ...storyChapters,
  {startSeconds: storyDurationSeconds, title: bridge.heading, ...(bridge.body ? {summary: bridge.body} : {})},
  ...liveChapters.map((chapter) => ({...chapter, startSeconds: round3(chapter.startSeconds + liveStartSeconds)})),
], null, 2) + '\n');

const readText = async (file) => (await exists(file)) ? (await readFile(file, 'utf8')).trim() : '';
await writeFile(path.join(out, 'transcript.txt'),
  `${await readText(path.join(storyDir, 'transcript.txt'))}\n\n— In the real system —\n\n${await readText(path.join(liveDir, 'transcript.txt'))}\n`);

await writeFile(path.join(out, 'sources.json'), JSON.stringify({
  story: await readJson(path.join(storyDir, 'sources.json'), null),
  live: await readJson(path.join(liveDir, 'sources.json'), null),
  movieSha256,
}, null, 2) + '\n');
await writeFile(path.join(out, 'render-receipt.json'), JSON.stringify({
  schemaVersion: '1.0.0', kind: 'story-plus-live', compose: posix(out, composePath),
  storyDurationSeconds, bridgeDurationSeconds, liveStartSeconds, liveDurationSeconds, durationSeconds, movieSha256,
  fps: FPS, width: W, height: H,
  story: {folder: posix(out, storyDir), movieSha256: await sha(storyFilm)},
  live: {folder: posix(out, liveDir), movieSha256: await sha(liveFilm)},
  bridge: {eyebrow: bridge.eyebrow, heading: bridge.heading, body: bridge.body},
  loudness: {...loudness, targetLufs: TARGET_I, maxTruePeakDbtp: MAX_TP, normalization},
}, null, 2) + '\n');
await writeFile(path.join(out, 'catalog-entry.json'), JSON.stringify(compose.catalogEntry, null, 2) + '\n');

if (await exists(path.join(liveDir, 'poster.jpg'))) await copyFile(path.join(liveDir, 'poster.jpg'), path.join(out, 'poster.jpg'));
else console.warn('warning: live folder has no poster.jpg');
if (await exists(path.join(storyDir, 'presentation'))) {
  await rm(path.join(out, 'presentation'), {recursive: true, force: true});
  await cp(path.join(storyDir, 'presentation'), path.join(out, 'presentation'), {recursive: true});
}
for (const name of ['workspace.html', 'conker-review.json']) {
  if (await exists(path.join(storyDir, name))) await copyFile(path.join(storyDir, name), path.join(out, name));
}
await rm(work, {recursive: true, force: true});
console.log(JSON.stringify({film, storyDurationSeconds, bridgeDurationSeconds, liveStartSeconds, liveDurationSeconds, durationSeconds,
  loudness, normalization, movieSha256}, null, 2));