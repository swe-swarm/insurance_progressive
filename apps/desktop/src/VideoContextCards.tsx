import { useEffect, useState } from 'react';
import type { ProjectVideoContexts, VideoContextManifest, VideoDesignReview } from '../../../library/integrations/copilot/video-context.types';
import { bridgeRequest, isNative } from './bridge';
import './video-context.css';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function ContextCard({context}: {context: VideoContextManifest}) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [review, setReview]=useState(context.review);
  const [message,setMessage]=useState('');
  const [saving,setSaving]=useState(false);
  const frame = context.frames[frameIndex];
  const sourceUrl = context.source.url;
  return <article className="video-context-card">
    <header><h4>{context.title}</h4><span>{context.coverage.status}</span></header>
    <p>{context.source.publisher || context.source.path} · {context.rights.usage}</p>
    <p>{context.coverage.frameCount} sampled frames · {context.coverage.ocrFrameCount} OCR frames · {context.coverage.captionCueCount} caption cues</p>
    {frame && <figure>
      {frame.previewUrl && <img src={frame.previewUrl} loading="lazy" alt={`Sample from ${context.title} at ${clock(frame.timestampSeconds)}`}/>}
      <figcaption>Sample {frameIndex + 1} of {context.frames.length} · {clock(frame.timestampSeconds)}
        {frame.yumlog.verified && ' · Verified by Yumlog'}</figcaption>
      {context.frames.length > 1 && <label>Sample time<input type="range" aria-label={`Sample time for ${context.title}`} min={0} max={context.frames.length - 1} value={frameIndex} onChange={event => setFrameIndex(Number(event.target.value))}/></label>}
      <div className="sample-palette">{frame.palette.map(color => <span key={color.hex} title={`${color.hex} · ${Math.round(color.fraction * 100)}%`} style={{backgroundColor:color.hex}}/>)}</div>
      {frame.ocr.text && <p><strong>Visible text</strong> {frame.ocr.text}</p>}
    </figure>}
    {!frame && context.thumbnail?.previewUrl && <figure><img src={context.thumbnail.previewUrl} alt={`Publisher thumbnail for ${context.title}`}/><figcaption>Publisher thumbnail</figcaption></figure>}
    <details><summary>Source evidence and coverage</summary>
      {context.coverage.notes.map(note => <p key={note}>{note}</p>)}
      {context.observedRoleMentions.map((role, i) => <p key={i}><strong>{role.role}</strong> · {clock(role.timestampSeconds)} · {role.excerpt}</p>)}
      {context.captions.slice(0, 4).map((cue, i) => <p key={i}>{clock(cue.startSeconds)} · {cue.text}</p>)}
      {context.provenance.map((engine,i) => <p key={i}>{engine.engine} · {engine.role} · {engine.status}</p>)}
      {sourceUrl && /^https?:\/\//i.test(sourceUrl) && <a href={sourceUrl} target="_blank" rel="noreferrer">Publisher source</a>}
      {context.cardUrl && <a href={context.cardUrl} target="_blank" rel="noreferrer">Evidence card</a>}
    </details>
    <details><summary>{review ? 'Editorial observations · ' + review.reviewer : 'Add editorial observations'}</summary>
      <form className="video-review-fields" onSubmit={async event=>{
        event.preventDefault();
        const fields=new FormData(event.currentTarget);
        setSaving(true);setMessage('');
        try {
          const result=await bridgeRequest<VideoDesignReview>('project.videoContext.review',{
            projectId:context.projectId, contextId:context.contextId,
            review:{...Object.fromEntries(fields.entries()),frameSha256:frame?.sha256 ?? context.thumbnail?.sha256 ?? null}
          });
          setReview(result);setMessage('Saved observations to project research.');
        } catch(error){setMessage(error instanceof Error ? error.message : String(error));}
        finally{setSaving(false);}
      }}>
        <label>Reviewer<input name="reviewer" maxLength={100} required defaultValue={review?.reviewer}/></label>
        {([['appearance','Look and composition'],['tone','Tone and delivery'],['roles','Roles shown or credited']] as const).map(([key,label])=><label key={key}>{label}
          <textarea name={key} maxLength={2000} rows={2} defaultValue={review?.[key]}/></label>)}
        <small>{frame ? 'These notes cite the selected frame at '+clock(frame.timestampSeconds)+'.' : 'These notes cite the available source evidence.'}</small>
        <button className="secondary-button" disabled={saving}>{saving?'Saving…':'Save observations'}</button>
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  </article>;
}

export function VideoContextCards({projectId, version}: {projectId: string; version: number}) {
  const [contexts, setContexts] = useState<VideoContextManifest[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    setContexts([]);
    if (!projectId || !isNative) return;
    let current = true;
    setError('');
    void bridgeRequest<ProjectVideoContexts>('project.videoContext.list', {projectId}).then(result => {
      if (current && result.projectId === projectId) setContexts(result.contexts);
    }).catch(reason => { if (current) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { current = false; };
  }, [projectId, version]);
  if (!error && !contexts.length) return null;
  return <section className="brand-inventory video-context-list" aria-label="Video research">
    <h3>Video research</h3>
    {error && <p role="alert">{error}</p>}
    {contexts.map(context => <ContextCard key={context.contextId} context={context}/>)}
  </section>;
}
