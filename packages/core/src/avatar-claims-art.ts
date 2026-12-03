import type {AvatarCharacter} from './avatar-production.ts';
import {renderNarrativeTextOverlay} from './narrative-caption-font.ts';

export const CLAIMS_CHARACTER_PACK='claims-conversation-v1';
export const CLAIMS_ART_VERSION='original-editorial-claims-1';
export interface ClaimsArtState{pose?:string;expression?:string;mouth?:string;blink?:boolean;wardrobeLabel?:string;headTilt?:number;armBeat?:number;speaking?:boolean}
const esc=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');

/** Original editorial vector actors: deliberate silhouettes, restrained faces and human role labels. */
export function claimsCharacterSvg(character:AvatarCharacter,state:ClaimsArtState={},transform=''):string{
  const id=character.id,pose=state.pose??'neutral',mouth=state.mouth??'rest',expression=state.expression??'neutral';
  const right=pose==='point'?'M239 237Q291 223 322 181':pose==='present'?'M239 237Q285 273 319 242':pose==='think'?'M239 237Q275 211 221 171':'M239 237Q274 288 262 349';
  const [hx,hy]=pose==='point'?[322,181]:pose==='present'?[319,242]:pose==='think'?[221,171]:[262,349];
  const hands=(x:number,y:number,point=false)=>`<g transform="translate(${x} ${y})"><path d="M-11-11Q-1-19 9-12L15 1Q17 14 7 18L-7 14Q-17 9-14-1Z" fill="${character.skin}" stroke="#553B35" stroke-opacity=".24" stroke-width="1.5"/>${point?'<path d="M3-7L18-21Q24-23 23-17L12-2" fill="'+character.skin+'" stroke="#553B35" stroke-opacity=".24" stroke-width="1.5"/>':''}<path d="M-8-3Q1-8 5-1" fill="none" stroke="#553B35" stroke-opacity=".28" stroke-width="1.8"/></g>`;
  const brow=expression==='concerned'?'<path d="M146 103l20 5M196 108l20-5"/>':expression==='curious'?'<path d="M146 102l20-5M196 102h20"/>':expression==='pleased'?'<path d="M146 101q10-5 20 0M196 101q10-5 20 0"/>':'<path d="M146 102h20M196 102h20"/>';
  const eyes=state.blink?'<path d="M149 121q7 4 14 0M198 121q7 4 14 0" fill="none" stroke="#243243" stroke-width="3" stroke-linecap="round"/>':'<g><ellipse cx="156" cy="120" rx="9" ry="6" fill="#FFF9F2"/><ellipse cx="205" cy="120" rx="9" ry="6" fill="#FFF9F2"/><circle cx="157" cy="120" r="4.3" fill="#25364A"/><circle cx="204" cy="120" r="4.3" fill="#25364A"/><circle cx="158.5" cy="118.5" r="1.2" fill="#FFFFFF"/><circle cx="205.5" cy="118.5" r="1.2" fill="#FFFFFF"/></g>';
  const mouthSvg=mouth==='rest'?`<path d="M166 153Q181 ${expression==='pleased'?163:expression==='concerned'?149:157}196 153" fill="none" stroke="#704942" stroke-width="3" stroke-linecap="round"/>`:mouth==='closed'?'<path d="M169 154q12 3 25 0" fill="none" stroke="#704942" stroke-width="3" stroke-linecap="round"/>':`<ellipse cx="181" cy="155" rx="${mouth==='wide'?17:mouth==='e'?15:mouth==='o'?8:12}" ry="${mouth==='e'?5:mouth==='wide'?8:11}" fill="#58353A"/>${mouth!=='o'?'<path d="M170 150h22" stroke="#FFF8EF" stroke-width="3" stroke-linecap="round"/>':''}`;
  const badge=renderNarrativeTextOverlay([state.wardrobeLabel??character.wardrobeLabel],{fontSize:14,weight:600,width:122,color:'#24364D',maximumLines:1});
  return `<g data-art-version="${CLAIMS_ART_VERSION}" data-character="${id}" data-pose="${esc(pose)}" transform="${transform}"><defs><linearGradient id="claims-${id}-shirt" x2=".8" y2="1"><stop stop-color="${character.costume}"/><stop offset="1" stop-color="${character.hair}" stop-opacity=".3"/></linearGradient></defs>
    <ellipse cx="181" cy="604" rx="110" ry="15" fill="#142A40" opacity=".09"/>
    <path d="M143 408L140 570M216 408L219 570" stroke="#304050" stroke-width="39" stroke-linecap="round"/><path d="M161 425l-4 135M201 425l5 135" stroke="#607184" stroke-opacity=".32" stroke-width="2"/>
    <path d="M122 567h37v23h-62q-9-1-4-11Z M200 567h37l26 12q6 9-4 11h-59Z" fill="#233144"/><path d="M97 590h62M201 590h59" stroke="#122133" stroke-width="4"/>
    <path d="M122 233Q91 284 101 345" fill="none" stroke="${character.costume}" stroke-width="31" stroke-linecap="round"/>
    ${hands(101,357)}<g${state.armBeat ? ` transform="rotate(${state.armBeat} 239 237)"` : ''}><path d="${right}" fill="none" stroke="${character.costume}" stroke-width="31" stroke-linecap="round"/>
    ${hands(hx,hy,pose==='point')}</g>
    <path d="M127 208Q181 190 235 208L255 247L242 426Q181 443 119 426L108 247Z" fill="${character.costume}"/><path d="M127 208Q181 190 235 208L255 247L242 426Q181 443 119 426L108 247Z" fill="url(#claims-${id}-shirt)" opacity=".18"/>
    <path d="M119 415q62 13 123 0" fill="none" stroke="#142A40" stroke-opacity=".24" stroke-width="3"/>
    <rect x="161" y="177" width="40" height="42" rx="12" fill="${character.skin}"/><path d="M151 208l30 25 30-25" fill="${character.accent}" opacity=".85"/><path d="M181 233v174" stroke="${character.accent}" stroke-opacity=".45" stroke-width="2"/>
    <rect x="123" y="278" width="117" height="28" rx="6" fill="#FFFFFF" opacity=".94"/><image x="128" y="280" width="${badge.width}" height="${badge.height}" href="${badge.dataUri}" aria-label="${esc(state.wardrobeLabel??character.wardrobeLabel)}"/>
    <g transform="rotate(${Math.max(-8,Math.min(8,state.headTilt??0))} 181 185)"><ellipse cx="121" cy="130" rx="10" ry="17" fill="${character.skin}"/><ellipse cx="241" cy="130" rx="10" ry="17" fill="${character.skin}"/><path d="M121 107Q123 53 181 49Q239 53 241 107L235 154Q223 190 181 194Q140 190 127 154Z" fill="${character.skin}"/>
    ${id==='rae'?`<path d="M121 134Q100 77 128 48Q170 16 211 42Q251 43 246 125L232 98Q190 97 162 69Q139 106 128 143Z" fill="${character.hair}"/><path d="M122 127q-10 37 9 57" fill="none" stroke="${character.hair}" stroke-width="13" stroke-linecap="round"/>`:`<path d="M120 119Q103 76 132 47Q173 21 219 44Q248 55 244 116L231 93Q195 97 166 72Q143 91 130 127Z" fill="${character.hair}"/>`}
    <g stroke="${character.hair}" stroke-width="3" fill="none" stroke-linecap="round">${brow}</g>${eyes}
    <path d="M180 125l-3 14q5 4 11 0" fill="none" stroke="#8D5B49" stroke-opacity=".5" stroke-width="2" stroke-linecap="round"/>
    ${character.glasses?'<g fill="none" stroke="#334459" stroke-width="2.7"><rect x="138" y="107" width="36" height="26" rx="8"/><rect x="188" y="107" width="36" height="26" rx="8"/><path d="M174 117h14M129 113l9 2M224 115l10-3"/></g>':''}${mouthSvg}</g></g>`;
}

export function claimsActorPanels(activeSpeaker:string|undefined,accent:string):string{
  return ['rae','quinn'].map((id,index)=>`<g data-speaker-panel="${id}"><rect x="${190+index*850}" y="248" width="680" height="603" rx="38" fill="#FFFFFF" stroke="${activeSpeaker===id?accent:'#DCE5ED'}" stroke-width="${activeSpeaker===id?3:1.5}"/><rect x="${222+index*850}" y="274" width="${activeSpeaker===id?78:34}" height="5" rx="2.5" fill="${activeSpeaker===id?accent:'#B8C6D3'}"/></g>`).join('');
}

export function claimsCharacterSideSvg(character:AvatarCharacter):string{
  return `<g data-art-version="${CLAIMS_ART_VERSION}" transform="translate(690 70) scale(1.4)"><ellipse cx="181" cy="604" rx="95" ry="15" fill="#142A40" opacity=".09"/><path d="M163 417l-3 151M205 417l6 151" stroke="#304050" stroke-width="36" stroke-linecap="round"/><path d="M143 569h35v22h-53l-3-10ZM194 569h35l22 12v10h-57Z" fill="#233144"/><path d="M145 215q37-18 75 0l13 210q-45 18-94 0Z" fill="${character.costume}"/><path d="M183 241q43 59 20 110" fill="none" stroke="${character.costume}" stroke-width="29" stroke-linecap="round"/><path d="M198 348q15-8 20 7l-4 20q-18 6-21-11Z" fill="${character.skin}"/><rect x="170" y="180" width="32" height="42" rx="10" fill="${character.skin}"/><path d="M139 104q4-62 59-61q47 7 44 73l16 21-21 8q-3 40-39 46q-51-3-59-87Z" fill="${character.skin}"/><path d="M140 126q-22-68 14-89q53-26 82 17l8 42q-27-1-47-24q-20 35-48 55Z" fill="${character.hair}"/><ellipse cx="221" cy="119" rx="5" ry="6" fill="#25364A"/><path d="M229 153q7 3 13 0" fill="none" stroke="#704942" stroke-width="3" stroke-linecap="round"/>${character.glasses?'<path d="M208 107h31v25h-31Z" fill="none" stroke="#334459" stroke-width="2.7"/>':''}</g>`;
}
