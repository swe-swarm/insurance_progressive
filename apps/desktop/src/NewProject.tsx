import {useEffect, useMemo, useRef, useState} from 'react';
import {listen} from '@tauri-apps/api/event';
import {invoke} from '@tauri-apps/api/core';
import {FolderPlus, Sparkles, X} from 'lucide-react';
import {bridgeRequest, isNative} from './bridge';
import type {GenerationRequest,BobCharacterDefinition as CharacterDefinition,BobSpeechConfig as SpeechConfig} from '../../../packages/core/src/contracts.generated';
import type {LibraryItem, RuntimeStatus} from './types';
import {NARRATIVE_TONE_OPTIONS, NEW_NARRATIVE_DEFAULTS, ORIGINAL_NARRATIVE_PACK, newProjectNarrativeRequest, originalNarrativeCast} from './narrative-request';

export type GenerationLaunch = {projectId: string; path: string; sessionId: string; state: string; requestPath: string};
export type ProjectFormDraft = {draftId:string; name:string; id:string; brief:string; audience?:string; brandUrl?:string; sources?:string[]; claimsCast?:boolean; durationSeconds?:number; adversarialBakeoff?:boolean};
function castForPack(claims: boolean): CharacterDefinition[] {
  return originalNarrativeCast().map(character => {
    if (claims && character.role === 'lead') return {...character, name:'Maya', wardrobeLabel:'Driver'};
    if (claims && character.role === 'guide') return {...character, name:'Jordan', wardrobeLabel:'Claims adjuster'};
    return character;
  });
}
type OutputFormat = GenerationRequest['formats'][number];
type GenerationDraft = Partial<Omit<GenerationRequest, 'schemaVersion' | 'sources' | 'libraryPaths' | 'formats'>> & {
  brief: string; sources?: string[]; libraryPaths?: string[]; formats?: OutputFormat[];
};
const formats: {id: GenerationRequest['formats'][number]; name: string}[] = [
  {id: 'remotion', name: 'Video + narration'}, {id: 'pptx', name: 'PowerPoint'}, {id: 'pdf', name: 'PDF'},
  {id: 'docx', name: 'Word'}, {id: 'html', name: 'HTML'}, {id: 'adaptiveDeck', name: 'AdaptiveDeck'},
  {id: 'png', name: 'PNG'}, {id: 'jpeg', name: 'JPEG'}
];

export function NewProject({library, profiles, selected, onClose, onLaunched, reportError, busyAgent, draft, capabilities}: {
  capabilities?: RuntimeStatus['capabilities'];
  draft?:ProjectFormDraft;
  library: LibraryItem[]; profiles: LibraryItem[]; selected: string[]; onClose: () => void;
  onLaunched: (launch: GenerationLaunch, mode: 'guided' | 'auto') => Promise<void>; reportError: (error: unknown) => void; busyAgent: boolean;
}) {
  const [name, setName] = useState(draft?.name ?? '');
  const [id, setId] = useState(draft?.id ?? '');
  const [idEdited, setIdEdited] = useState(false);
  const [kind, setKind] = useState<GenerationRequest['kind']>(draft?.brandUrl ? 'company' : 'topic');
  const [audience, setAudience] = useState(draft?.audience ?? 'Executive decision-makers');
  const [audienceEdited, setAudienceEdited] = useState(false);
  const [brief, setBrief] = useState(draft?.brief ?? '');
  const [sourceText, setSourceText] = useState(draft?.sources?.join('\n') ?? '');
  const [brandUrl, setBrandUrl] = useState(draft?.brandUrl ?? '');
  const [distribution, setDistribution] = useState<'' | 'internal' | 'external'>('');
  const [paths, setPaths] = useState(selected);
  const [query, setQuery] = useState('');
  const [voiceProfile, setVoiceProfile] = useState(profiles.find(p => p.id === 'am_michael')?.id ?? profiles[0]?.id ?? '');
  const [voiceEdited, setVoiceEdited] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [outputs, setOutputs] = useState<OutputFormat[]>(formats.map(f => f.id));
  const [mode, setMode] = useState<'guided' | 'auto'>('auto');
  const [timeout, setRunTimeout] = useState<NonNullable<GenerationRequest['timeout']>>('1h');
  const [quickPass, setQuickPass] = useState(false);
  const [adversarialBakeoff, setAdversarialBakeoff] = useState(draft?.adversarialBakeoff ?? false);
  const [includeNarrative,setNarrativeEnabled]=useState(true);
  const narrativeEnabled = includeNarrative && capabilities?.narrativeVariants !== false;
  const [narrativeTone,setNarrativeTone]=useState<NonNullable<NonNullable<GenerationRequest['narrativeVariants']>['tone']>>(NEW_NARRATIVE_DEFAULTS.tone);
  const [narrativeDuration,setNarrativeDuration]=useState(draft?.durationSeconds ?? NEW_NARRATIVE_DEFAULTS.durationTargetSeconds);
  const [storyboardStyle,setStoryboardStyle]=useState<'cutout-office'|'evidence-board'>('cutout-office');
  const [speechProvider,setSpeechProvider]=useState<SpeechConfig['provider']>('kokoro_onnx');
  const [cast,setCast]=useState<CharacterDefinition[]>(() => castForPack(!!draft?.claimsCast));
  const [characterPack,setCharacterPack]=useState(draft?.claimsCast ? 'claims-conversation-v1' : ORIGINAL_NARRATIVE_PACK);
  const [demoManifest,setDemoManifest]=useState('');const [sceneApprovalManifest,setSceneApprovalManifest]=useState('');
  const [azureConsent,setAzureConsent]=useState(false);const [azureApprover,setAzureApprover]=useState('');
  const [azureCredentialRef,setAzureCredentialRef]=useState('AZURE_SPEECH_KEY');const [azureBudget,setAzureBudget]=useState(1);
  const [azureRegion,setAzureRegion]=useState('');const [azureUnitCost,setAzureUnitCost]=useState(0);
  const [azureVoices,setAzureVoices]=useState<Record<string,string>>({narrator:'en-US-AriaNeural',rae:'en-US-JennyNeural',quinn:'en-US-GuyNeural'});
  const [precisionPreset, setPrecisionPreset] = useState<NonNullable<GenerationRequest['precisionPreset']>>('standard');
  const [proMode, setProMode] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!voiceProfile && profiles.length) setVoiceProfile(profiles.find(p => p.id === 'am_michael')?.id ?? profiles[0].id);
  }, [profiles, voiceProfile]);
  const candidates = useMemo(() => {
    const seen = new Set<string>();
    return library.filter(item => item.path?.startsWith('library/') && !item.extractionStatus?.startsWith('protected'))
      .filter(item => { if (seen.has(item.path!)) return false; seen.add(item.path!); return true; })
      .filter(item => `${item.title ?? item.name} ${item.description ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  }, [library, query]);
  const generateDraft=useRef<() => Promise<void>>(generate);
  generateDraft.current=generate;
  useEffect(() => {
    if (!isNative || !draft || busyAgent || starting) return;
    let active=true;
    const subscribed=listen<{draftId:string}>('a2swe-submit-project',event => {
      if (active && event.payload.draftId===draft.draftId) void generateDraft.current();
    });
    void subscribed.then(()=> {if(active) return invoke('report_form',{draftId:draft.draftId,open:true});}).catch(reportError);
    return () => {active=false; void subscribed.then(unlisten=>unlisten()); void invoke('report_form',{draftId:draft.draftId,open:false}).catch(reportError);};
  },[draft,busyAgent,starting,reportError]);
  async function generate() {
    if(starting || busyAgent) return;
    setError('');
    if (adversarialBakeoff && capabilities?.adversarialBakeoff === false) {
      setError('This runtime cannot run the requested adversarial bakeoff.'); return;
    }
    const sources = [...new Set(sourceText.split(/\r?\n/).map(value => value.trim()).filter(Boolean))];
    if (!brief.trim()) { setError('Tell Flobot what you want to create for Progressive Insurance.'); return; }
    if ((id && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) || !outputs.length || (voiceEdited && !voiceProfile)) {
      setError('Check the optional project ID, voice and output choices in Pro mode.'); return;
    }
    for (const source of sources) {
      try {
        const url = new URL(source);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported source');
      } catch { setError(`Use a public HTTP/HTTPS URL without credentials: ${source}`); return; }
    }
    if (sources.length > 20 || paths.length > 40) { setError('Choose at most 20 URLs and 40 library items.'); return; }
    const brand = brandUrl.trim();
    if (brand) {
      try {
        const url = new URL(brand);
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Unsupported brand site');
      } catch { setError(`Use a public HTTPS brand site without credentials: ${brand}`); return; }
    }
    const request: GenerationDraft = {
      brief: brief.trim(),
      ...(id ? {id} : {}), ...(name.trim() ? {name: name.trim()} : {}),
      ...(kind !== 'topic' ? {kind} : {}),
      ...(audienceEdited || audience !== 'Executive decision-makers' ? {audience} : {}),
      ...(sources.length ? {sources} : {}),
      ...(brand ? {brandUrl: brand} : {}),
      ...(distribution ? {distribution} : {}),
      ...(paths.length ? {libraryPaths: paths} : {}),
      ...(voiceEdited ? {voiceProfile} : {}),
      ...(speed !== 1 ? {speed} : {}),
      ...(outputs.length !== formats.length ? {formats: outputs} : {}),
      ...(mode !== 'auto' ? {mode} : {}),
      ...(timeout !== '1h' ? {timeout} : {}),
      ...(quickPass ? {quality: 'quick' as const} : {}),
      ...(adversarialBakeoff && outputs.includes('remotion') ? {evaluation: 'adversarial-bakeoff' as const} : {}),
      narrativeVariants:newProjectNarrativeRequest(narrativeEnabled?{enabled:true,
        durationTargetSeconds:narrativeDuration,characterPackId:characterPack,
        tone:narrativeTone,storyboardStyle,cast,
          speech:speechProvider==='azure-speech'?{provider:speechProvider,roleVoices:cast.map(character=>({speakerId:character.characterId,azureVoiceId:azureVoices[character.characterId]})),
            azureConsent:{approved:true,textOnly:true,approvedBy:azureApprover.trim(),approvedAt:new Date().toISOString(),costBudgetUsd:azureBudget},credentialRef:azureCredentialRef.trim(),region:azureRegion.trim(),costPerMillionCharactersUsd:azureUnitCost,costRecordingRequired:true,voiceClone:false}
            :{provider:speechProvider,roleVoices:cast.map(character=>({speakerId:character.characterId,voiceProfileId:character.voiceProfileId})),voiceClone:false}}:{enabled:false}),
      ...(precisionPreset !== 'standard' ? {precisionPreset} : {})
    };
    if(narrativeEnabled){
      if(!Number.isInteger(narrativeDuration)||narrativeDuration<10||narrativeDuration>900){setError('Choose a narrative duration from 10 to 900 seconds.');return;}
      if(speechProvider==='azure-speech'&&(!azureConsent||!azureApprover.trim()||!/^[A-Z_][A-Z0-9_]{2,99}$/.test(azureCredentialRef.trim())||!azureRegion.trim()||!Number.isFinite(azureUnitCost)||azureUnitCost<=0||!Number.isFinite(azureBudget)||azureBudget<=0)){
        setError('Azure Speech requires explicit text-only consent, an approver, a region, an environment-secret name, configured character pricing and a positive cost budget.');return;}
      try{
        if(demoManifest.trim()){const clips=JSON.parse(demoManifest);if(!Array.isArray(clips))throw new Error('Expected an array of authentic demo clips');request.narrativeVariants!.demoClips=clips;}
        if(sceneApprovalManifest.trim()){const approvals=JSON.parse(sceneApprovalManifest);if(!Array.isArray(approvals))throw new Error('Expected an array of scene approvals');request.narrativeVariants!.sceneApprovals=approvals;}
      }catch(cause){setError(`Check the narrative manifests: ${cause instanceof Error?cause.message:String(cause)}`);return;}
    }
    setStarting(true);
    try {
      const launch = await bridgeRequest<GenerationLaunch>('project.generate', request);
      onClose();
      await onLaunched(launch, mode);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      reportError(cause);
    } finally { setStarting(false); }
  }
  return <div className="settings-backdrop"><form className={`new-project-dialog ${proMode ? '' : 'quick-project-dialog'}`} aria-label="New Progressive Insurance project" onSubmit={event => {event.preventDefault();void generate();}}>
    <header><div><span className="eyebrow">Prompt to production</span><h2><FolderPlus size={21}/> New project</h2></div><button type="button" className="icon-button" aria-label="Close new project" disabled={starting} onClick={onClose}><X size={18}/></button></header>
    <label className="quick-project-prompt">What would you like to create?<textarea autoFocus aria-label="Project brief" rows={5} maxLength={12000} value={brief} onChange={event => setBrief(event.target.value)} placeholder="Explain our product for engineering leaders... or paste a company, product or documentation URL." required/></label>
    <label>Target audience<select aria-label="Target audience for scripts and presentations" value={audience} onChange={event => {setAudience(event.target.value);setAudienceEdited(true);}}>
      <option value="Executive decision-makers">C-suite and executive decision-makers (EBC default)</option>
      <option value="Technical leaders">Technical leaders</option><option value="Tenant owners">Tenant owners</option>
      <option value="Technical leaders and tenant owners">Technical leaders and tenant owners</option><option value="General audience">General audience</option>
      {!['Executive decision-makers', 'Technical leaders', 'Tenant owners', 'Technical leaders and tenant owners', 'General audience'].includes(audience) && <option value={audience}>{audience}</option>}
    </select><small>Applies to video scripts, content and presentations. EBC means executive briefing context; specify technical audiences explicitly. You can adapt the same research later in the project Library.</small></label>
    <label className="narrative-generation-toggle"><span><input type="checkbox" aria-label="Include character story and hybrid" checked={narrativeEnabled} disabled={starting || capabilities?.narrativeVariants === false} onChange={event=>setNarrativeEnabled(event.target.checked)}/> Include character story + hybrid</span>
      <small>{narrativeEnabled?'Generate Classic, Character Story, and Hybrid for review. Three treatments use the same evidence; all requested formats are produced for each.':'Generate the Classic presentation package. Character and Hybrid work will not be scheduled.'}</small></label>
    <p className="quick-project-summary"><strong>Your Progressive Insurance agent + {outputs.length === formats.length ? 'all presentation materials' : 'your selected materials'}.</strong> {formats.filter(format => outputs.includes(format.id)).map(format => format.name).join(', ')}. Flobot researches, builds, refines and verifies{mode === 'auto' ? ' automatically' : ' with tool approvals'}.</p>
    <div className="pro-mode-toggle">
      <fieldset className="generation-mode" aria-label="Generation mode">
        <legend>Generation mode</legend>
        <label><input type="radio" name="generation-mode" checked={mode === 'auto'} onChange={() => setMode('auto')} disabled={starting}/> Automatic</label>
        <label><input type="radio" name="generation-mode" checked={mode === 'guided'} onChange={() => setMode('guided')} disabled={starting}/> Guided</label>
      </fieldset>
      <button type="button" className="secondary-button" aria-expanded={proMode} aria-controls="project-pro-settings" onClick={() => setProMode(value => !value)}>{proMode ? 'Hide Pro settings' : 'Pro mode'}</button>
    </div>
    <div id="project-pro-settings" className="new-project-columns" hidden={!proMode}><section>
      <label>Audience<input aria-label="Project audience" maxLength={200} value={audience} onChange={event => {setAudience(event.target.value);setAudienceEdited(true);}}/></label>
      <label>Project name (optional)<input aria-label="Project name" placeholder="From your prompt" maxLength={160} value={name} onChange={event => {
        setName(event.target.value);
        if (!idEdited) setId(event.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80));
      }}/></label>
      <div className="form-row"><label>Project ID (optional)<input aria-label="Project ID" placeholder="Generated automatically" pattern="[a-z0-9][a-z0-9-]{0,79}" value={id} onChange={event => {setIdEdited(true);setId(event.target.value);}}/></label>
        <label>Context type<select aria-label="Context type" value={kind} onChange={event => setKind(event.target.value as GenerationRequest['kind'])}>
          {['topic', 'company', 'customer', 'framework', 'repository', 'tool'].map(k => <option key={k} value={k}>{k === 'tool' ? 'product / tool' : k}</option>)}
        </select></label></div>
      <label>Source URLs (one per line)<textarea aria-label="Project source URLs" rows={3} value={sourceText} onChange={event => setSourceText(event.target.value)} placeholder="https://company.example/product&#10;https://docs.example/overview"/></label>
      <label>Brand site (optional)<input aria-label="Brand site URL" type="url" maxLength={2048} placeholder="https://company.example — colors and fonts for every output" value={brandUrl} onChange={event => setBrandUrl(event.target.value)}/></label>
      <label>Align for<select aria-label="Audience alignment" value={distribution} onChange={event => setDistribution(event.target.value as '' | 'internal' | 'external')}>
        <option value="">Automatic: from the cited sources</option>
        <option value="internal">Internal: may use internal sources, marked Internal</option>
        <option value="external">External: public or customer-shared sources only</option>
      </select></label>
      <div className="form-row"><label>Voice<select aria-label="Project voice" value={voiceProfile} onChange={event => {setVoiceEdited(true);setVoiceProfile(event.target.value);}}>
        {!profiles.length && <option value="">No voice profiles loaded</option>}
        {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name ?? profile.title ?? profile.id}</option>)}
      </select></label><label>Speech speed<input aria-label="Speech speed" type="number" min={0.5} max={2} step={0.05} value={speed} onChange={event => setSpeed(Number(event.target.value))}/></label></div>
      {narrativeEnabled&&<fieldset className="narrative-advanced"><legend>Character story + hybrid settings</legend>
        <label>Narrative tone<select aria-label="Narrative tone" value={narrativeTone} onChange={event=>setNarrativeTone(event.target.value as typeof narrativeTone)}>{NARRATIVE_TONE_OPTIONS.map(tone=><option key={tone.id} value={tone.id}>{tone.label}</option>)}</select></label>
        <div className="form-row"><label>Target duration (seconds)<input aria-label="Narrative duration" type="number" min={10} max={900} step={1} value={narrativeDuration} onChange={event=>setNarrativeDuration(Number(event.target.value))}/></label>
          <label>Storyboard style<select aria-label="Narrative storyboard style" value={storyboardStyle} onChange={event=>setStoryboardStyle(event.target.value as typeof storyboardStyle)}><option value="cutout-office">Original workplace characters</option><option value="evidence-board">Evidence board</option></select></label></div>
        <label>Character pack<select aria-label="Narrative character pack" value={characterPack} onChange={event => {
          const pack = event.target.value;
          setCharacterPack(pack);
          setCast(castForPack(pack === 'claims-conversation-v1'));
        }}><option value={ORIGINAL_NARRATIVE_PACK}>Original office · Rae and Quinn</option>
          <option value="claims-conversation-v1">Claims conversation · Maya and Jordan</option></select></label>
        {cast.map((character,index)=><div key={character.characterId} className="form-row"><label>{character.characterId} name<input aria-label={`${character.characterId} name`} maxLength={100} value={character.name} onChange={event=>setCast(current=>current.map((item,i)=>i===index?{...item,name:event.target.value}:item))}/></label>
          <label>Wardrobe label<input aria-label={`${character.characterId} wardrobe label`} maxLength={100} value={character.wardrobeLabel} onChange={event=>setCast(current=>current.map((item,i)=>i===index?{...item,wardrobeLabel:event.target.value}:item))}/></label>
          <label>Voice<select aria-label={`${character.characterId} voice`} value={character.voiceProfileId} onChange={event=>setCast(current=>current.map((item,i)=>i===index?{...item,voiceProfileId:event.target.value}:item))}>
            {!profiles.some(profile=>profile.id===character.voiceProfileId)&&<option value={character.voiceProfileId}>{character.voiceProfileId}</option>}{profiles.map(profile=><option key={profile.id} value={profile.id}>{profile.name??profile.title??profile.id}</option>)}</select></label></div>)}
        <label>Speech provider<select aria-label="Narrative speech provider" value={speechProvider} onChange={event=>setSpeechProvider(event.target.value as SpeechConfig['provider'])}><option value="kokoro_onnx">Kokoro ONNX · local</option><option value="kokoro">Kokoro PyTorch · local</option><option value="azure-speech">Azure Speech · explicit consent and budget</option></select></label>
        {speechProvider==='azure-speech'&&<><label><span><input type="checkbox" checked={azureConsent} onChange={event=>setAzureConsent(event.target.checked)}/> I approve sending narration text only to Azure Speech. Record costs; use stock voices without voice cloning.</span></label>
          <label>Consent approver<input value={azureApprover} maxLength={160} onChange={event=>setAzureApprover(event.target.value)}/></label><div className="form-row"><label>Secret reference (no key value)<input value={azureCredentialRef} maxLength={200} onChange={event=>setAzureCredentialRef(event.target.value)}/></label><label>Cost budget (USD)<input type="number" min={.01} step={.01} value={azureBudget} onChange={event=>setAzureBudget(Number(event.target.value))}/></label></div>
          <div className="form-row"><label>Azure region<input value={azureRegion} maxLength={100} onChange={event=>setAzureRegion(event.target.value)}/></label><label>Configured USD per million characters<input type="number" min={.01} step={.01} value={azureUnitCost} onChange={event=>setAzureUnitCost(Number(event.target.value))}/></label></div>
          {cast.map(character=><label key={character.characterId}>{character.name} Azure stock voice<input value={azureVoices[character.characterId]??''} onChange={event=>setAzureVoices(current=>({...current,[character.characterId]:event.target.value}))}/></label>)}</>}
        <label>Authentic demo clip manifest (optional JSON)<textarea aria-label="Authentic demo sources" rows={3} value={demoManifest} onChange={event=>setDemoManifest(event.target.value)} placeholder="Original source clips, hashes, in/out frames and evidence references"/></label>
        <small>Use approved source footage with traceable timestamps. With no source clip, the narrative uses a disclosed illustration and never invents product behavior.</small>
        <label>Scene approval manifest (optional JSON)<textarea aria-label="Narrative scene approvals" rows={2} value={sceneApprovalManifest} onChange={event=>setSceneApprovalManifest(event.target.value)} placeholder="Scene IDs and review, approved or rejected status"/></label>
        <small>Generation continues without blocking editorial prompts. Review, annotate and approve each variant or scene in Narrative review before promotion.</small>
      </fieldset>}
      <div className="form-row"><label>Run time limit<select aria-label="Run time limit" value={timeout} onChange={event => setRunTimeout(event.target.value as NonNullable<GenerationRequest['timeout']>)}>
        {[['5m', '5 minutes'], ['10m', '10 minutes'], ['15m', '15 minutes'], ['30m', '30 minutes'], ['1h', '1 hour (full run)']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label><label>Review precision<select aria-label="Review precision" value={precisionPreset} onChange={event => setPrecisionPreset(event.target.value as NonNullable<GenerationRequest['precisionPreset']>)}>
        {[['draft', 'Draft: 2 rounds'], ['standard', 'Standard: 4 rounds'], ['high', 'High: 6 rounds'], ['maximum', 'Maximum: 8 rounds']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label></div>
      <label><input type="checkbox" aria-label="Quick pass" checked={quickPass} onChange={event => setQuickPass(event.target.checked)}/> Quick pass: full pipeline and gates, lighter 15 fps video, same audio</label>
      <label><input type="checkbox" aria-label="Adversarial video bakeoff" checked={adversarialBakeoff} disabled={!outputs.includes('remotion') || capabilities?.adversarialBakeoff === false && !adversarialBakeoff} onChange={event => setAdversarialBakeoff(event.target.checked)}/> Adversarial video bakeoff</label>
      <p>Compare three original videos with different stories, delivery and authored visuals. Keep the first as a rejected baseline and release a verified winner within the run time limit.</p>
      <fieldset><legend>Generate outputs</legend><div className="output-options">{formats.map(format => <label key={format.id}><input type="checkbox" checked={outputs.includes(format.id)} onChange={event => setOutputs(current => event.target.checked ? [...current, format.id] : current.filter(value => value !== format.id))}/>{format.name}</label>)}</div></fieldset>
    </section><section>
      <h3>Attach library context <span className="count">{paths.length}</span></h3><p>Choose skills, agents, product documents, or reusable assets. The agent retrieves selected material as needed.</p>
      <input aria-label="Find project library context" placeholder="Find a skill, product or diagram" value={query} onChange={event => setQuery(event.target.value)}/>
      {paths.length > 0 && <div className="selected-context">{paths.map(path => <button type="button" key={path} onClick={() => setPaths(current => current.filter(p => p !== path))} title={`Remove ${path}`}>{path.split('/').slice(-2).join('/')} <X size={12}/></button>)}</div>}
      <div className="context-picker">{candidates.slice(0, 50).map(item => <label key={item.path}><input type="checkbox" checked={paths.includes(item.path!)} onChange={event => setPaths(current => event.target.checked ? [...current, item.path!] : current.filter(p => p !== item.path))}/><span><strong>{item.title ?? item.name ?? item.id}</strong><small>{item.path}</small></span></label>)}</div>
      {candidates.length > 50 && <p>Narrow the search to find additional entries.</p>}
    </section></div>
    {error && <p className="error-banner" role="alert">{error}</p>}
    {busyAgent && <p role="status">Stop or finish the current agent turn before starting another project.</p>}
    <footer><span role="status">{starting ? 'Creating the project and starting the agent…' : !brief.trim() ? 'Enter a project brief to start.' : mode === 'auto' ? 'The agent will research, render, and verify the selected outputs.' : 'The agent will ask for tool approvals.'}</span>
      <button type="submit" className="primary-button" disabled={starting || busyAgent || !isNative || !brief.trim()}><Sparkles size={16}/>{starting ? 'Starting…' : mode === 'auto' ? 'Generate automatically' : 'Generate with approvals'}</button></footer>
  </form></div>;
}
