import {useEffect, useId, useRef, useState, type KeyboardEvent} from 'react';
import Link from '@docusaurus/Link';
import {download, Poster, SourceLink, mediaUrl, sourceUrl, type Project, type Video} from './shared';
import {makeFlipcard, maxCommentLength, tabs} from './flipcards.mjs';
import './video-flipcard.css';

type Review = {vote: -1 | 0 | 1; comment: string};
type Props = {
  project: Project; video?: Video; review: Review; editable: boolean;
  save: (video: Video, patch: Partial<Review>) => boolean; close: () => void;
};

export function VideoFlipcard({project, video, review, editable, save, close}: Props) {
  const [tab, setTab] = useState(tabs[0].id);
  const [comment, setComment] = useState(review.comment);
  const [message, setMessage] = useState('');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const firstTab = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const poster = mediaUrl(video?.poster);
  const movie = video?.movie;
  const taggingPath = `/tagging?video=${encodeURIComponent(video?.id ?? '')}`;
  const tagging = typeof window === 'undefined' ? '' : new URL(taggingPath, window.location.origin + '/insurance_progressive/').href;
  const manifest = makeFlipcard(project, video, {
    poster: video?.poster ? poster : undefined,
    movie,
    source: video ? sourceUrl(video.source) : undefined,
    tagging: video?.movie ? tagging : undefined,
  });
  const json = JSON.stringify(manifest, null, 2);
  const filename = `${manifest.id.replace(/[^a-z0-9._-]+/gi, '-')}.flipcard.json`;
  useEffect(() => {firstTab.current?.focus();}, []);

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    setTab(tabs[next].id);
    tabRefs.current[next]?.focus();
  }

  return <div className="library-card-body library-flip-back">
    <header className="library-actions library-flip-heading">
      <h2>{video?.title ?? project.title}</h2>
      <button type="button" onClick={close}>Back to front</button>
    </header>
    <div className="library-flip-tabs" role="tablist" aria-label="Flipcard details">{tabs.map(({id: name, label}, index) =>
      <button type="button" key={name} ref={(element) => {tabRefs.current[index] = element; if (index === 0) firstTab.current = element;}}
        id={`${id}-tab-${name}`} role="tab" aria-selected={tab === name} aria-controls={`${id}-panel-${name}`}
        tabIndex={tab === name ? 0 : -1} onKeyDown={(event) => moveTab(event, index)} onClick={() => setTab(name)}>{label}</button>
    )}</div>
    {tabs.map(({id: name}) => <section key={name} id={`${id}-panel-${name}`} role="tabpanel"
      aria-labelledby={`${id}-tab-${name}`} hidden={tab !== name} tabIndex={0}>
      {name === 'overview' && <>
        {video && <Poster video={video} />}
        <p>{project.description}</p>
        <p className="library-meta">{video?.state ?? 'Not rendered'} / {video?.collection ?? 'project'}</p>
        {!video && <ul>{project.blockers.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
        <p>{project.note}</p>
      </>}
      {name === 'evidence' && <>
        {video && <><p>Media SHA-256</p><code className="library-digest">{video.digest}</code></>}
        <ul>{video && <li><SourceLink source={video.source}>Source movie</SourceLink></li>}
          {video?.qc && <li><SourceLink source={video.qc}>Matching media analysis</SourceLink></li>}
          {project.evidence.map((source) => <li key={source}><SourceLink source={source} /></li>)}</ul>
        {video && !video.qc && <p>No matching media analysis recorded.</p>}
      </>}
      {name === 'ranking' && (video ? <>
        <p>Rank this exact render in this browser. Thumbs up (+1) sorts above unranked, then thumbs down (−1).</p>
        <div className="library-actions">
          <button type="button" disabled={!editable} aria-pressed={review.vote === 1} onClick={() => save(video, {vote: review.vote === 1 ? 0 : 1})}>👍 Thumbs up</button>
          <button type="button" disabled={!editable} aria-pressed={review.vote === -1} onClick={() => save(video, {vote: review.vote === -1 ? 0 : -1})}>👎 Thumbs down</button>
        </div>
        <p role="status">{review.vote === 1 ? 'Thumbs up' : review.vote === -1 ? 'Thumbs down' : 'Unranked'}</p>
      </> : <p>No video rendered. There is nothing to rank yet.</p>)}
      {name === 'comments' && (video ? <>
        <p>One editable note per render, saved only in this browser.</p>
        <form onSubmit={(event) => {event.preventDefault(); setMessage(save(video, {comment: comment.trim()}) ? 'Note saved in this browser.' : 'Note could not be saved.');}}>
          <label className="library-field">Revision note<textarea value={comment} rows={4} maxLength={maxCommentLength} onChange={(event) => {setComment(event.target.value); setMessage('');}} /></label>
          <button type="submit" disabled={!editable}>Save local note</button>
          <p role="status">{message}</p>
        </form>
        {video.movie && <Link to={taggingPath}>Open timecoded feedback and comparisons</Link>}
      </> : <p>Revision notes are available once a render exists.</p>)}
      {name === 'schema' && <>
        <p><a href={manifest.$schema}>Flipcard v0.1 schema</a>. Local votes and notes are not included in this export.</p>
        <button type="button" onClick={() => download(filename, json)}>Download Flipcard JSON</button>
        <details><summary>Preview JSON</summary><pre>{json}</pre></details>
      </>}
    </section>)}
  </div>;
}
