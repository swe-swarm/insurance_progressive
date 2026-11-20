import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {sha256File} from '../../../packages/core/src/canonical.ts';
import {containedNarrativePath} from '../../../packages/core/src/narrative-paths.ts';
import {safePath, writeJsonAtomic} from './helpers.ts';
import {projectRoot} from './project-audience.ts';
import {readProjectVideoContexts} from './video-context.ts';
import type {VideoDesignReview, VideoContextManifest} from './video-context.types.ts';

async function reviewFile(root: string, id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid video context ID');
  return containedNarrativePath(root, path.join(root,'agent','research','video-context-notes',id+'.json'), 'video_review_outside_project');
}
export async function readDesignReview(root:string, context:VideoContextManifest) {
  const file = await reviewFile(root,context.contextId);
  try {
    const review = JSON.parse(await readFile(file,'utf8')) as VideoDesignReview;
    const manifest = await safePath(root, context.artifacts.manifest, {mustExist:true});
    if (review.contextId===context.contextId && review.projectId===context.projectId && review.manifestSha256===await sha256File(manifest)) return review;
  } catch(error) { if((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
export async function saveDesignReview(workspace:string, projectId:string, contextId:string, value:Record<string,unknown>) {
  const root=await projectRoot(workspace,projectId);
  const file=await reviewFile(root,contextId);
  const context=(await readProjectVideoContexts(workspace,projectId)).contexts.find(item=>item.contextId===contextId);
  if(!context) throw new Error('Video context no longer exists in this project');
  const field=(key:string,max:number)=>{
    const text=value[key];
    if(typeof text!=='string'||text.length>max)throw new Error('Invalid video review field: '+key);
    return text.trim();
  };
  const reviewer=field('reviewer',100), appearance=field('appearance',2000), tone=field('tone',2000), roles=field('roles',2000);
  if(!reviewer||!(appearance||tone||roles))throw new Error('Enter a reviewer and at least one observation');
  const frameSha256=value.frameSha256 ?? null;
  if(frameSha256!==null && (typeof frameSha256!=='string' || ![...context.frames,context.thumbnail].some(frame=>frame?.sha256===frameSha256)))
    throw new Error('Selected image is outside this video context');
  const manifest=await safePath(root,context.artifacts.manifest,{mustExist:true});
  const review:VideoDesignReview={projectId,contextId,manifestSha256:await sha256File(manifest),frameSha256,reviewer,appearance,tone,roles,reviewedAt:new Date().toISOString()};
  await writeJsonAtomic(file,review);
  return review;
}
