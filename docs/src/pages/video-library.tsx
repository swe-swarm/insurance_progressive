import {useEffect, useRef, useState} from 'react';
import Link from '@docusaurus/Link';
import {catalog, LibraryShell, Modal, Player, Poster, SourceLink, Stats, videos, type Project, type Video} from '../components/library/shared';
import useBaseUrl from '@docusaurus/useBaseUrl';
import {VideoFlipcard, type AgentConfig, type Review} from '../components/library/VideoFlipcard';
import {isRating, parseReviews, rankScore, reviewFor, reviewKey, reviewStorageKey, serializeReviews, updateReview} from '../components/library/flipcards.mjs';

type Reviews = Record<string, Review>;

function RevisionViewer({video, onClose}: {video: Video; onClose: () => void}) {
  const project = catalog.projects.find((item) => item.id === video.projectId)!;
  const [compare, setCompare] = useState('');
  const other = videos.find((item) => item.id === compare);
  return <Modal title={video.title} onClose={onClose}>
    <p className="library-notice">{project.note}</p>
    <div className={other ? 'library-comparison' : ''}>
      <section><h3>{video.title}</h3><Player key={video.id} video={video} /></section>
      {other && <section><h3>{other.title}</h3><Player key={other.id} video={other} /></section>}
    </div>
    <label className="library-field">Compare another render
      <select value={compare} onChange={(event) => setCompare(event.target.value)}>
        <option value="">No comparison</option>
        {project.revisions.filter((item) => item.id !== video.id && item.movie).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
    </label>
    <p className="library-meta">Every selection retains its exact path, duration, frame rate and SHA-256. Playback uses the committed GitHub LFS media URL.</p>
    <details><summary>File integrity and evidence</summary>
      <p>SHA-256 <code className="library-digest">{video.digest}</code></p>
      <div className="library-actions"><SourceLink source={video.source}>Source movie</SourceLink>
        {video.qc ? <SourceLink source={video.qc}>Matching media analysis</SourceLink> : <span>No matching media analysis recorded.</span>}
        {project.evidence.map((source) => <SourceLink key={source} source={source} />)}
      </div>
    </details>
    <Link className="button button--primary" to={`/tagging?video=${encodeURIComponent(video.id)}`}>Tag this revision</Link>
  </Modal>;
}

function ProjectCard({project, video, onPlay, reviews, ready, agentConfig, save}: {
  project: Project; video?: Video; onPlay: (video: Video) => void; reviews: Reviews;
  ready: boolean; agentConfig: AgentConfig; save: (video: Video, patch: Partial<Review>) => boolean;
}) {
  const [revisionId, setRevisionId] = useState(video?.id ?? project.revisions[0]?.id ?? '');
  const [flipped, setFlipped] = useState(false);
  const flipButton = useRef<HTMLButtonElement>(null);
  const selected = video ?? project.revisions.find((item) => item.id === revisionId) ?? project.revisions[0];
  const review: Review = reviewFor(selected, reviews);
  if (flipped) return <article className="library-card">
    <VideoFlipcard key={selected ? reviewKey(selected) : project.id} project={project} video={selected}
      review={review} editable={ready} agentConfig={agentConfig} save={save} close={() => setFlipped(false)} />
  </article>;
  return <article className="library-card">
    {selected ? <button className="library-play" onClick={() => onPlay(selected)} aria-label={`Play ${selected.title}`}>
      <Poster video={selected} /><span className="library-play-icon" aria-hidden="true">&#9654;</span>
    </button> : <div className="library-unrendered"><span aria-hidden="true">&#9719;</span><strong>No video rendered</strong><p>Evidence and next steps below</p></div>}
    <div className="library-card-body">
      <div className="library-meta"><span className={`library-badge ${selected ? '' : 'library-badge--warning'}`}>{selected?.state ?? 'Not rendered'}</span>
        {selected && <span className="library-badge">{selected.visualLabel ?? 'Original'}</span>}
        <span>{project.revisions.length} renders</span>
        {isRating(review.rating) && <span className="library-badge">Rated {review.rating}/10</span>}</div>
      <h2>{video ? video.title : project.title}</h2><p>{project.description}</p>
      {selected && !video && <label className="library-field">Revision
        <select value={selected.id} onChange={(event) => setRevisionId(event.target.value)}>
          {project.revisions.map((item) => <option key={item.id} value={item.id}>{item.revision}{item.voice ? ` / ${item.voice}` : ''} / {item.collection} / {item.visualLabel ?? 'Original'}</option>)}
        </select>
      </label>}
      {selected ? <div className="library-actions">
        <button className="library-primary" onClick={() => onPlay(selected)}>Watch &amp; compare</button>
        <Link to={`/tagging?video=${encodeURIComponent(selected.id)}`}>Add feedback</Link>
      </div> : <><ul className="library-blockers">{project.blockers.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        <details><summary>Why it stopped</summary><p>{project.note}</p></details></>}
      <div className="library-actions library-card-footer"><button type="button" ref={flipButton} onClick={() => setFlipped(true)}>Flipcard details</button>{project.evidence.slice(0, 2).map((source) => <SourceLink key={source} source={source} />)}</div>
    </div>
  </article>;
}

export default function VideoLibrary() {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [visualFilter, setVisualFilter] = useState('all');
  const [allRevisions, setAllRevisions] = useState(true);
  const [selected, setSelected] = useState<Video | null>(null);
  const [order, setOrder] = useState('catalog');
  const [reviews, setReviews] = useState<Reviews>({});
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [agentConfig, setAgentConfig] = useState<AgentConfig>(null);
  const agentConfigUrl = useBaseUrl('/video-library/agent-config.json');
  useEffect(() => {
    fetch(agentConfigUrl, {cache: 'no-store'}).then((response) => response.ok ? response.json() : null)
      .then((config) => setAgentConfig(config), () => setAgentConfig(null));
  }, [agentConfigUrl]);
  useEffect(() => {
    function refresh() {
      try {
        setReviews(parseReviews(window.localStorage.getItem(reviewStorageKey)));
        setReady(true); setStorageError('');
      } catch {
        setReady(false); setStorageError('Local Flipcard reviews could not be read. Existing data was not changed.');
      }
    }
    function onStorage(event: StorageEvent) {if (event.key === reviewStorageKey || event.key === null) refresh();}
    refresh(); window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  function saveReview(video: Video, patch: Partial<Review>) {
    if (!ready) return false;
    try {
      const latest = updateReview(parseReviews(window.localStorage.getItem(reviewStorageKey)), video, patch);
      window.localStorage.setItem(reviewStorageKey, serializeReviews(latest));
      setReviews(latest); setStorageError(''); return true;
    } catch {
      setStorageError('Local Flipcard review could not be saved. Existing data was not changed.');
      return false;
    }
  }
  const projects = catalog.projects.map((project) => ({...project, revisions: project.revisions.filter((video) =>
    visualFilter === 'all' || (video.visualLabel ?? 'Original') === visualFilter)})).filter((project) =>
    (visualFilter === 'all' || project.revisions.length > 0) &&
    (filter === 'all' || (filter === 'rendered' ? project.revisions.length > 0 : project.revisions.length === 0)) &&
    `${project.title} ${project.description} ${project.revisions.map((v) => v.title).join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  const showRevisions = allRevisions || order === 'ranking';
  const cards = projects.flatMap((project): {project: Project; video?: Video}[] =>
    showRevisions && project.revisions.length ? project.revisions.map((video) => ({project, video})) : [{project}]);
  if (order === 'ranking') cards.sort((a, b) => rankScore(b.video, reviews) - rankScore(a.video, reviews));
  return <LibraryShell title="Revision Library" description="Every committed insurance_progressive revision and generated video, with exact artifact identity, evidence and Flipcard reviews that can be sent to Autobot Claims.">
    <Stats items={[{value: videos.length, label: 'Playable videos'}, {value: catalog.projects.flatMap((p) => p.revisions).length, label: 'Recorded outputs'}, {value: catalog.projects.length, label: 'Projects'}]} />
    <p className="library-notice">The catalog includes committed revisions, release variants, review candidates and generated intermediates. Source footage is excluded. Playback streams directly from GitHub Media; Flipcard JSON follows Microsoft Flipcard v0.1. <Link to="/docs/platform/video-library">Catalog contract</Link></p>
    <div className="library-toolbar">
      <label className="library-field library-search">Search projects<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Claims, workshop, transformation..." /></label>
      <label className="library-field">Production state<select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All projects</option><option value="rendered">Has video</option><option value="blocked">Not rendered</option></select></label>
      <label className="library-field">Visual version<select value={visualFilter} onChange={(event) => setVisualFilter(event.target.value)}><option value="all">All visuals</option>{['Original', 'Editorial', 'Studio'].map((label) => <option key={label}>{label}</option>)}</select></label>
      <label className="library-field">Sort<select value={order} onChange={(event) => setOrder(event.target.value)}><option value="catalog">Catalog order</option><option value="ranking">My ranking</option></select></label>
      <label className="library-checkbox"><input type="checkbox" checked={showRevisions} disabled={order === 'ranking'} onChange={(event) => setAllRevisions(event.target.checked)} />Show every render</label>
    </div>
    {storageError && <p role="alert" className="library-error">{storageError}</p>}
    {order === 'ranking' && <p className="library-notice">My ranking shows individual renders, highest rating (10) first, then unranked renders. Ratings are saved in this browser until you submit them.</p>}
    <p role="status">{cards.length} {showRevisions ? 'items' : 'projects'} shown</p>
    <div className="library-grid">{cards.map(({project, video}) =>
      <ProjectCard key={video ? `render:${video.id}` : `project:${project.id}`} project={project} video={video}
        onPlay={setSelected} reviews={reviews} ready={ready} agentConfig={agentConfig} save={saveReview} />)}</div>
    {!projects.length && <p className="library-empty">No projects match. Change the search or production-state filter.</p>}
    {selected && <RevisionViewer video={selected} onClose={() => setSelected(null)} />}
  </LibraryShell>;
}
