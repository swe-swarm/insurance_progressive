import {GlobalFonts,createCanvas} from '@napi-rs/canvas';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {sha256,digest} from './canonical.ts';

export const NARRATIVE_CAPTION_FAMILY='A2SWE Caption Noto Sans SC';
export const NARRATIVE_CAPTION_FONT_FILE=fileURLToPath(new URL('../../../template/public/fonts/NotoSansSC.ttf',import.meta.url));
export const NARRATIVE_CAPTION_FONT_RECEIPT={family:NARRATIVE_CAPTION_FAMILY,path:'template/public/fonts/NotoSansSC.ttf',sha256:sha256(readFileSync(NARRATIVE_CAPTION_FONT_FILE)),license:'SIL Open Font License 1.1',licensePath:'template/public/fonts/LICENSE.md'};
if(!GlobalFonts.has(NARRATIVE_CAPTION_FAMILY)&&!GlobalFonts.registerFromPath(NARRATIVE_CAPTION_FONT_FILE,NARRATIVE_CAPTION_FAMILY))throw new Error('narrative_caption_bundled_font_unavailable');
const measure=createCanvas(1,1).getContext('2d');
export function narrativeCaptionFont(size=32,weight=600){return `${weight} ${size}px "${NARRATIVE_CAPTION_FAMILY}"`;}
export function measureNarrativeCaptionLine(text:string,size=32,weight=600){measure.font=narrativeCaptionFont(size,weight);return measure.measureText(text).width;}
export function narrativeCaptionLines(text:string):string[]{const lines:string[]=[];let line='';for(const word of text.trim().split(/\s+/)){if(line&&`${line} ${word}`.length>100){lines.push(line);line=word;}else line=line?`${line} ${word}`:word;}if(line)lines.push(line);return lines;}
const overlays=new Map<string,{png:Buffer;dataUri:string;width:number;height:number;baselineOffset:number;lines:string[];font:typeof NARRATIVE_CAPTION_FONT_RECEIPT;cacheKey:string}>();
/** Actual pixels and geometry come from one shipped font/engine on every host, not system Arial. */
export function renderNarrativeCaptionOverlay(text:string,options:{color?:string;fontSize?:number;weight?:number;width?:number;maximumLines?:number}={}){
  return renderNarrativeTextOverlay(narrativeCaptionLines(text),options);
}
export function renderNarrativeTextOverlay(lines:string[],options:{color?:string;fontSize?:number;weight?:number;width?:number;maximumLines?:number;lineHeight?:number}={}){
  const color=options.color??'#FFFFFF',fontSize=options.fontSize??32,weight=options.weight??600,width=options.width??1690,maximumLines=options.maximumLines??2;
  const lineHeight=options.lineHeight??1.3;
  const key=digest({lines,color,fontSize,weight,width,maximumLines,lineHeight,fontSha256:NARRATIVE_CAPTION_FONT_RECEIPT.sha256});const cached=overlays.get(key);if(cached)return cached;
  if(lines.length>maximumLines||lines.some(line=>measureNarrativeCaptionLine(line,fontSize,weight)>width))throw new Error('narrative_caption_overlay_overflow');
  const height=Math.max(1,Math.ceil(fontSize*(1.4+Math.max(0,lines.length-1)*lineHeight))),canvas=createCanvas(width,height),ctx=canvas.getContext('2d');ctx.font=narrativeCaptionFont(fontSize,weight);ctx.fillStyle=color;ctx.textBaseline='alphabetic';
  lines.forEach((line,index)=>ctx.fillText(line,0,fontSize+index*fontSize*lineHeight));
  const png=canvas.toBuffer('image/png'),overlay={png,dataUri:'data:image/png;base64,'+png.toString('base64'),width,height,baselineOffset:fontSize,lines,font:NARRATIVE_CAPTION_FONT_RECEIPT,cacheKey:key};
  overlays.set(key,overlay);if(overlays.size>512)overlays.delete(overlays.keys().next().value!);return overlay;
}
