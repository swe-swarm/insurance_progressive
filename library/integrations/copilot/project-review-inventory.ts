import {opendir,readFile,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {safeRelativePath} from '../../../packages/core/src/canonical.ts';
import {safePath} from './helpers.ts';
import {projectRevisionLabels} from './project-library.ts';

export interface ProjectReviewFile {absolutePath:string;relative:string;title?:string;tags?:string[];origin:'narrative'|'native'|'revision'|'legacy-render'|'release'|'authored';captions?:string}
const media=/\.(?:mp4|webm|mov|wav|mp3|m4a|aac|flac|ogg|png|jpe?g|webp)$/i;
const video=/\.(?:mp4|webm|mov)$/i;
const ignored=new Set(['node_modules','target','cache','caches','shot-cache','frames','chunks','diagnostics','intermediates','build_production','analysis','qc','characters']);

/** Exact manifest paths lead the collection. Bounded source folders never compete with render caches for a walk limit. */
export async function projectReviewInventory(workspace:string,projectId:string,root:string){
  const physicalWorkspace=await realpath(workspace),physicalRoot=await realpath(root);
  if(!safeRelativePath(projectId)||path.relative(path.join(physicalWorkspace,'projects',projectId),physicalRoot))throw new Error('invalid_review_project');
  const candidates=new Map<string,Omit<ProjectReviewFile,'absolutePath'|'relative'>>();
  const checked=async(relative:string)=>{
    if(!safeRelativePath(relative))return;
    const logical=path.join(root,relative);
    try{const file=await safePath(workspace,logical,{mustExist:true});
      if(path.relative(path.join(physicalRoot,relative),await realpath(file))||(await stat(file)).isDirectory())return;
      return file;
    }catch{return;}
  };
  const json=async<T>(relative:string):Promise<T|undefined>=>{
    const file=await checked(relative);if(!file)return;
    try{if((await stat(file)).size>4*1024*1024)return;return JSON.parse(await readFile(file,'utf8')) as T;}catch{return;}
  };
  const add=(relative:unknown,meta:Omit<ProjectReviewFile,'absolutePath'|'relative'>)=>{
    if(typeof relative==='string'&&safeRelativePath(relative)&&media.test(relative)&&!candidates.has(relative))candidates.set(relative,meta);
  };
  const marker=await checked('release/variant-parity.json');
  if(marker){
    const {readNarrativeReview}=await import('../../../packages/core/src/narrative-review.ts');
    const review=await readNarrativeReview(root).catch(()=>undefined);
    for(const row of review?.variants??[]){
      if(!['classic','character','hybrid'].includes(row.id))continue;
      const label=row.id==='classic'?'Classic A2SWE':row.id==='character'?'Character Story':'Hybrid';
      const prefix=`release/variants/${row.id}/${review!.runId}/`;
      const captions=row.captions?.startsWith(prefix)?await checked(row.captions):undefined;
      for(const [format,file]of Object.entries(row.formats??{}))if(file?.path?.startsWith(prefix))add(file.path,{origin:'narrative',title:format==='mp4'?label:`${label} — ${format.toUpperCase()} overview`,tags:['Narrative',label,...(row.status==='ready'?['Current']:['Needs review'])],captions});
      if(row.contactSheet?.startsWith(prefix))add(row.contactSheet,{origin:'narrative',title:`${label} — contact sheet`,tags:['Narrative',label,'Contact sheet']});
      for(const file of row.attachments??[])if(file.path.startsWith(prefix)&&/\.(?:wav|mp3|m4a)$/i.test(file.path))add(file.path,{origin:'narrative',title:`${label} — narration`,tags:['Narrative',label,'Audio'],captions});
    }
  }
  const labels=await projectRevisionLabels(workspace,projectId);
  const {readNativeProductionRuns}=await import('./native-production-library.ts');
  const nativeRuns=await readNativeProductionRuns(workspace,projectId);
  for(const run of nativeRuns)for(const file of run.files)add(file.relative,{origin:'native',title:`${run.title} — Native ${file.relative.endsWith('movie.mp4')?'movie':path.posix.basename(file.relative)}`,tags:['Native production','Review',run.current?'Current canonical':'Archived canonical'],captions:run.captions});
  for(const [relative,label]of labels)add(relative,{origin:'revision',title:label.title,tags:label.tags});
  const release=await json<{outputs?:Array<{path?:string;format?:string}>}>('release/parity-manifest.json');
  for(const output of release?.outputs??[]){
    if(!output.path?.startsWith('outputs/'))continue;
    if(output.path.startsWith('outputs/remotion/')&&!video.test(output.path)&&!/(?:^|\/)audio\.(?:wav|mp3|m4a)$/i.test(output.path))continue;
    add(`release/${output.path}`,{origin:'release'});
  }
  // Legacy packages with no parity file retain their final movie and root-level deliverables.
  for(const base of ['release/outputs/remotion','outputs/remotion'])add(`${base}/dist/render.mp4`,{origin:'release'});
  async function shallow(relative:string,origin:ProjectReviewFile['origin']){
    let count=0;try{const directory=await opendir(path.join(root,relative));for await(const entry of directory){
      if(++count>1500)break;
      if(entry.isFile()&&!entry.name.startsWith('.'))add(path.posix.join(relative,entry.name),{origin});
    }}catch{/* Missing optional folders are normal. */}
  }
  for(const directory of ['','release','release/outputs','outputs','renders'])await shallow(directory,directory==='renders'?'legacy-render':directory.startsWith('release')?'release':'authored');
  try{const directories=await opendir(path.join(root,'renders'));for await(const entry of directories){
    if(entry.isDirectory()&&!entry.name.startsWith('.')&&!ignored.has(entry.name.toLowerCase())&&!['classic','character','hybrid'].includes(entry.name.toLowerCase()))await shallow(`renders/${entry.name}`,'legacy-render');
  }}catch{/* No render history yet. */}
  const specification=await json<{narrativeVariants?:{demoClips?:Array<{sourcePath?:string;clipId?:string}>}}>('canonical/generation-spec.json');
  for(const clip of specification?.narrativeVariants?.demoClips??[])add(clip.sourcePath,{origin:'authored',title:`Demo source — ${clip.clipId??path.basename(clip.sourcePath??'clip')}`,tags:['Source media','Demo']});
  let inspected=0,directories=0;
  async function authored(relative:string,depth=0){
    if(depth>6||directories++>250||inspected>=3000)return;
    try{const directory=await opendir(path.join(root,relative));for await(const entry of directory){
      if(++inspected>3000)break;
      if(entry.name.startsWith('.')||ignored.has(entry.name.toLowerCase()))continue;
      const child=path.posix.join(relative,entry.name);
      if(entry.isDirectory())await authored(child,depth+1);else if(entry.isFile())add(child,{origin:'authored',tags:['Source media']});
    }}catch{/* Optional or inaccessible source directories are omitted. */}
  }
  for(const directory of ['assets','media','source-media','recordings','episodes'])await authored(directory);
  const files:ProjectReviewFile[]=[];
  for(const [relative,meta]of candidates){const file=await checked(relative);if(file)files.push({absolutePath:file,relative,...meta});}
  const hasQc=Boolean(nativeRuns.length||marker||await checked('qc/index.json')||await checked('agent/runbook.json')||await checked('release/parity-manifest.json'));
  return {files,hasQc};
}
