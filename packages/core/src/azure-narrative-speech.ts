/** Azure REST contract: https://learn.microsoft.com/en-us/azure/ai-services/speech-service/rest-text-to-speech */
import { mkdir, readFile, writeFile, rename, rmdir, realpath, copyFile } from 'node:fs/promises';
import path from 'node:path';
import {containedNarrativePath} from './narrative-paths.ts';
import { randomUUID } from 'node:crypto';
import { digest, sha256, sha256File } from './canonical.ts';
import { readGenerationSpec, validateBobContract } from './bob-narrative.ts';
import type { SpeechConfig } from './bob-narrative.ts';

export interface AzureSpeechReceipt {
  schemaVersion: '1.0.0';
  provider: 'azure-speech';
  requestId: string;
  requestKey: string;
  speakerId: string;
  voiceId: string;
  region: string;
  endpoint: string;
  credentialRef: string;
  consentDigest: string;
  transfer: 'text-only';
  textSha256: string;
  textCharacters: number;
  billableCharacterUpperBound: number;
  estimatedCostUsd: number;
  costBasis: 'configured rate; upper-bound SSML characters; not an invoice';
  configuredRateUsdPerMillionCharacters: number;
  budgetLimitUsd: number;
  durationSeconds: number;
  sampleRate: 48000;
  channels: 2;
  audioSha256: string;
  peakDbfs: number;
  sourceOutputFormat: 'riff-48khz-16bit-mono-pcm';
  status: 'completed';
}
interface Reservation {
  requestKey: string;
  requestId: string;
  costNanos: number;
  textSha256: string;
  speakerId: string;
  voiceId: string;
  consentDigest: string;
  state: 'reserved' | 'completed' | 'uncertain';
  createdAt: string;
  receipt?: AzureSpeechReceipt;
}
interface Ledger {
  schemaVersion: '1.0.0';
  currency: 'USD';
  pricing: 'estimated';
  requests: Reservation[];
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const xml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
async function atomic(file: string, value: unknown) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n');
  await rename(temporary, file);
}
async function locked<T>(directory: string, operation: () => Promise<T>): Promise<T> {
  const lock = path.join(directory, 'azure-budget.lock'),
    deadline = Date.now() + 30000;
  while (true) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (Date.now() > deadline) throw new Error('azure_budget_lock_busy');
      await wait(40);
    }
  }
  try {
    return await operation();
  } finally {
    await rmdir(lock);
  }
}
async function projectOf(outWav: string, explicit?: string) {
  if (explicit) return realpath(path.resolve(explicit));
  let current = path.dirname(path.resolve(outWav));
  while (true) {
    try {
      await readFile(path.join(current, 'canonical/generation-spec.json'));
      return realpath(current);
    } catch {}
    const parent = path.dirname(current);
    if (parent === current) throw new Error('azure_speech_project_scope_required');
    current = parent;
  }
}
function stereoPcm(source: Buffer) {
  if (source.length < 44 || source.toString('ascii', 0, 4) !== 'RIFF' || source.toString('ascii', 8, 12) !== 'WAVE')
    throw new Error('azure_speech_invalid_wav');
  let offset = 12,
    format: { tag: number; channels: number; sampleRate: number; bits: number } | undefined,
    data: Buffer | undefined;
  while (offset + 8 <= source.length) {
    const id = source.toString('ascii', offset, offset + 4),
      size = source.readUInt32LE(offset + 4);
    if (offset + 8 + size > source.length) throw new Error('azure_speech_truncated_wav');
    if (id === 'fmt ') {
      if (size < 16) throw new Error('azure_speech_invalid_wav_format');
      format = {
        tag: source.readUInt16LE(offset + 8),
        channels: source.readUInt16LE(offset + 10),
        sampleRate: source.readUInt32LE(offset + 12),
        bits: source.readUInt16LE(offset + 22)
      };
    }
    if (id === 'data') data = source.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  if (
    !format ||
    format.tag !== 1 ||
    format.channels !== 1 ||
    format.sampleRate !== 48000 ||
    format.bits !== 16 ||
    !data?.length ||
    data.length % 2
  )
    throw new Error('azure_speech_expected_48k_pcm16_mono');
  const frames = data.length / 2;
  if (frames / 48000 > 600) throw new Error('azure_speech_output_exceeds_10_minutes');
  const stereo = Buffer.alloc(44 + frames * 4);
  stereo.write('RIFF');
  stereo.writeUInt32LE(stereo.length - 8, 4);
  stereo.write('WAVEfmt ', 8);
  stereo.writeUInt32LE(16, 16);
  stereo.writeUInt16LE(1, 20);
  stereo.writeUInt16LE(2, 22);
  stereo.writeUInt32LE(48000, 24);
  stereo.writeUInt32LE(192000, 28);
  stereo.writeUInt16LE(4, 32);
  stereo.writeUInt16LE(16, 34);
  stereo.write('data', 36);
  stereo.writeUInt32LE(frames * 4, 40);
  let peak = 0;
  for (let i = 0; i < frames; i++) {
    const value = data.readInt16LE(i * 2);
    peak = Math.max(peak, Math.abs(value) / 32768);
    stereo.writeInt16LE(value, 44 + i * 4);
    stereo.writeInt16LE(value, 46 + i * 4);
  }
  if (peak === 0) throw new Error('azure_speech_silent_response');
  return { bytes: stereo, durationSeconds: frames / 48000, peakDbfs: 20 * Math.log10(peak) };
}

/** No visual/audio asset leaves the project. Budget reservations span all branches and survive uncertain failures. */
export async function synthesizeAzureUtterance(
  text: string,
  speakerId: string,
  speechConfig: SpeechConfig,
  outWav: string,
  options: { projectRoot?: string; fetch?: typeof globalThis.fetch } = {}
): Promise<AzureSpeechReceipt> {
  validateBobContract('SpeechConfig', speechConfig);
  const consent = speechConfig.azureConsent,
    role = speechConfig.roleVoices?.find((role) => role.speakerId === speakerId);
  if (
    speechConfig.provider !== 'azure-speech' ||
    !consent?.approved ||
    consent.textOnly !== true ||
    !consent.approvedBy.trim() ||
    !Number.isFinite(Date.parse(consent.approvedAt)) ||
    speechConfig.costRecordingRequired !== true ||
    speechConfig.voiceClone !== false ||
    !speechConfig.credentialRef ||
    !speechConfig.region ||
    !speechConfig.costPerMillionCharactersUsd ||
    !Number.isFinite(speechConfig.costPerMillionCharactersUsd)
  )
    throw new Error('azure_speech_explicit_project_consent_required');
  if (!role?.azureVoiceId || !/^[a-z]{2}-[A-Z]{2}-[A-Za-z0-9:-]+Neural$/.test(role.azureVoiceId))
    throw new Error('azure_speech_stock_role_voice_required');
  if (typeof text !== 'string' || !text.trim() || text.length > 20000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
    throw new Error('azure_speech_invalid_text');
  const project = await projectOf(outWav, options.projectRoot),
    saved = await readGenerationSpec(project);
  if (
    !saved.narrativeVariants.enabled ||
    !saved.narrativeVariants.speech ||
    digest(saved.narrativeVariants.speech) !== digest(speechConfig)
  )
    throw new Error('azure_speech_consent_not_persisted_for_project');
  const key = process.env[speechConfig.credentialRef];
  if (!key) throw new Error('azure_speech_credential_unavailable');
  const target = await containedNarrativePath(project,outWav,'azure_speech_output_outside_project');
  const directory = await containedNarrativePath(project,path.join(project, 'qc/speech'),'azure_speech_output_link_outside_project'),
    takes = await containedNarrativePath(project,path.join(directory, 'azure-takes'),'azure_speech_output_link_outside_project');
  await mkdir(takes, { recursive: true });
  const ledgerFile = await containedNarrativePath(project,path.join(directory, 'azure-budget.json'),'azure_speech_output_link_outside_project');
  const load = async (): Promise<Ledger> => {
    try {
      const ledger = JSON.parse(await readFile(ledgerFile, 'utf8')) as Ledger;
      if (
        ledger.schemaVersion !== '1.0.0' ||
        !Array.isArray(ledger.requests) ||
        ledger.requests.some((item) => !Number.isSafeInteger(item.costNanos) || item.costNanos < 0)
      )
        throw new Error('invalid_azure_budget_ledger');
      return ledger;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { schemaVersion: '1.0.0', currency: 'USD', pricing: 'estimated', requests: [] };
      throw error;
    }
  };
  const endpoint = `https://${speechConfig.region}.tts.speech.microsoft.com/cognitiveservices/v1`,
    voiceId = role.azureVoiceId;
  const ssml = `<speak version="1.0" xml:lang="${voiceId.slice(0, 5)}"><voice name="${xml(voiceId)}">${xml(text)}</voice></speak>`;
  // UTF-8 bytes conservatively upper-bound text/code-unit and inner-SSML character counts.
  const billableCharacterUpperBound = Buffer.byteLength(ssml, 'utf8');
  const costNanos = Math.ceil(((billableCharacterUpperBound * speechConfig.costPerMillionCharactersUsd) / 1e6) * 1e9),
    budgetNanos = Math.floor(consent.costBudgetUsd * 1e9);
  if (!Number.isSafeInteger(costNanos) || !Number.isSafeInteger(budgetNanos))
    throw new Error('azure_speech_cost_out_of_range');
  const consentDigest = digest(consent),
    textSha256 = sha256(text),
    requestKey = digest({ provider: 'azure-speech', endpoint, voiceId, speakerId, textSha256, consentDigest });
  const requestId = randomUUID();
  const reservation = await locked(directory, async () => {
    const ledger = await load(),
      previous = ledger.requests.find((item) => item.requestKey === requestKey);
    if (previous) return { created: false, item: previous };
    if (ledger.requests.reduce((sum, item) => sum + item.costNanos, 0) + costNanos > budgetNanos)
      throw new Error('azure_speech_project_budget_exceeded');
    const item: Reservation = {
      requestKey,
      requestId,
      costNanos,
      textSha256,
      speakerId,
      voiceId,
      consentDigest,
      state: 'reserved',
      createdAt: new Date().toISOString()
    };
    ledger.requests.push(item);
    await atomic(ledgerFile, ledger);
    return { created: true, item };
  });
  const cache = await containedNarrativePath(project,path.join(takes, `${requestKey}.wav`),'azure_speech_output_link_outside_project');
  const publish = async (receipt: AzureSpeechReceipt) => {
    if ((await sha256File(cache)) !== receipt.audioSha256) throw new Error('azure_speech_cached_audio_digest_mismatch');
    await mkdir(path.dirname(target), { recursive: true });
    const physicalParent = await realpath(path.dirname(target));
    if (
      path.relative(project, physicalParent).startsWith('..') ||
      path.isAbsolute(path.relative(project, physicalParent))
    )
      throw new Error('azure_speech_output_link_outside_project');
    await copyFile(cache, target);
    await atomic(`${target}.speech.json`, receipt);
    return receipt;
  };
  if (!reservation.created) {
    let item = reservation.item;
    const deadline = Date.now() + 150000;
    while (item.state === 'reserved' && Date.now() < deadline) {
      await wait(40);
      item = (await locked(directory, load)).requests.find((item) => item.requestKey === requestKey)!;
    }
    if (item.state !== 'completed' || !item.receipt) throw new Error('azure_speech_prior_request_uncertain_or_pending');
    return publish(item.receipt);
  }
  try {
    const response = await (options.fetch ?? globalThis.fetch)(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'riff-48khz-16bit-mono-pcm',
        'User-Agent': 'a2swe-original-character-narrative'
      },
      body: ssml,
      signal: AbortSignal.timeout(120000)
    });
    if (!response.ok) throw new Error('azure_speech_provider_rejected');
    const maximum = 64 * 1024 * 1024;
    if (Number(response.headers.get('content-length')) > maximum) throw new Error('azure_speech_response_too_large');
    const raw = Buffer.from(await response.arrayBuffer());
    if (raw.length > maximum) throw new Error('azure_speech_response_too_large');
    const audio = stereoPcm(raw);
    const receipt: AzureSpeechReceipt = {
      schemaVersion: '1.0.0',
      provider: 'azure-speech',
      requestId,
      requestKey,
      speakerId,
      voiceId,
      region: speechConfig.region,
      endpoint,
      credentialRef: speechConfig.credentialRef,
      consentDigest,
      transfer: 'text-only',
      textSha256,
      textCharacters: text.length,
      billableCharacterUpperBound,
      estimatedCostUsd: costNanos / 1e9,
      configuredRateUsdPerMillionCharacters: speechConfig.costPerMillionCharactersUsd,
      costBasis: 'configured rate; upper-bound SSML characters; not an invoice',
      budgetLimitUsd: consent.costBudgetUsd,
      durationSeconds: audio.durationSeconds,
      sampleRate: 48000,
      channels: 2,
      audioSha256: sha256(audio.bytes),
      peakDbfs: audio.peakDbfs,
      sourceOutputFormat: 'riff-48khz-16bit-mono-pcm',
      status: 'completed'
    };
    const temporary = `${cache}.${requestId}.tmp`;
    await writeFile(temporary, audio.bytes, { flag: 'wx' });
    await rename(temporary, cache);
    await locked(directory, async () => {
      const ledger = await load(),
        item = ledger.requests.find((item) => item.requestKey === requestKey)!;
      item.state = 'completed';
      item.receipt = receipt;
      await atomic(ledgerFile, ledger);
    });
    return publish(receipt);
  } catch {
    await locked(directory, async () => {
      const ledger = await load(),
        item = ledger.requests.find((item) => item.requestKey === requestKey)!;
      if (item.state !== 'completed') item.state = 'uncertain';
      await atomic(ledgerFile, ledger);
    });
    // Provider bodies/headers and exception messages may contain credentials or private text. Never echo them.
    throw new Error('azure_speech_request_failed_reservation_retained');
  }
}
