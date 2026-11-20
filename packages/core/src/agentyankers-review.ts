import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Exact sentence from genaid_audio.agentyankers.recording_disclosure(). Callers cannot replace it. */
export const RECORDING_DISCLOSURE =
  'This is AgentYankers, an adult comedy podcast from DarbotLabs. This call is being recorded. You are on with an automated agent. Say stop if you want the call to end.';

export const SCHEMA_VERSION = 'agentyankers/v1';
export const QUALITY_SCHEMA = 'agentyankers/audio-quality/v1';
export const CONSENT_SCHEMA = 'agentyankers/publish-consent/v1';
export const SAMPLE_RATE = 24_000;
export const SHOW_NAME = 'AgentYankers';
export const PRODUCER = 'DarbotLabs';

/** dlm-voicemapper balanced targets used by episode_quality_report(). */
export const VOICEMAPPER_GATE = {
  profile: 'dlm-voicemapper-balanced',
  minimumDurationSeconds: 0.5,
  maximumClippingRatio: 0.01
} as const;

const PHONE_PATTERNS = [
  /\+\d[\d\s().-]{7,}\d/,
  /\(\d{3}\)\s*\d{3}[-.\s]\d{4}/,
  /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/,
  /\b\d{10,15}\b/
];

const PUBLISH_SCOPES = new Set(['publish', 'call_and_publish']);

export interface AgentYankersFinding {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface EpisodeChapter {
  chapterId: string;
  title: string;
  startSeconds: number;
  endSeconds: number;
}

export interface EpisodeAudioMeasurement {
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  samplesPerChannel: number;
  rmsDbfs: number | null;
  clippingCount: number;
  clippingRatio: number;
  spectrogramFrames: number;
}

export interface EpisodeReview {
  schema: 'agentyankers/episode-review/v1';
  episodeId: string | null;
  passed: boolean;
  checks: {
    spectrogram: 'passed' | 'failed';
    disclosure: 'passed' | 'failed';
    publishConsent: 'passed' | 'failed';
    chapters: 'passed' | 'failed';
  };
  audio: EpisodeAudioMeasurement | null;
  marks: Array<{ markId: string; consentId: string; scope: string }>;
  chapters: EpisodeChapter[];
  findings: AgentYankersFinding[];
}

export function containsPhoneNumber(value: unknown): boolean {
  if (typeof value === 'string') return PHONE_PATTERNS.some((pattern) => pattern.test(value));
  if (Array.isArray(value)) return value.some((item) => containsPhoneNumber(item));
  if (value && typeof value === 'object') return Object.values(value).some((item) => containsPhoneNumber(item));
  return false;
}

export function phoneRefusal(field: string): AgentYankersFinding {
  return {
    severity: 'error',
    code: 'phone_number_forbidden',
    message: `Refusing ${field}: AgentYankers does not accept phone numbers. Use an agent id or a LiveKit identity.`
  };
}

export function findEpisodeDirectory(nearFile: string): string | undefined {
  let directory = path.dirname(path.resolve(nearFile));
  for (let depth = 0; depth < 5; depth += 1) {
    if (existsSync(path.join(directory, 'rundown.json')) && existsSync(path.join(directory, 'quality.json')) && existsSync(path.join(directory, 'show_notes.json'))) {
      return directory;
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return undefined;
}

interface WavAudio {
  sampleRate: number;
  channels: number;
  samples: Float64Array;
}

const MAX_WAV_FRAMES = 60 * 60 * 48_000;

/** Byte width for the two layouts this reviewer decodes. Anything else is refused before allocation. */
function wavSampleWidth(audioFormat: number, bits: number): number {
  if (audioFormat === 1 && bits === 16) return 2;
  if (audioFormat === 3 && bits === 32) return 4;
  throw new Error('wav_header');
}

export function readWav(bytes: Buffer): WavAudio {
  if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('wav_header');
  }
  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let blockAlign = 0;
  let sawFormat = false;
  let data: Buffer | undefined;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > bytes.length) throw new Error('wav_header');
    if (id === 'fmt ') {
      if (size < 16) throw new Error('wav_header');
      audioFormat = bytes.readUInt16LE(start);
      channels = bytes.readUInt16LE(start + 2);
      sampleRate = bytes.readUInt32LE(start + 4);
      blockAlign = bytes.readUInt16LE(start + 12);
      bits = bytes.readUInt16LE(start + 14);
      sawFormat = true;
    } else if (id === 'data') data = bytes.subarray(start, end);
    offset = end + (size % 2);
  }
  if (!sawFormat || !data) throw new Error('wav_header');
  if (!Number.isInteger(sampleRate) || sampleRate <= 0 || sampleRate > 384_000) throw new Error('wav_header');
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) throw new Error('wav_header');
  const width = wavSampleWidth(audioFormat, bits);
  const frameBytes = channels * width;
  if (blockAlign !== frameBytes || data.length % frameBytes !== 0) throw new Error('wav_header');
  const samplesPerChannel = data.length / frameBytes;
  if (samplesPerChannel > MAX_WAV_FRAMES) throw new Error('wav_header');
  const samples = new Float64Array(samplesPerChannel);
  for (let frame = 0; frame < samplesPerChannel; frame += 1) {
    let total = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      const index = (frame * channels + channel) * width;
      total += width === 4 ? data.readFloatLE(index) : data.readInt16LE(index) / 32767;
    }
    samples[frame] = total / channels;
  }
  return { sampleRate, channels, samples };
}

export function writeWav(samples: Float64Array, sampleRate: number): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index] ?? 0));
    data.writeInt16LE(Math.round(clamped * 32767), index * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export function measurePcm(samples: Float64Array, sampleRate: number, channels = 1): EpisodeAudioMeasurement {
  if (!Number.isInteger(channels) || channels < 1) throw new Error('wav_header');
  let sum = 0;
  let clipped = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index] ?? 0;
    sum += sample * sample;
    if (Math.abs(sample) >= 0.999) clipped += 1;
  }
  const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
  return {
    durationSeconds: samples.length / sampleRate,
    sampleRate,
    channels,
    samplesPerChannel: samples.length,
    rmsDbfs: rms > 0 ? 20 * Math.log10(rms) : null,
    clippingCount: clipped,
    clippingRatio: samples.length ? clipped / (samples.length * channels) : 1,
    spectrogramFrames: spectrogramFrameCount(samples, sampleRate)
  };
}

function spectrogramFrameCount(samples: Float64Array, sampleRate: number): number {
  const frameSamples = Math.max(1, Math.round(0.05 * sampleRate));
  const hop = Math.max(1, Math.round(0.025 * sampleRate));
  const window = new Float64Array(frameSamples);
  for (let index = 0; index < frameSamples; index += 1) window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / frameSamples);
  let frames = 0;
  for (let start = 0; start < samples.length; start += hop) {
    const available = Math.min(frameSamples, samples.length - start);
    let energy = 0;
    for (let index = 0; index < available; index += 1) {
      const weighted = (samples[start + index] ?? 0) * (window[index] ?? 0);
      energy += weighted * weighted;
    }
    if (energy > 0) frames += 1;
  }
  return frames;
}

export function gateWarnings(measurement: Pick<EpisodeAudioMeasurement, 'durationSeconds' | 'clippingRatio' | 'spectrogramFrames' | 'rmsDbfs'>): string[] {
  const warnings: string[] = [];
  if (measurement.durationSeconds < VOICEMAPPER_GATE.minimumDurationSeconds) warnings.push('shorter than the balanced 0.50s duration target');
  if (measurement.clippingRatio > VOICEMAPPER_GATE.maximumClippingRatio) warnings.push('clipping ratio above the balanced 1% target');
  if (!measurement.spectrogramFrames) warnings.push('spectrogram has no frames');
  if (measurement.rmsDbfs === null) warnings.push('episode is silent');
  return warnings;
}

function voice(voiceId: string, library: 'genaid-voices' | 'personaplex-prompt', provider: 'vibevoice' | 'personaplex', relativePath: string) {
  return { schema_version: SCHEMA_VERSION, voice_id: voiceId, library, provider, relative_path: relativePath };
}

function chapter(id: string, title: string, startSeconds: number, endSeconds: number) {
  return { schema_version: SCHEMA_VERSION, chapter_id: id, title, start_seconds: startSeconds, end_seconds: endSeconds };
}

/** Fictional opted-in index. Contact refs are agent or LiveKit identities. No phone numbers and no voice audio. */
export function fixtureMarkIndex() {
  return {
    schema_version: SCHEMA_VERSION,
    index_id: 'idx-fixture-moonlight',
    marks: [
      {
        schema_version: SCHEMA_VERSION,
        mark_id: 'mark-night-desk',
        display_name: 'Night Desk',
        kind: 'agent',
        opted_in: true,
        contact_ref: 'agent:fixture-night-desk',
        notes: 'Fictional night clerk. Opted in for the call and for publication.',
        tags: ['civic'],
        consent: {
          schema_version: SCHEMA_VERSION,
          opted_in: true,
          consent_id: 'cons-night-desk',
          scope: 'call_and_publish',
          disclosure_accepted: true,
          consented_at: '2026-03-01T00:00:00Z'
        }
      },
      {
        schema_version: SCHEMA_VERSION,
        mark_id: 'mark-glen-accounting',
        display_name: 'Glen from Accounting',
        kind: 'person',
        opted_in: true,
        contact_ref: 'lk-identity:glen-accounting-fixture',
        notes: 'Fictional person who agreed to a call and not to publication.',
        tags: ['call-only'],
        consent: {
          schema_version: SCHEMA_VERSION,
          opted_in: true,
          consent_id: 'cons-glen-accounting',
          scope: 'call',
          disclosure_accepted: true,
          consented_at: '2026-03-03T00:00:00Z'
        }
      },
      {
        schema_version: SCHEMA_VERSION,
        mark_id: 'mark-unlisted-switchboard',
        display_name: 'Unlisted Switchboard',
        kind: 'agent',
        opted_in: false,
        contact_ref: 'agent:unlisted-switchboard',
        notes: 'Fictional agent with no opt-in. Publication must refuse this mark.',
        tags: ['refused'],
        consent: {
          schema_version: SCHEMA_VERSION,
          opted_in: false,
          consent_id: 'cons-unlisted-switchboard',
          scope: 'none',
          disclosure_accepted: false,
          consented_at: null
        }
      }
    ]
  };
}

function showNotesMarkdown(notes: { title: string; logline: string; disclosure: string; chapters: Array<{ start_seconds: number; title: string }>; marks: Array<{ display_name: string; kind: string; consent_id: string }>; voices: Array<{ voice_id: string; library: string; provider: string }> }): string {
  const lines = [
    `# ${SHOW_NAME}: ${notes.title}`,
    '',
    `Produced by ${PRODUCER}.`,
    '',
    notes.logline,
    '',
    '## Recording disclosure',
    '',
    notes.disclosure,
    '',
    '## Chapters',
    ''
  ];
  for (const item of notes.chapters) lines.push(`- ${timecode(item.start_seconds)} ${item.title}`);
  lines.push('', '## Marks', '');
  for (const mark of notes.marks) lines.push(`- ${mark.display_name} (${mark.kind}) — consent ${mark.consent_id}`);
  lines.push('', '## Voices', '');
  for (const item of notes.voices) lines.push(`- ${item.voice_id} (${item.library}, ${item.provider})`);
  lines.push('');
  return lines.join('\n');
}

export function timecode(seconds: number): string {
  const total = Math.trunc(seconds);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Write a short fictional episode export. The tone is a placeholder, not a copied voice asset. */
export async function writeFixtureEpisode(directory: string): Promise<string> {
  const destination = path.resolve(directory);
  await mkdir(destination, { recursive: true });
  const sampleRate = SAMPLE_RATE;
  const count = sampleRate * 4;
  const synthesized = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    const envelope = 0.35 + 0.65 * Math.sin((2 * Math.PI * 1.5 * index) / sampleRate) ** 2;
    synthesized[index] = 0.2 * envelope * Math.sin((2 * Math.PI * 220 * index) / sampleRate);
  }
  const wav = writeWav(synthesized, sampleRate);
  const decoded = readWav(wav);
  const measured = measurePcm(decoded.samples, decoded.sampleRate, 1);
  const warnings = gateWarnings(measured);
  const duration = measured.durationSeconds;
  const hostVoice = voice('en-alice_woman', 'genaid-voices', 'vibevoice', 'samples/vibevoice/en-alice_woman.wav');
  const chapters = [
    chapter('ch-01', 'Cold open', 0, 0.4),
    chapter('ch-02', 'Recording disclosure', 0.4, 1.3),
    chapter('ch-03', 'Host intro', 1.3, 1.8),
    chapter('ch-04', 'Heckle calls Night Desk', 1.8, 3.8),
    chapter('ch-05', 'Outro', 3.8, duration)
  ];
  const segments = [
    segment('seg-01', 'stinger', 'Cold open', 0, 0.2, { chapter_title: 'Cold open' }),
    segment('seg-02', 'disclosure', 'Recording disclosure', 0.4, 0.8, { text: RECORDING_DISCLOSURE, voice: hostVoice, chapter_title: 'Recording disclosure' }),
    segment('seg-03', 'commentary', 'Host intro', 1.3, 0.4, { text: 'Tonight, one streetlight and a very serious clerk.', voice: hostVoice, chapter_title: 'Host intro' }),
    segment('seg-04', 'commentary', 'Heckle asks about Thursday', 1.8, 0.3, {
      text: 'Heckle asks if the streetlight can commit to Thursdays.',
      voice: hostVoice,
      chapter_title: 'Heckle calls Night Desk',
      source_clip_id: 'clip-night-desk',
      source_session_id: 'call-heckle-mark-night-desk'
    }),
    segment('seg-05', 'call_clip', 'Night Desk', 2.2, 1.2, {
      text: 'The streetlight is booked through Thursday.',
      recording_ref_id: 'rec-heckle-mark-night-desk',
      source_clip_id: 'clip-night-desk',
      source_session_id: 'call-heckle-mark-night-desk'
    }),
    segment('seg-06', 'laugh', 'Fake crowd', 3.5, 0.2, { source_clip_id: 'clip-night-desk', source_session_id: 'call-heckle-mark-night-desk' }),
    segment('seg-07', 'commentary', 'Outro', 3.8, 0.2, { text: 'That was the municipal position.', voice: hostVoice, chapter_title: 'Outro' })
  ];
  const marks = fixtureMarkIndex();
  const published = [{ mark_id: 'mark-night-desk', display_name: 'Night Desk', kind: 'agent', consent_id: 'cons-night-desk' }];
  const notes = {
    schema_version: SCHEMA_VERSION,
    show_name: SHOW_NAME,
    producer: PRODUCER,
    episode_id: 'ep-fixture-moonlight',
    title: 'Is the Streetlight Emotionally Available',
    premise_id: 'prem-fixture-moonlight',
    logline: 'A fictional clerk explains that the town streetlight is booked on Thursdays.',
    disclosure: RECORDING_DISCLOSURE,
    marks: published,
    chapters,
    voices: [hostVoice]
  };
  const rundown = {
    schema_version: SCHEMA_VERSION,
    episode_id: 'ep-fixture-moonlight',
    show_name: SHOW_NAME,
    producer: PRODUCER,
    title: notes.title,
    premise_id: notes.premise_id,
    segments,
    cues: [
      { schema_version: SCHEMA_VERSION, cue_id: 'cue-stinger-in', kind: 'stinger', placement: 'before', anchor_id: 'ep-fixture-moonlight', gain_db: -12, duration_seconds: 0.2 },
      { schema_version: SCHEMA_VERSION, cue_id: 'cue-laugh-clip-night-desk', kind: 'laugh', placement: 'after', anchor_id: 'clip-night-desk', gain_db: -12, duration_seconds: 0.2 }
    ],
    chapters,
    disclosure_text: RECORDING_DISCLOSURE
  };
  const quality = {
    schema: QUALITY_SCHEMA,
    thresholds: {
      profile: VOICEMAPPER_GATE.profile,
      minimum_duration_seconds: VOICEMAPPER_GATE.minimumDurationSeconds,
      maximum_clipping_ratio: VOICEMAPPER_GATE.maximumClippingRatio
    },
    clipping_ratio: measured.clippingRatio,
    gate: { passed: warnings.length === 0, warnings },
    measurements: {
      duration_seconds: measured.durationSeconds,
      sample_rate: measured.sampleRate,
      channels: measured.channels,
      samples_per_channel: measured.samplesPerChannel,
      rms_dbfs: measured.rmsDbfs,
      clipping_count: measured.clippingCount,
      spectrogram: { frame_count: measured.spectrogramFrames }
    },
    asset_warnings: ['voice library asset not on disk: en-alice_woman -> samples/vibevoice/en-alice_woman.wav']
  };
  const sessions = {
    schema: CONSENT_SCHEMA,
    episode_id: 'ep-fixture-moonlight',
    sessions: [
      {
        session_id: 'call-heckle-mark-night-desk',
        mark_id: 'mark-night-desk',
        status: 'recorded',
        disclosure_played: true,
        disclosure_text: RECORDING_DISCLOSURE,
        consent_snapshot: {
          opted_in: true,
          consent_id: 'cons-night-desk',
          scope: 'call_and_publish',
          disclosure_accepted: true
        }
      }
    ]
  };
  await writeFile(path.join(destination, 'episode.wav'), wav);
  await writeJson(path.join(destination, 'chapters.json'), chapters);
  await writeJson(path.join(destination, 'show_notes.json'), notes);
  await writeFile(path.join(destination, 'show_notes.md'), showNotesMarkdown(notes));
  await writeJson(path.join(destination, 'quality.json'), quality);
  await writeJson(path.join(destination, 'rundown.json'), rundown);
  await writeJson(path.join(destination, 'sessions.json'), sessions);
  await writeJson(path.join(destination, 'marks.json'), marks);
  return destination;
}

function segment(id: string, kind: string, title: string, start: number, duration: number, extra: Record<string, unknown> = {}) {
  return {
    schema_version: SCHEMA_VERSION,
    segment_id: id,
    kind,
    title,
    text: null,
    voice: null,
    recording_ref_id: null,
    start_seconds: start,
    duration_seconds: duration,
    source_clip_id: null,
    source_session_id: null,
    chapter_title: null,
    ...extra
  };
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

export async function reviewAgentYankersEpisode(directory: string, options: { marksPath?: string } = {}): Promise<EpisodeReview> {
  const root = path.resolve(directory);
  const findings: AgentYankersFinding[] = [];
  const fail = (code: string, message: string) => findings.push({ severity: 'error', code, message });
  const texts = new Map<string, string>();
  const json = new Map<string, unknown>();
  for (const name of ['chapters.json', 'show_notes.json', 'show_notes.md', 'quality.json', 'rundown.json', 'sessions.json']) {
    try {
      texts.set(name, await readFile(path.join(root, name), 'utf8'));
    } catch {
      fail('episode_unreadable', `Missing episode file ${name}.`);
    }
  }
  const marksPath = options.marksPath
    ? path.resolve(options.marksPath)
    : existsSync(path.join(root, 'marks.json'))
      ? path.join(root, 'marks.json')
      : path.resolve(root, '..', '..', 'canonical', 'mark_index.json');
  try {
    texts.set(path.basename(marksPath), await readFile(marksPath, 'utf8'));
  } catch {
    fail('consent_missing', 'Publish consent cannot be verified without the mark index.');
  }
  for (const [name, text] of texts) {
    if (name.endsWith('.json')) {
      try {
        const parsed = JSON.parse(text) as unknown;
        json.set(name, parsed);
        // Match the upstream walker: numbers are measurements, not contact strings.
        if (containsPhoneNumber(parsed)) findings.push(phoneRefusal(name));
      } catch { fail('episode_unreadable', `Malformed JSON in ${name}.`); }
    } else if (containsPhoneNumber(text)) findings.push(phoneRefusal(name));
  }

  const rundown = asRecord(json.get('rundown.json'));
  const notes = asRecord(json.get('show_notes.json'));
  const quality = asRecord(json.get('quality.json'));
  const ledger = asRecord(json.get('sessions.json'));
  const markFile = asRecord(json.get(path.basename(marksPath)));
  const markdown = texts.get('show_notes.md') ?? '';
  const chapterRows = chaptersOf(json.get('chapters.json'));
  const noteChapters = chaptersOf(notes?.chapters);
  const rundownChapters = chaptersOf(rundown?.chapters);

  let audio: EpisodeAudioMeasurement | null = null;
  try {
    const decoded = readWav(await readFile(path.join(root, 'episode.wav')));
    audio = measurePcm(decoded.samples, decoded.sampleRate, decoded.channels);
  } catch {
    fail('spectrogram_missing', 'episode.wav is missing or is not 16-bit PCM or 32-bit float WAV.');
  }
  checkSpectrogram(quality, audio, fail);
  checkDisclosure(rundown, notes, markdown, fail);
  const verifiedMarks = checkConsent(markFile, notes, ledger, rundown, markdown, fail);
  checkChapters(chapterRows, noteChapters, rundownChapters, rundown, notes, markdown, audio, fail);
  checkHighlightOverlap(rundown, fail);

  for (const warning of asStrings(quality?.asset_warnings)) {
    findings.push({ severity: 'info', code: 'voice_asset_absent', message: warning });
  }
  const errored = (code: string) => findings.some((finding) => finding.severity === 'error' && finding.code === code);
  const checks = {
    spectrogram: errored('spectrogram_gate') || errored('spectrogram_missing') ? 'failed' as const : 'passed' as const,
    disclosure: errored('disclosure_missing') || errored('disclosure_mismatch') || errored('disclosure_required') ? 'failed' as const : 'passed' as const,
    publishConsent: errored('consent_missing') || errored('consent_scope') || errored('disclosure_required') || errored('contact_ref_leaked') || errored('phone_number_forbidden') ? 'failed' as const : 'passed' as const,
    chapters: errored('chapter_mismatch') || errored('show_notes_mismatch') ? 'failed' as const : 'passed' as const
  };
  const passed = findings.every((finding) => finding.severity !== 'error');
  if (passed) findings.push({ severity: 'info', code: 'episode_review_passed', message: 'Spectrogram, disclosure, publish consent, and chapters passed.' });
  return {
    schema: 'agentyankers/episode-review/v1',
    episodeId: typeof rundown?.episode_id === 'string' ? rundown.episode_id : null,
    passed,
    checks,
    audio,
    marks: verifiedMarks,
    chapters: chapterRows,
    findings
  };
}

function checkSpectrogram(quality: Record<string, unknown> | undefined, audio: EpisodeAudioMeasurement | null, fail: (code: string, message: string) => void): void {
  if (quality?.schema !== QUALITY_SCHEMA) fail('spectrogram_gate', 'quality.json schema must be agentyankers/audio-quality/v1.');
  const thresholds = asRecord(quality?.thresholds);
  if (thresholds?.profile !== VOICEMAPPER_GATE.profile
    || thresholds?.minimum_duration_seconds !== VOICEMAPPER_GATE.minimumDurationSeconds
    || thresholds?.maximum_clipping_ratio !== VOICEMAPPER_GATE.maximumClippingRatio) {
    fail('spectrogram_gate', 'quality.json must use the dlm-voicemapper balanced duration and clipping targets.');
  }
  const measurements = asRecord(quality?.measurements);
  const spectrogram = asRecord(measurements?.spectrogram);
  const reported: EpisodeAudioMeasurement | null = measurements ? {
    durationSeconds: numberOrNaN(measurements.duration_seconds),
    sampleRate: numberOrNaN(measurements.sample_rate),
    channels: numberOrNaN(measurements.channels),
    samplesPerChannel: numberOrNaN(measurements.samples_per_channel),
    rmsDbfs: measurements.rms_dbfs === null ? null : numberOrNaN(measurements.rms_dbfs),
    clippingCount: numberOrNaN(measurements.clipping_count),
    clippingRatio: numberOrNaN(quality?.clipping_ratio),
    spectrogramFrames: numberOrNaN(spectrogram?.frame_count)
  } : null;
  if (!reported || !Number.isFinite(reported.durationSeconds) || !Number.isFinite(reported.clippingRatio) || !Number.isFinite(reported.spectrogramFrames)) {
    fail('spectrogram_gate', 'quality.json is missing duration, clipping ratio, or spectrogram frame count.');
    return;
  }
  const expectedRatio = reported.samplesPerChannel > 0 && reported.channels > 0
    ? reported.clippingCount / (reported.samplesPerChannel * reported.channels) : 1;
  if (Math.abs(expectedRatio - reported.clippingRatio) > 1e-9) fail('spectrogram_gate', 'quality.json clipping ratio does not match clipping_count.');
  const warnings = gateWarnings(reported);
  const gate = asRecord(quality?.gate);
  const listed = asStrings(gate?.warnings);
  if (gate?.passed !== (warnings.length === 0) || listed.length !== warnings.length || listed.some((warning, index) => warning !== warnings[index])) {
    fail('spectrogram_gate', 'quality.json gate does not match the voicemapper spectrogram measurements.');
  }
  if (!audio) return;
  if (audio.sampleRate !== SAMPLE_RATE) fail('spectrogram_gate', 'episode.wav must be 24000 Hz.');
  const wavWarnings = gateWarnings(audio);
  if ((wavWarnings.length === 0) !== (warnings.length === 0)) fail('spectrogram_gate', 'episode.wav spectrogram gate does not match quality.json.');
  if (Math.abs(audio.durationSeconds - reported.durationSeconds) > 0.02) fail('spectrogram_gate', 'episode.wav duration does not match quality.json.');
}

function checkDisclosure(rundown: Record<string, unknown> | undefined, notes: Record<string, unknown> | undefined, markdown: string, fail: (code: string, message: string) => void): void {
  if (rundown?.disclosure_text !== RECORDING_DISCLOSURE) fail('disclosure_mismatch', 'Rundown disclosure text is missing or was replaced.');
  if (notes?.disclosure !== RECORDING_DISCLOSURE) fail('disclosure_mismatch', 'Show notes disclosure text is missing or was replaced.');
  if (!markdown.includes(RECORDING_DISCLOSURE) || !markdown.includes('## Recording disclosure')) {
    fail('disclosure_missing', 'Show notes markdown is missing the recording disclosure section.');
  }
  const segments = Array.isArray(rundown?.segments) ? rundown.segments : [];
  const disclosure = segments.filter((segment) => asRecord(segment)?.kind === 'disclosure');
  if (!disclosure.length) fail('disclosure_missing', 'Rundown is missing the recording disclosure segment.');
  if (!disclosure.some((segment) => asRecord(segment)?.text === RECORDING_DISCLOSURE)) {
    fail('disclosure_mismatch', 'Disclosure segment text does not match the required sentence.');
  }
}

function checkConsent(
  markFile: Record<string, unknown> | undefined,
  notes: Record<string, unknown> | undefined,
  ledger: Record<string, unknown> | undefined,
  rundown: Record<string, unknown> | undefined,
  markdown: string,
  fail: (code: string, message: string) => void
): Array<{ markId: string; consentId: string; scope: string }> {
  const verified: Array<{ markId: string; consentId: string; scope: string }> = [];
  if (ledger?.schema !== CONSENT_SCHEMA) fail('consent_missing', 'sessions.json must use schema agentyankers/publish-consent/v1.');
  if (rundown?.episode_id && ledger?.episode_id && ledger.episode_id !== rundown.episode_id) {
    fail('consent_missing', 'Consent ledger episode id does not match the rundown.');
  }
  const index = new Map<string, Record<string, unknown>>();
  for (const entry of Array.isArray(markFile?.marks) ? markFile.marks : []) {
    const mark = asRecord(entry);
    if (mark && typeof mark.mark_id === 'string') index.set(mark.mark_id, mark);
  }
  if (!index.size) fail('consent_missing', 'Mark index has no marks to verify.');
  const sessions = new Map<string, Record<string, unknown>>();
  for (const entry of Array.isArray(ledger?.sessions) ? ledger.sessions : []) {
    const session = asRecord(entry);
    if (session && typeof session.mark_id === 'string') sessions.set(session.mark_id, session);
  }
  const published = Array.isArray(notes?.marks) ? notes.marks : [];
  if (!published.length) fail('consent_missing', 'Show notes do not name any mark.');
  const ids = new Set<string>();
  for (const entry of published) {
    const note = asRecord(entry);
    const markId = typeof note?.mark_id === 'string' ? note.mark_id : '';
    if (!markId) {
      fail('consent_missing', 'A show note mark is missing mark_id.');
      continue;
    }
    ids.add(markId);
    verifyMark(markId, index.get(markId), sessions.get(markId), note, markdown, fail, verified);
  }
  for (const [markId, session] of sessions) {
    if (!ids.has(markId)) verifyMark(markId, index.get(markId), session, undefined, markdown, fail, verified);
  }
  return verified;
}

function verifyMark(
  markId: string,
  mark: Record<string, unknown> | undefined,
  session: Record<string, unknown> | undefined,
  note: Record<string, unknown> | undefined,
  markdown: string,
  fail: (code: string, message: string) => void,
  verified: Array<{ markId: string; consentId: string; scope: string }>
): void {
  if (!mark) {
    fail('consent_missing', `Published mark ${markId} is not in the mark index.`);
    return;
  }
  const consent = asRecord(mark.consent);
  const scope = typeof consent?.scope === 'string' ? consent.scope : '';
  const consentId = typeof consent?.consent_id === 'string' ? consent.consent_id : '';
  if (mark.opted_in !== true || consent?.opted_in !== true) {
    fail('consent_missing', `${markId} has not opted in. AgentYankers will not publish this mark.`);
  } else if (!PUBLISH_SCOPES.has(scope)) {
    fail('consent_scope', `${markId} is not consented for publication.`);
  }
  if (consent?.disclosure_accepted !== true) fail('disclosure_required', `${markId} has not accepted the recording disclosure.`);
  if (note && note.consent_id !== consentId) fail('consent_missing', `${markId} show notes consent id does not match the index.`);
  if (note && note.display_name !== mark.display_name) fail('show_notes_mismatch', `${markId} display name does not match the mark index.`);
  const contact = typeof mark.contact_ref === 'string' ? mark.contact_ref : '';
  if (contact && markdown.includes(contact)) fail('contact_ref_leaked', 'Show notes include a mark contact ref.');
  if (!session) {
    fail('consent_missing', `${markId} has no publish-consent session ledger entry.`);
    return;
  }
  const snapshot = asRecord(session.consent_snapshot);
  if (session.status !== 'recorded' || session.disclosure_played !== true) {
    fail('disclosure_required', `${markId} cannot be published without a played recording disclosure.`);
  }
  if (session.disclosure_text !== RECORDING_DISCLOSURE) fail('disclosure_required', `${markId} call ledger is missing the recording disclosure.`);
  if (snapshot?.opted_in !== true || !PUBLISH_SCOPES.has(String(snapshot?.scope)) || snapshot?.disclosure_accepted !== true || snapshot?.consent_id !== consentId) {
    fail('consent_scope', `${markId} consent snapshot does not allow publication.`);
  }
  if (consentId && scope) verified.push({ markId, consentId, scope });
}

function checkChapters(
  fileChapters: EpisodeChapter[],
  noteChapters: EpisodeChapter[],
  rundownChapters: EpisodeChapter[],
  rundown: Record<string, unknown> | undefined,
  notes: Record<string, unknown> | undefined,
  markdown: string,
  audio: EpisodeAudioMeasurement | null,
  fail: (code: string, message: string) => void
): void {
  if (!fileChapters.length) fail('chapter_mismatch', 'chapters.json has no chapters.');
  if (!sameChapters(fileChapters, noteChapters) || !sameChapters(fileChapters, rundownChapters)) {
    fail('chapter_mismatch', 'chapters.json, show notes, and rundown chapters do not match.');
  }
  if (notes?.episode_id !== rundown?.episode_id || notes?.title !== rundown?.title) {
    fail('show_notes_mismatch', 'Show notes episode id or title does not match the rundown.');
  }
  let previousEnd = 0;
  for (const item of fileChapters) {
    if (!(item.endSeconds > item.startSeconds) || item.startSeconds < previousEnd - 0.001) {
      fail('chapter_mismatch', `Chapter ${item.chapterId} times are out of order.`);
    }
    previousEnd = item.endSeconds;
    const line = `- ${timecode(item.startSeconds)} ${item.title}`;
    if (!markdown.includes(line)) fail('chapter_mismatch', `Show notes markdown is missing chapter ${item.chapterId}.`);
  }
  if (audio && fileChapters.length && Math.abs(fileChapters[fileChapters.length - 1]!.endSeconds - audio.durationSeconds) > 0.05) {
    fail('chapter_mismatch', 'The last chapter does not end with the episode.');
  }
}

function checkHighlightOverlap(rundown: Record<string, unknown> | undefined, fail: (code: string, message: string) => void): void {
  const segments = (Array.isArray(rundown?.segments) ? rundown.segments : []).map((entry) => asRecord(entry)).filter((entry): entry is Record<string, unknown> => Boolean(entry));
  const disclosure = segments.filter((segment) => segment.kind === 'disclosure');
  for (const clip of segments.filter((segment) => segment.kind === 'call_clip')) {
    for (const item of disclosure) {
      const clipStart = numberOrNaN(clip.start_seconds);
      const clipEnd = clipStart + numberOrNaN(clip.duration_seconds);
      const start = numberOrNaN(item.start_seconds);
      const end = start + numberOrNaN(item.duration_seconds);
      if (start < clipEnd && clipStart < end) fail('disclosure_required', 'A highlight overlaps the recording disclosure.');
    }
  }
}

function chaptersOf(value: unknown): EpisodeChapter[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const record = asRecord(entry);
    if (!record || typeof record.chapter_id !== 'string' || typeof record.title !== 'string') return [];
    const startSeconds = numberOrNaN(record.start_seconds);
    const endSeconds = numberOrNaN(record.end_seconds);
    if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds)) return [];
    return [{ chapterId: record.chapter_id, title: record.title, startSeconds, endSeconds }];
  });
}

function sameChapters(left: EpisodeChapter[], right: EpisodeChapter[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((item, index) => {
    const other = right[index];
    return other?.chapterId === item.chapterId && other.title === item.title
      && other.startSeconds === item.startSeconds && other.endSeconds === item.endSeconds;
  });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function numberOrNaN(value: unknown): number {
  return typeof value === 'number' ? value : Number.NaN;
}
