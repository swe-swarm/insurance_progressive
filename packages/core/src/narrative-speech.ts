import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { digest, sha256File } from './canonical.ts';
import { renderProjectAudio, voiceProfiles } from './media-remotion.ts';
import type { ContentIR } from './contracts.ts';
import type { PerformanceIR, SceneIR, SpeechConfig } from './bob-narrative.ts';
import type {NarrativeAsset} from './bob-narrative.ts';
import {applyNarrativePitch,applyNarrativeTempo,mixNarrativeMusic} from './narrative-audio-mix.ts';
import {conversationalSpeechWindow,energyMouthCues,conversationalGapFrames} from './narrative-performance.ts';
import { assertSpokenTranscript } from './spoken-transcript.ts';

export function runMedia(command: string, args: string[]) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60 * 60_000,
    maxBuffer: 8 * 1024 * 1024
  });
  if (result.error || result.status !== 0)
    throw new Error(command + ' failed: ' + (result.error?.message || result.stderr.slice(-2500)));
  return result.stderr;
}

interface Take {
  wav: string;
  start: number;
  end: number;
  sha256: string;
  metadata: string;
  localTempo?:Awaited<ReturnType<typeof applyNarrativeTempo>>;
}
export async function scoreNarration(
  project: string,
  directory: string,
  inputScenes: SceneIR[],
  inputPerformances: PerformanceIR[],
  fps: number,
  speech: SpeechConfig,
  voice: ContentIR['voice'],
  mixOptions: {music?:NarrativeAsset;gainDb?:number;distribution?:'internal'|'external';conversation?:boolean} = {}
) {
  const sessions = new Map<string, PerformanceIR[]>();
  const takes = new Map<string, Take>();
  const ordered = inputScenes.flatMap(scene => {
    const lines = inputPerformances.filter(item => item.sceneId === scene.sceneId);
    if (!lines.length) throw new Error('scene_has_no_performance: ' + scene.sceneId);
    return lines;
  });
  const transcript = ordered.map(item => item.text).join('\n\n');
  for (const item of ordered) {
    assertSpokenTranscript(item.text, item.utteranceId);
    const id = digest([item.voiceProfileId, item.pace, item.speakerId]);
    const group = sessions.get(id) ?? [];
    group.push(item);
    sessions.set(id, group);
  }
  assertSpokenTranscript(transcript);
  await mkdir(path.join(directory, 'speech'), { recursive: true });
  await writeFile(path.join(directory, 'speech', 'transcript.txt'), transcript);
  for (const [key, group] of sessions) {
    if (speech.provider === 'azure-speech') {
      const { synthesizeAzureUtterance } = await import('./azure-narrative-speech.ts');
      for (const item of group) {
        const wav = path.join(directory, 'speech', item.utteranceId + '.wav');
        await mkdir(path.dirname(wav), { recursive: true });
        const receipt = await synthesizeAzureUtterance(item.text, item.speakerId, speech, wav, {
          projectRoot: project
        });
        const metadata = wav + '.receipt.json';
        await writeFile(metadata, JSON.stringify(receipt, null, 2));
        let processedWav=wav,durationSeconds=receipt.durationSeconds;
        let localTempo:Awaited<ReturnType<typeof applyNarrativeTempo>>|undefined;
        if(item.pace!==1){processedWav=wav+'.tempo.wav';localTempo=await applyNarrativeTempo(wav,processedWav,item.pace);durationSeconds=localTempo.durationSeconds;}
        takes.set(item.utteranceId, {
          wav:processedWav,
          start: 0,
          end: durationSeconds,
          sha256: await sha256File(processedWav),
          metadata,
          ...(localTempo?{localTempo}:{})
        });
      }
      continue;
    }
    const lines = group.map((item) => item.text.trim().replace(/\s+/g, ' '));
    const profile = group[0].voiceProfileId;
    const settings = { narration: lines.join('\n\n'), speed: group[0].pace, pronunciations: voice.pronunciations };
    const fingerprint = digest([speech.provider, key, lines, voice.pronunciations ?? {}, voiceProfiles()]);
    const scratch = path.join(directory, 'speech', fingerprint);
    const cachedDir = path.join(scratch, 'qc', 'audio', profile);
    const wav = path.join(cachedDir, speech.provider + '.wav'),
      metadata = path.join(cachedDir, speech.provider + '.json');
    type Meta = { audioSha256: string; segments: { text: string; startSeconds: number; endSeconds: number }[] };
    let receipt: Meta | undefined;
    try {
      const existing: Meta = JSON.parse(await readFile(metadata, 'utf8'));
      if (existing.audioSha256 === (await sha256File(wav))) receipt = existing;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (!receipt) {
      await renderProjectAudio(scratch, speech.provider, profile, settings);
      receipt = JSON.parse(await readFile(metadata, 'utf8')) as Meta;
    }
    const hash = await sha256File(wav);
    if (receipt.audioSha256 !== hash || receipt.segments.length !== group.length)
      throw new Error('narration_take_mismatch');
    for (const [index, item] of group.entries()) {
      const s = receipt.segments[index];
      if (s.text !== lines[index] || s.endSeconds <= s.startSeconds) throw new Error('narration_utterance_mismatch');
      takes.set(item.utteranceId, { wav, start: s.startSeconds, end: s.endSeconds, sha256: hash, metadata });
    }
  }
  const scenes: SceneIR[] = [],
    performances: PerformanceIR[] = [];
  const receipts = [],
    chunks = [];
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  let cursor = 0;
  const gap = Math.max(1, Math.round(fps * 0.16));
  await mkdir(path.join(directory, 'audio'), { recursive: true });
  for (const [n, scene] of inputScenes.entries()) {
    const sceneStart = cursor;
    const utterances = inputPerformances.filter((item) => item.sceneId === scene.sceneId);
    for (const [j, item] of utterances.entries()) {
      const take = takes.get(item.utteranceId)!;
      let takeWav=take.wav,takeStart=take.start,takeEnd=take.end;
      let pitch:Awaited<ReturnType<typeof applyNarrativePitch>>|undefined;
      if(item.pitchSemitones!==0){
        takeWav=path.join(directory,'audio','processed',digest([take.sha256,take.start,take.end,item.pitchSemitones])+'.wav');
        pitch=await applyNarrativePitch(take.wav,takeWav,item.pitchSemitones,{startSeconds:take.start,endSeconds:take.end});
        takeStart=0;takeEnd=pitch.durationSeconds;
      }
      const delivery=mixOptions.conversation?await conversationalSpeechWindow(takeWav,takeStart,takeEnd):undefined;
      const envelopeOffset=delivery?delivery.startSeconds-takeStart:0;
      if(delivery){takeStart=delivery.startSeconds;takeEnd=delivery.endSeconds;}
      const frames = Math.ceil((mixOptions.conversation?takeEnd-takeStart:take.end-take.start) * fps),
        lead = j === 0 ? mixOptions.conversation?Math.max(1,Math.round(fps*.12)):gap : 0;
      const tail=mixOptions.conversation?conversationalGapFrames(item.text,fps):gap;
      let mouthTiming: {path:string;sha256:string;method:string}|undefined;
      if(delivery){const file=path.join(directory,'audio','mouth',item.utteranceId+'.json');await mkdir(path.dirname(file),{recursive:true});const document={...energyMouthCues(delivery.samples,delivery.sampleRate,envelopeOffset,frames,fps),sourceWavSha256:delivery.sourceSha256,utteranceId:item.utteranceId};await writeFile(file,JSON.stringify(document,null,2)+'\n');mouthTiming={path:file,sha256:await sha256File(file),method:document.method};}
      const adjusted = { ...item, startFrame: cursor + lead, durationFrames: frames, phonemeTimingRef: mouthTiming?.path??null };
      performances.push(adjusted);
      const extra =
        scene.demoClipRef && j === utterances.length - 1
          ? Math.max(0, scene.durationFrames - (cursor - sceneStart) - lead - frames - tail)
          : 0;
      const length = lead + frames + tail + extra;
      const chunk = path.join(directory, 'audio', String(n) + '-' + String(j) + '.wav');
      const filter =
        'atrim=start=' +
        takeStart +
        ':end=' +
        takeEnd +
        ',asetpts=PTS-STARTPTS,adelay=' +
        Math.round((1000 * lead) / fps) +
        ':all=1,apad,atrim=end_sample=' +
        Math.round((length * 48000) / fps);
      runMedia(ffmpeg, [
        '-loglevel',
        'error',
        '-y',
        '-i',
        takeWav,
        '-af',
        filter,
        '-ar',
        '48000',
        '-ac',
        '2',
        '-c:a',
        'pcm_s16le',
        chunk
      ]);
      chunks.push('file ' + path.basename(chunk));
      receipts.push({
        utteranceId: item.utteranceId,
        speakerId: item.speakerId,
        voiceProfileId: item.voiceProfileId,
        text: item.text,
        startFrame: adjusted.startFrame,
        durationFrames: frames,
        sourceSha256: take.sha256,
        metadata: path.relative(directory, take.metadata).split(path.sep).join('/'),
        ...(pitch?{appliedPitch:pitch}:{}),
        ...(take.localTempo?{appliedTempo:take.localTempo}:{})
        ,...(delivery?{conversation:{trimStartSeconds:delivery.trimStartSeconds,trimEndSeconds:delivery.trimEndSeconds,thresholdDbfs:delivery.thresholdDbfs,safetyLeadSeconds:delivery.safetyLeadSeconds,safetyTailSeconds:delivery.safetyTailSeconds,leadFrames:lead,responseGapFrames:tail},mouthTiming:{...mouthTiming,path:path.relative(directory,mouthTiming!.path).split(path.sep).join('/')}}:{})
      });
      cursor += length;
    }
    scenes.push({ ...scene, startFrame: sceneStart, durationFrames: cursor - sceneStart });
  }
  const list = path.join(directory, 'audio', 'sequence.txt'),
    audio = path.join(directory, 'audio', 'narration.wav');
  await writeFile(list, chunks.join('\n') + '\n');
  runMedia(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', list, '-c:a', 'pcm_s16le', audio]);
  let finalAudio=audio;
  let musicMix:Awaited<ReturnType<typeof mixNarrativeMusic>>|undefined;
  if(mixOptions.music){finalAudio=path.join(directory,'audio','narration-mixed.wav');musicMix=await mixNarrativeMusic(audio,mixOptions.music,finalAudio,{projectRoot:project,gainDb:mixOptions.gainDb,distribution:mixOptions.distribution});}
  await writeFile(
    path.join(directory, 'audio', 'performance-receipt.json'),
    JSON.stringify(
      { fps, totalFrames: cursor, provider: speech.provider, utterances: receipts, sha256: await sha256File(finalAudio),...(musicMix?{musicMix}:{}) },
      null,
      2
    )
  );
  return { scenes, performances, audio:finalAudio, totalFrames: cursor };
}
