import {readFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const execute=promisify(execFile);
if(process.argv.includes('--help')){
  console.log('node scripts/check-runtime.mjs [--models]\nRead-only imports and installed-tool probes; --models also streams the pinned local model hashes. No installation, model download, authentication or inference.');
  process.exit(0);
}
if(process.argv.slice(2).some(arg=>arg!=='--models'))throw new Error('unsupported_runtime_check_option');
const verifyModels=process.argv.includes('--models');
const report={schemaVersion:'1.0.0',node:{version:process.version,pass:Number(process.versions.node.split('.')[0])===26},
  modules:[],sdk:{pass:false},tools:[],renderer:{pass:false},models:[],authenticationChecked:false};
for(const name of ['yaml','ajv','sharp','@napi-rs/canvas']){
  try{await import(name);report.modules.push({name,pass:true});}catch{report.modules.push({name,pass:false,error:'import_failed'});}
}
try{
  const integration=path.join(root,'library/integrations/copilot');
  const require=createRequire(path.join(integration,'package.json'));
  const declared=JSON.parse(await readFile(path.join(integration,'package.json'),'utf8'));
  const name='@microsoft/copilot-sdk';
  const sdk=await import(pathToFileURL(require.resolve(name)).href);
  report.sdk={name,declaredVersion:declared.dependencies?.[name],pass:typeof sdk.CopilotClient==='function',authentication:'Not checked; sign in separately.'};
}catch{report.sdk={name:'@microsoft/copilot-sdk',pass:false,error:'integration_sdk_import_failed'};}
for(const name of ['ffmpeg','ffprobe','git']){
  try{const result=await execute(name,[name==='git'?'--version':'-version'],{windowsHide:true,timeout:15000,maxBuffer:128*1024});
    report.tools.push({name,pass:true,version:result.stdout.split(/\r?\n/)[0]});
  }catch{report.tools.push({name,pass:false,error:'executable_probe_failed'});}
}
const python=process.env.A2SWE_PYTHON||path.join(root,'.a2swe','speech315',process.platform==='win32'?'python.exe':'bin/python');
const pythonCode=`import importlib,importlib.metadata,json,sys
from pathlib import Path
root=Path(sys.argv[1]);sys.path.insert(0,str(root/'scripts'))
result={'version':sys.version.split()[0],'modules':[],'pass':True}
try:
 import speech_runtime as runtime
 runtime.configure_native_libraries()
except Exception as error:
 result['configurationError']=type(error).__name__;result['pass']=False
for name in ['numpy','scipy','soundfile','onnxruntime','PIL','pymupdf','kokoro','kokoro_onnx','misaki','torch','spacy','tokenizers']:
 try:
  module=importlib.import_module(name)
  distribution={'PIL':'Pillow','pymupdf':'PyMuPDF','kokoro_onnx':'kokoro-onnx'}.get(name,name)
  result['modules'].append({'name':name,'pass':True,'version':importlib.metadata.version(distribution)})
 except Exception as error:
  result['modules'].append({'name':name,'pass':False,'error':type(error).__name__});result['pass']=False
try:
 import onnxruntime
 result['providers']=onnxruntime.get_available_providers()
 if 'CPUExecutionProvider' not in result['providers']:result['pass']=False
 runtime.fork_provenance(root,'kokoro_onnx');result['forkProvenanceVerified']=True
except Exception as error:
 result['provenanceError']=type(error).__name__;result['pass']=False
if sys.version_info[:2]!=(3,15):result['pass']=False
print(json.dumps(result))`;
try{
  const result=await execute(python,['-I','-c',pythonCode,path.join(root,'template')],{windowsHide:true,timeout:120000,maxBuffer:512*1024,
    env:{...process.env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1'}});
  report.renderer=JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
}catch(error){report.renderer={pass:false,error:error.killed?'renderer_import_probe_timed_out':error.code==='ENOENT'?'renderer_executable_missing':'renderer_import_probe_failed',expectedPython:'3.15',
  ...(error.code?{exitCode:error.code}:{}),...(error.killed?{timeoutMs:120000}:{})};}
const registry=JSON.parse(await readFile(path.join(root,'library/assets/speech/models.json'),'utf8'));
const semantic=JSON.parse(await readFile(path.join(root,'library/assets/semantic/models.json'),'utf8'));
const semanticAssets=Object.entries(semantic.models['a2swe-sentence-embedding'].files).map(([key,value])=>[`a2swe-sentence-embedding/${key}`,value]);
for(const [name,entry]of [...Object.entries(registry.models),...semanticAssets]){
  const configured=process.env[name]||entry.path;
  const file=configured.startsWith('~/')?path.join(homedir(),configured.slice(2)):configured;
  try{
    const info=await stat(file);let verified=false;
    if(verifyModels){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);verified=hash.digest('hex')===entry.sha256;}
    report.models.push({name,file:path.basename(file),bytes:info.size,present:info.isFile(),hashVerified:verified,expectedSha256:entry.sha256});
  }catch{report.models.push({name,file:path.basename(file),present:false,hashVerified:false,expectedSha256:entry.sha256});}
}
report.modelHashesRequested=verifyModels;
report.pass=report.node.pass&&report.modules.every(item=>item.pass)&&report.sdk.pass&&report.tools.every(item=>item.pass)&&report.renderer.pass
  &&report.models.every(item=>item.present&&(!verifyModels||item.hashVerified));
console.log(JSON.stringify(report,null,2));
if(!report.pass)process.exitCode=1;
