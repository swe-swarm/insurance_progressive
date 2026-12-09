"""Native production: actual offline Misaki G2P -> Kokoro ONNX CPU inference; no engine fallback."""
import os, sys, json, hashlib, importlib.metadata, re
from pathlib import Path
os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1', HF_HUB_DISABLE_PROGRESS_BARS='1', OMP_NUM_THREADS='4')
root=Path(sys.argv[1]).resolve(); job=json.loads(Path(sys.argv[2]).read_text(encoding='utf-8')); out=Path(sys.argv[3]).resolve()
if sys.version_info[:2]!=(3,15): raise RuntimeError('Managed Python 3.15 required')
sys.path.insert(0,str(root/'template'/'scripts'))
import speech_runtime
speech_runtime.configure_native_libraries()
import numpy as np, soundfile as sf, torch, onnxruntime as ort
from kokoro import KPipeline
from kokoro_onnx import Kokoro
import misaki.en
sha=lambda p:hashlib.file_digest(Path(p).open('rb'),'sha256').hexdigest()
registry=json.loads((root/'library/assets/speech/models.json').read_text())['models']
models={}
for key in ('KOKORO_ONNX_MODEL','KOKORO_ONNX_VOICES'):
    path=Path(os.environ.get(key) or registry[key]['path']).expanduser().resolve()
    if not path.is_file() or sha(path)!=registry[key]['sha256']: raise RuntimeError('Speech model digest mismatch: '+key)
    models[key]={'path':str(path),'sha256':sha(path)}
forks=speech_runtime.fork_provenance(root/'template','kokoro_onnx')
profiles=json.loads((root/'library/assets/speech/voice-profiles.json').read_text())
profile=next((p for p in profiles['profiles'] if p['id']==job['voiceId']),None)
if not profile: raise RuntimeError('Unknown selected voice')
recipe=profile.get('blend') or [{'voiceId':profile.get('voiceId',profile['id']),'weight':1}]
# Catalogue recipes use {parts:[...]} in some versions. Reject malformed entries; never substitute a stock voice.
if isinstance(recipe,dict): recipe=recipe['parts']
with np.load(models['KOKORO_ONNX_VOICES']['path'],allow_pickle=False) as bank:
    voice=None
    for part in recipe:
        v=np.asarray(bank[part['voiceId']],dtype=np.float32)
        voice=v*float(part['weight']) if voice is None else voice+v*float(part['weight'])
if not np.isfinite(voice).all(): raise RuntimeError('Invalid voice tensor')
torch.set_num_threads(4)
g2p_calls=[]; inference=[]; sessions=[]
original_init=ort.InferenceSession.__init__
def actual_session(self,path,*args,**kwargs):
    kwargs['providers']=['CPUExecutionProvider']
    original_init(self,path,*args,**kwargs)
    sessions.append({'modelSha256':sha(path),'providers':self.get_providers()})
ort.InferenceSession.__init__=actual_session
original_g2p=misaki.en.G2P.__call__
def actual_g2p(self,text,*args,**kwargs):
    result=original_g2p(self,text,*args,**kwargs);g2p_calls.append({'text':text,'phonemes':result[0]});return result
misaki.en.G2P.__call__=actual_g2p
original_run=ort.InferenceSession.run
def actual_run(self,names,inputs,*args,**kwargs):
    result=original_run(self,names,inputs,*args,**kwargs);inference.append({'inputSha256':{k:hashlib.sha256(np.asarray(v).tobytes()).hexdigest() for k,v in inputs.items()},'outputSha256':[hashlib.sha256(np.asarray(v).tobytes()).hexdigest() for v in result]});return result
ort.InferenceSession.run=actual_run
os.environ['ONNX_PROVIDER']='CPUExecutionProvider'
model=Kokoro(models['KOKORO_ONNX_MODEL']['path'],models['KOKORO_ONNX_VOICES']['path'])
pipeline=KPipeline(lang_code=profile['language'],repo_id='hexgrad/Kokoro-82M',model=False)
parts=[np.zeros(2400,dtype=np.float32)];cursor=2400;segments=[]
replacements=job.get('pronunciations') or {}; replacements={**profiles.get('pronunciations',{}),**replacements}
pattern=re.compile(r'(?<!\w)(?:'+'|'.join(re.escape(k) for k in sorted(replacements,key=len,reverse=True))+r')(?!\w)',re.I) if replacements else None
lookup={k.casefold():v for k,v in replacements.items()}
for index,segment in enumerate(job['segments']):
    text=segment['text'];spoken=pattern.sub(lambda m:lookup[m[0].casefold()],text) if pattern else text
    chunks=[];phonemes=[]
    for chunk in pipeline(spoken):
        if not chunk.phonemes:raise RuntimeError('Misaki empty phonemes')
        if set(chunk.phonemes)-set(model.tokenizer.vocab):raise RuntimeError('Unsupported pronunciation phonemes')
        samples,rate=model.create(chunk.phonemes,voice=voice,speed=job['speed'],is_phonemes=True,trim=False,sentence_pause=0,clause_pause=0)
        if rate!=24000:raise RuntimeError('Unexpected model sample rate')
        chunks.append(np.asarray(samples,dtype=np.float32));phonemes.append(chunk.phonemes)
    if not chunks:raise RuntimeError('No synthesized speech')
    samples=np.concatenate(chunks)
    # Preserve interior timing. Only remove exterior dead air while retaining safety margins.
    window=240;energy=np.array([np.sqrt(np.mean(samples[n:n+window]**2)) for n in range(0,len(samples),window)])
    active=np.flatnonzero(energy>10**(-48/20))
    if not len(active):raise RuntimeError('No audible speech')
    first=max(0,int(active[0]*window)-1920);last=min(len(samples),int((active[-1]+1)*window)+2400);samples=samples[first:last]
    if not np.isfinite(samples).all() or np.max(np.abs(samples))>1:raise RuntimeError('Invalid inference PCM')
    start=cursor/24000;parts.append(samples);cursor+=len(samples)
    segments.append({**segment,'spokenText':spoken,'startSeconds':start,'endSeconds':cursor/24000,'phonemes':phonemes,'isPhonemes':True,'trimStartSeconds':first/24000})
    silence=np.zeros(5280,dtype=np.float32);parts.append(silence);cursor+=len(silence)
audio=np.concatenate(parts);sf.write(out,audio,24000,subtype='PCM_16')
if not g2p_calls or len(inference)<len(segments) or not sessions:raise RuntimeError('Actual G2P/inference evidence missing')
receipt={'schemaVersion':'1.0.0','engine':'kokoro_onnx','phonemizer':'misaki','voiceId':job['voiceId'],'speed':job['speed'],'voiceTensorSha256':hashlib.sha256(voice.tobytes()).hexdigest(),'models':models,'sessions':sessions,'providers':sessions[0]['providers'],'forks':forks,'modules':{name:{'version':importlib.metadata.version(name),'path':str(importlib.import_module(name.replace('-','_')).__file__),'sha256':sha(importlib.import_module(name.replace('-','_')).__file__)} for name in ('kokoro','kokoro-onnx','misaki','onnxruntime')},'actualMisakiCalls':g2p_calls,'actualInferenceCalls':inference,'segments':segments,'durationSeconds':len(audio)/24000,'rawAudioSha256':sha(out),'producerSha256':sha(__file__),'pythonVersion':sys.version,'noEngineFallback':True,'captionAlignment':'utterance timing; proportional chunk subdivision, not forced word alignment'}
Path(str(out)+'.json').write_text(json.dumps(receipt,indent=2),encoding='utf-8')
model.voices.close()
