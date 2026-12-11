import {useEffect, useId, useRef, useState, type KeyboardEvent} from 'react';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import {download, Poster, SourceLink, mediaUrl, sourceUrl, type Project, type Video} from './shared';
import {agentConnection, feedbackAgent, feedbackEventValue, flipcardProblems, isRating, makeFlipcard, maxCommentLength,
  ratingLabel, ratingValues, reviewExtension, schemaUrl, stageMessages, submitFeedback, tabs} from './flipcards.mjs';
import './video-flipcard.css';

export type Submission = {status: 'filed' | 'unconfirmed' | 'not-connected' | 'failed'; at: string;
  issueUrl?: string; issueNumber?: number; message?: string; reply?: string};
export type Review = {rating: number | null; comment: string; submission: Submission | null; legacyVote?: 1 | -1};
export type AgentConfig = Record<string, unknown> | null;
type Props = {
  project: Project; video?: Video; review: Review; editable: boolean; agentConfig: AgentConfig;
  save: (video: Video, patch: Partial<Review>) => boolean; close: () => void;
};

function SubmissionResult({submission}: {submission: Submission}) {
  const when = new Date(submission.at).toLocaleString();
  if (submission.status === 'filed') return <>Filed as issue <a href={submission.issueUrl}>#{submission.issueNumber}</a> on {when}.</>;
  return <>{submission.message ?? 'Not sent.'} ({when}){submission.reply && <blockquote>Agent reply: {submission.reply}</blockquote>}</>;
}

export function VideoFlipcard({project, video, review, editable, agentConfig, save, close}: Props) {
  const [tab, setTab] = useState(tabs[0].id);
  const [comment, setComment] = useState(review.comment);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<Submission | null>(null);
  const [busy, setBusy] = useState(false);
  const sendingRef = useRef(false);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const firstTab = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const clientUrl = useBaseUrl('/video-library/agent-feedback.js');
  const poster = mediaUrl(video?.poster);
  const movie = video?.movie;
  const taggingPath = `/tagging?video=${encodeURIComponent(video?.id ?? '')}`;
  const tagging = typeof window === 'undefined' ? '' : new URL(taggingPath, window.location.origin + '/insurance_progressive/').href;
  const links = {
    poster: video?.poster ? poster : undefined,
    movie,
    source: video ? sourceUrl(video.source) : undefined,
    tagging: video?.movie ? tagging : undefined,
  };
  const draft = {...review, comment: comment.trim()};
  const manifest = makeFlipcard(project, video, links, video ? draft : null);
  const problems = flipcardProblems(manifest);
  const extension = manifest.metadata[reviewExtension];
  const json = JSON.stringify(manifest, null, 2);
  const filename = `${manifest.id.replace(/[^a-z0-9._-]+/gi, '-')}.flipcard.json`;
  const connection = agentConnection(agentConfig);
  const rated = isRating(review.rating);
  const loadClient = () => import(/* webpackIgnore: true */ new URL(clientUrl, window.location.href).href);
  useEffect(() => {firstTab.current?.focus();}, []);
  useEffect(() => {
    if (video && connection.connected) loadClient().then((client) => client.prepare(agentConfig, window.location.href)).catch(() => undefined);
  }, [connection.connected]);

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    goTo(tabs[next].id);
  }
  function goTo(name: string) {
    setTab(name);
    tabRefs.current[tabs.findIndex((item) => item.id === name)]?.focus();
  }

  async function send(selected: Video) {
    if (sendingRef.current) return;
    if (!rated) { setMessage('Choose a rating from 1 to 10 before submitting.'); return; }
    if (!save(selected, {comment: comment.trim()})) { setMessage('Your feedback could not be saved in this browser, so it was not sent.'); return; }
    sendingRef.current = true; setBusy(true); setResult(null); setMessage('Preparing your feedback…');
    const sent = {...review, comment: comment.trim()};
    const flipcard = makeFlipcard(project, selected, links, {...sent, submission: null});
    const value = feedbackEventValue({project, video: selected, review: sent, flipcard, page: window.location.href, source: sourceUrl(selected.source)});
    try {
      const outcome = await submitFeedback({config: agentConfig, loadClient, value, pageUrl: window.location.href,
        onStage: (stage: keyof typeof stageMessages) => setMessage(stageMessages[stage] ?? '')}) as Submission;
      const stored = save(selected, {submission: outcome});
      setResult(outcome); setMessage(stored ? '' : 'The result could not be stored in this browser.');
    } finally {
      sendingRef.current = false; setBusy(false);
    }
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
        <fieldset className="library-rating">
          <legend>Rate this exact render from 1 to 10</legend>
          <div className="library-rating-scale">{ratingValues.map((value: number) => <label key={value}>
            <input type="radio" name={`${id}-rating`} value={value} checked={review.rating === value} disabled={!editable}
              onChange={() => save(video, {rating: value})} />
            <span aria-hidden="true">{value}</span>
            <span className="library-sr-only">{value}{value === 1 ? ' (poor)' : value === 10 ? ' (excellent)' : ''}</span>
          </label>)}</div>
          <div className="library-rating-ends" aria-hidden="true"><span>1 = Poor</span><span>10 = Excellent</span></div>
        </fieldset>
        <p role="status">{rated ? `Selected: ${ratingLabel(review.rating)}` : 'No rating selected yet.'}</p>
        {review.legacyVote && <p className="library-meta">Converted from your earlier thumbs {review.legacyVote > 0 ? 'up' : 'down'} on the old two-choice scale. Adjust it if needed.</p>}
        <div className="library-actions">
          <button type="button" onClick={() => goTo('comments')}>Continue to comments</button>
          <button type="button" disabled={!editable || !rated} onClick={() => save(video, {rating: null})}>Clear rating</button>
        </div>
      </> : <p>No video rendered. There is nothing to rank yet.</p>)}
      {name === 'comments' && (video ? <>
        <form onSubmit={(event) => {event.preventDefault(); void send(video);}} noValidate>
          <p>{rated ? <>Rating: <strong>{ratingLabel(review.rating)}</strong> <button type="button" onClick={() => goTo('ranking')}>Change rating</button></>
            : <>No rating yet. <button type="button" onClick={() => goTo('ranking')}>Choose a rating</button> to enable Submit.</>}</p>
          <label className="library-field">Written feedback<textarea value={comment} rows={5} maxLength={maxCommentLength} disabled={!editable}
            onChange={(event) => {setComment(event.target.value); setMessage('');}} /></label>
          <p className="library-meta">{comment.length} / {maxCommentLength} characters</p>
          <p className="library-meta">{connection.connected
            ? `Submit signs you in with Microsoft and sends the rating, comment and Flipcard JSON to the Copilot Studio agent ${feedbackAgent.name}, which files an issue in ${feedbackAgent.repo}.`
            : `${connection.reason} Submit keeps your feedback in this browser.`}</p>
          <div className="library-actions">
            <button type="submit" className="library-primary" disabled={!editable || !rated || busy} aria-busy={busy}>{busy ? 'Sending…' : 'Submit feedback'}</button>
            <button type="button" disabled={!editable} onClick={() => setMessage(save(video, {comment: comment.trim()}) ? 'Saved in this browser. Not sent.' : 'Could not save in this browser.')}>Save locally</button>
          </div>
          <p role="status" className="library-flip-result">{message}
            {!message && result && <SubmissionResult submission={result} />}
            {!message && !result && review.submission && <>Last submission: <SubmissionResult submission={review.submission} /></>}</p>
        </form>
        {video.movie && <Link to={taggingPath}>Open timecoded feedback and comparisons</Link>}
      </> : <p>Comments are available once a render exists.</p>)}
      {name === 'schema' && <>
        <p>This card follows the <a href={schemaUrl}>Microsoft Flipcard v0.1 schema</a>. Version 0.1 accepts extra data only inside <code>metadata</code>, so
          the rating, comment and last submission travel in <code>metadata["{reviewExtension}"]</code>.</p>
        <p role="status">{problems.length ? `Does not match Flipcard v0.1: ${problems.join('; ')}`
          : `Matches the Flipcard v0.1 structure: ${Object.keys(manifest).length} top-level fields${extension ? `, review in metadata.${reviewExtension}` : ''}.`}</p>
        <button type="button" onClick={() => download(filename, json)}>Download Flipcard JSON</button>
        <details open><summary>Card JSON</summary><pre>{json}</pre></details>
      </>}
    </section>)}
  </div>;
}
