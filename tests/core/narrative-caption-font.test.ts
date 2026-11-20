import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {measureNarrativeCaptionLine,renderNarrativeCaptionOverlay,renderNarrativeTextOverlay,NARRATIVE_CAPTION_FONT_RECEIPT} from '../../packages/core/src/narrative-caption-font.ts';

test('shipped licensed caption font supplies the same measured geometry and actual cached glyph pixels',async(t)=>{
  const text='Working evidence review',width=measureNarrativeCaptionLine(text);
  assert.ok(Math.abs(width-348.22)<.05,'Bundled face geometry must not change with installed host fonts');
  const overlay=renderNarrativeCaptionOverlay(text),again=renderNarrativeCaptionOverlay(text);
  assert.strictEqual(overlay,again);assert.strictEqual(overlay.png,again.png);
  assert.match(NARRATIVE_CAPTION_FONT_RECEIPT.sha256,/^[a-f0-9]{64}$/);assert.match(overlay.font.license,/Open Font License/);
  const image=await loadImage(overlay.png),canvas=createCanvas(image.width,image.height),ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const rgba=ctx.getImageData(0,0,image.width,image.height).data;
  let right=-1,bottom=-1;for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++)if(rgba[(y*image.width+x)*4+3]>0){right=Math.max(right,x);bottom=Math.max(bottom,y);}
  assert.ok(right>0&&right<=Math.ceil(width)+2);assert.ok(bottom<image.height);assert.equal(overlay.font.sha256,NARRATIVE_CAPTION_FONT_RECEIPT.sha256);
  const alternate=renderNarrativeTextOverlay([text],{fontSize:40,weight:700});assert.notEqual(alternate.cacheKey,overlay.cacheKey);
  assert.throws(()=>renderNarrativeCaptionOverlay('W'.repeat(200)),/overlay_overflow/);
  t.diagnostic(JSON.stringify({fontSha256:overlay.font.sha256,measuredWidth:width,actualRightmostPixel:right,actualBottomPixel:bottom,canvasHeight:image.height}));
});
