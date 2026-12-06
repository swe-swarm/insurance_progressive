// Shared between the browser composition and the offline frame renderer.
export const CLAIMS_STUDIO = 'claims-studio-v1';
type Film = 'classic' | 'character' | 'hybrid';
type Point = [number, number, number];
type ObjectName = 'phone' | 'papers' | 'car' | 'bracket' | 'keys';
type Shot = [ObjectName, string, string, string];
const chapters: Record<string, Shot> = {
  title: ['phone', 'The first call', 'Who will call|the shop?', 'A claims workflow concept'],
  'stage-1-report': ['phone', 'Intake', 'Start with|the question.', 'One report. One callback.'],
  'stage-2-assign': ['phone', 'Ownership', 'A name to|call back.', 'Jordan takes the file'],
  'stage-3-evidence': ['papers', 'Evidence', 'Ask once.', 'Photos received   /   Inspection sheet needed'],
  'stage-4-routes': ['car', 'Choice', 'Her car.|Her choice.', 'Repairs at Maya’s shop'],
  'stage-5-authorize': ['papers', 'Authorization', 'One estimate.|One decision.', 'Version 01   /   $4,200'],
  'stage-6-supplement': ['bracket', 'Revision', 'One part|changes the file.', '+ $900   /   New estimate: $5,100'],
  'stage-7-close': ['keys', 'Handoff', 'Back in|her hands.', 'Two decisions. One clear record.'],
};
const turns: Record<string, [string, string]> = {
  'c-report':['stage-1-report','Who calls|the shop?'], 'c-callback':['stage-1-report','No need to|start again.'],
  'c-brief':['stage-2-assign','Two numbers.|Which one?'], 'c-takes-call':['stage-2-assign','I’ll make|the call.'],
  'c-shop-line':['stage-2-assign','The service|desk.'], 'c-pictures':['stage-3-evidence','Photos or|paperwork?'],
  'c-shop-sheet':['stage-3-evidence','The pictures|came through.'], 'c-route-question':['stage-4-routes','What does the|estimate mean?'],
  'c-route-answer':['stage-4-routes','Repairs or|payment.'], 'c-choose-shop':['stage-4-routes','My own shop.'],
  'c-one-signature':['stage-5-authorize','One receipt.'], 'c-bracket':['stage-6-supplement','Another|nine hundred?'],
  'c-compare':['stage-6-supplement','Check the|changed line.'], 'c-separate-decision':['stage-6-supplement','A second|decision.'],
  'c-keys':['stage-7-close','Keys in hand.'], 'c-end-shift':['stage-7-close','You still have|my name.'],
  'h-intake':['stage-1-report','One open|question.'], 'h-wait':['stage-2-assign','A person owns|the callback.'],
  'h-received':['stage-3-evidence','Received ≠|complete.'], 'h-lookup':['stage-3-evidence','No connection.|No change.'],
  'h-route-choice':['stage-4-routes','Repairs, please.'], 'h-alternatives':['stage-4-routes','A different|assessment.'],
  'h-v-one':['stage-5-authorize','Approve this|version.'], 'h-retry':['stage-5-authorize','Twice received.|Once approved.'],
  'h-diff':['stage-6-supplement','What changed?'], 'h-v-two':['stage-6-supplement','A new version.|A fresh review.'],
  'h-handoff':['stage-7-close','Can the next|rep tell why?'],
};
const esc = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const n = (v:number) => Number(v.toFixed(2));
const text = (x:number,y:number,s:string,size:number,color:string,weight=400,spacing=0) =>
  `<text x="${x}" y="${y}" fill="${color}" font-family="Segoe UI, Arial, sans-serif" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}">${esc(s)}</text>`;
const swatches:Record<ObjectName,[string,string,string]> = {
  phone:['#76edeb','#2779ad','#37458a'], papers:['#a7a7ff','#736cdd','#383980'], car:['#75e4d9','#268c94','#185268'],
  bracket:['#ffbc8e','#cb744f','#74476c'], keys:['#a1dad9','#4c9baf','#385c8e'],
};

function sculpture(object:ObjectName, seconds:number, phase:number, cx:number, cy:number, scale:number) {
  const az=.48+Math.sin(seconds*.28+phase)*.20, el=.43+.065*Math.cos(seconds*.25+phase);
  const ca=Math.cos(az),sa=Math.sin(az),ce=Math.cos(el),se=Math.sin(el);
  const faces:{depth:number;svg:string}[]=[];
  let layer=0;
  const project=([x,y,z]:Point) => {
    const u=x*ca-z*sa,w=x*sa+z*ca;
    return [cx+scale*u,cy+scale*(-y*ce+w*se),w*ce+y*se];
  };
  const face=(points:Point[],color:string,edge=color) => {
    const p=points.map(project);
    faces.push({depth:layer+p.reduce((v,k)=>v+k[2],0)/p.length,svg:`<polygon points="${p.map(k=>`${n(k[0])},${n(k[1])}`).join(' ')}" fill="${color}" stroke="${edge}" stroke-width=".9" stroke-linejoin="round"/>`});
  };
  // Rounded extrusions in the X/Z plane, with separately lit bevels and a single continuous top surface.
  function slab(outline:number[][],y:number,h:number,top:string,side:string,bevel=.035) {
    const mx=outline.reduce((s,p)=>s+p[0],0)/outline.length,mz=outline.reduce((s,p)=>s+p[1],0)/outline.length;
    const bottom=outline.map(([x,z]):Point=>[x,y,z]);
    const rim=outline.map(([x,z]):Point=>[x,y+h-bevel,z]);
    const lid=outline.map(([x,z]):Point=>[x+(mx-x)*bevel*.30,y+h,z+(mz-z)*bevel*.30]);
    for(let i=0;i<outline.length;i++){const j=(i+1)%outline.length;face([bottom[i],bottom[j],rim[j],rim[i]],side);face([rim[i],rim[j],lid[j],lid[i]],'url(#edge)');}
    layer+=10;face(lid,top);layer+=10;
  }
  function rect(x:number,z:number,w:number,d:number,r:number){
    const out:number[][]=[];
    for(const [i,sx,sz] of [[0,1,1],[1,-1,1],[2,-1,-1],[3,1,-1]]){
      for(let j=0;j<=4;j++){const a=(i+j/4)*Math.PI/2;out.push([x+sx*(w/2-r)+r*Math.cos(a),z+sz*(d/2-r)+r*Math.sin(a)]);}
    }return out;
  }
  function inset(x:number,z:number,w:number,d:number,y:number,color:string,r=.045){face(rect(x,z,w,d,Math.min(r,d/2,w/2)).map(([a,b]):Point=>[a,y,b]),color);}
  const [light,mid,deep]=swatches[object],float=Math.sin(seconds*.65+phase)*.055;
  if(object==='phone'){
    const y=.12+float;
    slab(rect(0,0,2.7,4.45,.31),y,.23,'#18364c','url(#metal)');
    inset(0,0,2.52,4.23,y+.235,'url(#display)',.22);
    layer+=10;
    inset(0,-1.88,.63,.13,y+.25,'#173447');
    for(let i=0;i<23;i++){
      const h=.14+.85*Math.pow(Math.sin(Math.PI*(i+1)/24),1.4)*(.25+.75*Math.abs(Math.sin(i*.74-seconds*2.8)));
      inset((i-11)*.087,-.48,.052,h,y+.26,'#c4fffa');
    }
    inset(-.19,.64,1.47,.09,y+.27,'#afebf3');inset(-.43,.90,.99,.07,y+.27,'#83b5dc');
    inset(0,1.53,.88,.35,y+.27,'#8aeeea',.16);
  }else if(object==='papers'){
    for(let i=0;i<3;i++){
      const y=-.40+i*(.32+.08*Math.sin(seconds*.55+phase))+float;
      const x=(i-1)*.18,z=(i-1)*-.24;
      slab(rect(x,z,3.12,3.72,.12),y,.11,i===2?'url(#paper)':i===1?'#b3addf':'#8086b7',deep);
      if(i===2){
        inset(x-.62,z-1.37,1.23,.12,y+.13,mid);inset(x+.88,z-1.36,.47,.13,y+.13,deep);
        for(let j=0;j<4;j++){inset(x-.31,z-.79+j*.37,1.85-j*.09,.077,y+.13,'#8090ae');inset(x+.92,z-.79+j*.37,.38,.077,y+.13,'#546387');}
        inset(x,z+.83,2.40,.028,y+.13,'#a5a5bf');inset(x+.72,z+1.17,.94,.19,y+.13,mid);
      }
    }
  }else if(object==='car'){
    const stations=[[-2.62,.55,.25,.47],[-2.32,.96,.12,.67],[-1.45,1.04,.11,.81],[.68,1.05,.10,.82],[2.00,.95,.13,.64],[2.55,.77,.23,.49]];
    const rings=stations.map(([x,z,b,t])=>[[x,b,-z*.87],[x,b,z*.87],[x,t-.14,z],[x,t,z*.83],[x,t,-z*.83],[x,t-.14,-z]] as Point[]);
    for(let i=0;i<rings.length-1;i++)for(let j=0;j<6;j++){const k=(j+1)%6;face([rings[i][j],rings[i][k],rings[i+1][k],rings[i+1][j]], [deep,mid,'url(#body)','url(#body)',light,deep][j]);}
    face(rings[0],deep);face(rings.at(-1)!,mid);
    const roof:Point[]=[[-.77,1.38,-.59],[-.77,1.38,.59],[.37,1.41,.59],[.37,1.41,-.59]];
    const foot:Point[]=[[-1.6,.78,-.84],[-1.6,.78,.84],[1.28,.78,.84],[1.28,.78,-.84]];
    for(let i=0;i<4;i++){const j=(i+1)%4;face([foot[i],foot[j],roof[j],roof[i]],i===1?'#295469':'url(#glazing)',mid);}
    face(roof,'url(#body)');face([[-.36,.81,.85],[-.32,.81,.85],[-.37,1.39,.6],[-.41,1.39,.6]],deep);
    for(const x of [-1.60,1.55])for(const sign of [-1,1]){
      const wheel=(z:number,r:number,color:string) => face(Array.from({length:32},(_,i):Point=>[x+r*Math.cos(i*Math.PI/16),.25+r*Math.sin(i*Math.PI/16),z*sign]),color);
      wheel(1.025,.43,'#172f42');wheel(1.055,.285,'url(#metal)');wheel(1.065,.18,'#406378');wheel(1.075,.07,light);
    }
    for(const sign of [-1,1])face([[2.46,.51,.74*sign],[2.54,.48,.67*sign],[2.56,.47,.35*sign],[2.50,.52,.38*sign]],'#e1ffff');
  }else if(object==='bracket'){
    const y=.05+float;
    slab([[-1.95,-1.5],[1.67,-1.5],[1.93,-1.23],[1.93,-.45],[-.65,-.45],[-.65,1.52],[-.91,1.78],[-1.70,1.78],[-1.95,1.49]],y,.61,'url(#metal)',deep,.085);
    for(const [x,z] of [[1.27,-.98],[-1.31,1.04],[-1.30,-.98]]){
      slab(rect(x,z,.50,.50,.25),y+.605,.09,'#384453','#c7a39e',.01);
      inset(x,z,.29,.29,y+.71,'#12293a',.145);
    }
    const boltY=1.03+.26*Math.sin(seconds*.7+phase);
    slab(rect(1.27,-.98,.24,.24,.12),boltY,.45,'#adc3d4',deep);
    slab(Array.from({length:6},(_,i)=>[1.27+.29*Math.cos(i*Math.PI/3),-.98+.29*Math.sin(i*Math.PI/3)]),boltY+.43,.16,'#edc2a8','#788198');
  }else{
    const y=.20+float;
    slab([[-1.38,-.25],[1.67,-.25],[2.01,0],[1.79,.24],[1.47,.24],[1.30,.03],[1.08,.26],[.82,.26],[.62,.02],[.40,.23],[-1.38,.23]],y,.14,'url(#metal)',deep);
    slab(rect(-1.4,0,1.62,1.82,.42),y-.07,.40,'url(#body)',deep);
    inset(-1.41,-.31,.65,.17,y+.34,'#174858',.08);inset(-1.41,.17,.65,.17,y+.34,'#174858',.08);
    const ring=Array.from({length:51},(_,i)=>project([-2.33+.55*Math.cos(i*Math.PI/25),y+.16,-.44+.6*Math.sin(i*Math.PI/25)]));
    faces.push({depth:-3,svg:`<polyline points="${ring.map(p=>`${n(p[0])},${n(p[1])}`).join(' ')}" fill="none" stroke="#8caebf" stroke-width="13"/>`});
  }
  return faces.sort((a,b)=>a.depth-b.depth).map(f=>f.svg).join('');
}

export function claimsStudioFrame(input:{film:Film;id:string;seconds:number;duration:number;speaker?:string;caption?:string;internal?:boolean;width?:number;height?:number}):string{
  const {film,seconds,duration}=input,id=input.id.replace(/^(character|hybrid)-turn-/,'');
  const turn=turns[id],chapter=turn?.[0]??id,shot=chapters[chapter];
  if(!shot)throw new Error('claims_studio_unknown_shot: '+input.id);
  const [object,section,classicTitle,note]=shot,[light,mid,deep]=swatches[object];
  const dark=film==='hybrid',ivory=film==='character',ink=dark?'#f4f6ff':'#142740',soft=dark?'#b5c8de':'#496378';
  const accent=dark?light:deep, index=Object.keys(chapters).indexOf(chapter);
  const phase=index*.7+(input.speaker==='rae'?.8:0);
  const title=(turn?.[1]??classicTitle).split('|');
  const speaker=input.speaker==='rae'?'Maya':input.speaker==='quinn'?'Jordan':'';
  const role=input.speaker==='rae'?'DRIVER':'CLAIMS REPRESENTATIVE';
  const cx=1390,cy=object==='car'?615:565,scale=(object==='car'?151:object==='phone'?130:146)*(1+.032*Math.sin(seconds*.22+phase));
  const bg=dark?['#0b1629','#192e44','#2a344f']:ivory?['#f6f1e9','#e6e6ee','#bfd4e1']:['#f1f7fa','#d8e7f2','#b4cbdf'];
  const lines=(input.caption||'').split('\n');
  let body=`<defs>
    <linearGradient id="sky" x2="1" y2=".65"><stop stop-color="${bg[0]}"/><stop offset=".55" stop-color="${bg[1]}"/><stop offset="1" stop-color="${bg[2]}"/></linearGradient>
    <radialGradient id="halo"><stop stop-color="${light}" stop-opacity=".55"/><stop offset=".68" stop-color="${mid}" stop-opacity=".12"/><stop offset="1" stop-color="${mid}" stop-opacity="0"/></radialGradient>
    <radialGradient id="shadow"><stop stop-color="${dark?'#020b1b':deep}" stop-opacity=".40"/><stop offset="1" stop-color="${deep}" stop-opacity="0"/></radialGradient>
    <linearGradient id="body" x2="1" y2=".8"><stop stop-color="${light}"/><stop offset=".42" stop-color="${mid}"/><stop offset=".8" stop-color="${light}"/><stop offset="1" stop-color="${deep}"/></linearGradient>
    <linearGradient id="edge" x2="1" y2=".5"><stop stop-color="#e3efff"/><stop offset=".63" stop-color="${mid}"/><stop offset="1" stop-color="${light}"/></linearGradient>
    <linearGradient id="metal" x2=".96" y2=".8"><stop stop-color="#7894ab"/><stop offset=".24" stop-color="#e9eff4"/><stop offset=".51" stop-color="#adbdcb"/><stop offset=".79" stop-color="#f6d3bc"/><stop offset="1" stop-color="#8491a8"/></linearGradient>
    <linearGradient id="display" x2=".7" y2="1"><stop stop-color="#499db1"/><stop offset=".42" stop-color="#285875"/><stop offset="1" stop-color="#142d4b"/></linearGradient>
    <linearGradient id="paper" x2=".65" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#d8dfef"/></linearGradient>
    <linearGradient id="glazing" x2="1" y2="1"><stop stop-color="#9bd6e1"/><stop offset=".6" stop-color="#53788f"/><stop offset="1" stop-color="#243c58"/></linearGradient></defs>
    <rect width="1920" height="1080" fill="url(#sky)"/><ellipse cx="${cx}" cy="500" rx="660" ry="560" fill="url(#halo)"/>`;
  // Contour lines sit behind the object, like the sweep of a road on a survey drawing.
  for(let k=0;k<12;k++){const dy=k*14;body+=`<path d="M${820+k*6} 1100 C1090 ${970-dy},${1025+k*17} ${895-dy},1480 ${815-dy} S1850 ${720-dy},2020 ${460-dy}" fill="none" stroke="${dark?'#93cfdd':'#708ca4'}" stroke-opacity="${dark?.13:.18}" stroke-width="1.35"/>`;}
  body+=text(102,95,input.internal?'INTERNAL   /   CLAIMS FUTURES':'CLAIMS FUTURES',23,ink,650,4)+text(1440,95,'CONCEPT SERIES     /     '+String(index).padStart(2,'0'),21,soft,550,2.6);
  body+=`<path d="M102 126H1818" stroke="${soft}" opacity=".32"/><ellipse cx="${cx}" cy="${object==='car'?758:770}" rx="418" ry="64" fill="url(#shadow)"/>`;
  body+=sculpture(object,seconds,phase,cx,cy,scale);
  const kicker=film==='character'&&speaker?speaker.toUpperCase()+'     /     '+role:film==='hybrid'?'CASEWORK     /     '+section.toUpperCase():section.toUpperCase();
  body+=text(102,302,kicker,25,accent,650,3.5);
  const size=title.some(l=>l.length>15)?85:104;
  title.forEach((line,i)=>{body+=text(96,439+i*111,line,size,ink,550,-3.5);});
  let detail=film==='character'?(speaker==='Maya'?'On the line with Jordan':'At the claims desk'):note;
  if(film==='hybrid'&&id==='h-v-two')detail='Version 02   /   $5,100';
  if(film==='hybrid'&&id==='h-lookup')detail='Inspection sheet   /   Follow up with shop';
  if(id==='c-report'||id==='h-intake')detail='A claims workflow concept';
  body+=text(104,682,detail,29,soft,450);
  if(film==='character'){
    for(let i=0;i<29;i++){const a=Math.sin(i*.65-seconds*3),h=4+(input.caption?27:5)*Math.sin(Math.PI*i/28)**2*(.3+.7*Math.abs(a));body+=`<rect x="${104+i*9}" y="${n(736-h/2)}" width="4" height="${n(h)}" rx="2" fill="${accent}"/>`;}
  }else body+=`<line x1="104" x2="415" y1="733" y2="733" stroke="${soft}" opacity=".28"/><circle cx="${n(104+311*Math.min(1,seconds/Math.max(.01,duration)))}" cy="733" r="6" fill="${accent}"/>`;
  if(lines[0]){
    body+=`<rect x="76" y="878" width="1768" height="135" rx="20" fill="#101e31" opacity=".95"/>`;
    lines.forEach((line,i)=>{body+=text(118,lines.length===1?957:933+i*45,line,34,'#f6fbff',500);});
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${input.width??1920}" height="${input.height??1080}" viewBox="0 0 1920 1080">${body}</svg>`;
}
