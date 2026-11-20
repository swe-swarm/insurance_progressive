import {lstat,realpath} from 'node:fs/promises';
import path from 'node:path';

/** Canonicalize aliases even when the output leaf/parents do not exist; never create before checking scope. */
export async function canonicalNarrativePath(file:string):Promise<string>{
  let ancestor=path.resolve(file);const tail:string[]=[];
  for(;;){
    try{return path.join(await realpath(ancestor),...tail);}
    catch(error){if(!['ENOENT','ENOTDIR'].includes((error as NodeJS.ErrnoException).code??''))throw error;
      // A dangling link is not an absent directory that we may safely create below.
      try{const info=await lstat(ancestor);if(info.isSymbolicLink())throw new Error('narrative_dangling_path_link');if(!info.isDirectory()&&tail.length)throw new Error('narrative_path_parent_is_not_directory');}
      catch(check){if((check as NodeJS.ErrnoException).code!=='ENOENT'&&(check as NodeJS.ErrnoException).code!=='ENOTDIR')throw check;}
      const parent=path.dirname(ancestor);if(parent===ancestor)throw error;tail.unshift(path.basename(ancestor));ancestor=parent;
    }
  }
}
export function narrativePathInside(root:string,file:string):boolean{const relative=path.relative(root,file);return relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);}
export async function containedNarrativePath(root:string,file:string,errorCode:string):Promise<string>{
  const canonicalRoot=await realpath(root),target=await canonicalNarrativePath(file);
  if(!narrativePathInside(canonicalRoot,target))throw new Error(errorCode);return target;
}
