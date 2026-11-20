import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  Braces,
  Captions,
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Eye,
  File,
  FileArchive,
  FileText,
  Film,
  FlipHorizontal2,
  Image as ImageIcon,
  LayoutGrid,
  Music2,
  Presentation,
  RefreshCw,
  Table2,
  X
} from 'lucide-react';
import { bridgeRequest, isNative } from './bridge';
import { ProjectAudience } from './ProjectAudience';
import { NarrativeReview } from './NarrativeReview';
import { createProjectOutputCard, projectCardRefreshMs } from '../../../packages/core/src/project-output-card';
import type {
  ProjectLibrary as Inventory,
  ProjectLibraryItem as Output
} from '../../../library/integrations/copilot/project-library.types';
import './project-library.css';

const formats = {
  pptx: { name: 'PowerPoint', Icon: Presentation },
  ppt: { name: 'PowerPoint', Icon: Presentation },
  pdf: { name: 'PDF', Icon: FileText },
  html: { name: 'HTML', Icon: Code2 },
  docx: { name: 'Word', Icon: FileText },
  doc: { name: 'Word', Icon: FileText },
  adaptiveDeck: { name: 'AdaptiveDeck', Icon: LayoutGrid },
  png: { name: 'PNG', Icon: ImageIcon },
  jpeg: { name: 'JPEG', Icon: ImageIcon },
  gif: { name: 'GIF', Icon: ImageIcon },
  webp: { name: 'WebP', Icon: ImageIcon },
  video: { name: 'Video', Icon: Film },
  audio: { name: 'Audio', Icon: Music2 },
  captions: { name: 'Captions', Icon: Captions },
  xlsx: { name: 'Excel', Icon: Table2 },
  markdown: { name: 'Markdown', Icon: Braces },
  zip: { name: 'ZIP', Icon: FileArchive }
} as const;

function formatInfo(format: string) {
  return formats[format as keyof typeof formats] ?? { name: format, Icon: File };
}

function fileSize(bytes: number) {
  const unit = bytes >= 1024 ** 3 ? 3 : bytes >= 1024 ** 2 ? 2 : bytes >= 1024 ? 1 : 0;
  return `${Number((bytes / 1024 ** unit).toFixed(1))} ${['B', 'KB', 'MB', 'GB'][unit]}`;
}

type Card = ReturnType<typeof createProjectOutputCard>;

function FileActions({ item, card }: { item: Output; card: Card }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  async function open() {
    setOpening(true);
    setError('');
    try {
      await bridgeRequest('library.open', { projectId: card.projectId, path: card.back.path });
    } catch (reason) {
      setError(String(reason instanceof Error ? reason.message : reason));
    } finally {
      setOpening(false);
    }
  }
  return (
    <>
      {card.actions.includes('open') && (
        <button
          className="output-action"
          disabled={opening}
          onClick={() => void open()}
          aria-label={`Open full file: ${card.front.title}`}
        >
          <ArrowUpRight size={15} />
          {opening ? 'Opening…' : 'Open full file'}
        </button>
      )}
      {card.actions.includes('download') && (
        <a
          className="output-action output-download"
          href={item.url}
          download={card.back.path.split('/').at(-1)}
          aria-label={`Download ${card.front.title}`}
          title="Download original file"
        >
          <Download size={15} />
        </a>
      )}
      {error && (
        <p role="alert" className="output-error">
          {error}
        </p>
      )}
    </>
  );
}

function OutputTile({ item, projectId, onPreview }: { item: Output; projectId: string; onPreview: () => void }) {
  const card = createProjectOutputCard({ ...item, projectId });
  const { name, Icon } = formatInfo(card.back.format);
  const [failed, setFailed] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const faceId = useId();
  const image = item.previewPages?.[0] ?? (item.previewType === 'image' ? item.previewUrl : undefined);
  const firstSlide = item.slides?.[0];
  const visual = firstSlide ? (
    <div className="output-slide-thumb" aria-hidden="true">
      <strong>{firstSlide.title}</strong>
      <p>{firstSlide.text.join(' ')}</p>
    </div>
  ) : !failed && image ? (
    <img src={image} alt="" loading="lazy" onError={() => setFailed(true)} />
  ) : !failed && item.previewType === 'video' && item.previewUrl ? (
    <video
      muted
      playsInline
      preload="metadata"
      src={item.previewUrl}
      aria-hidden="true"
      onError={() => setFailed(true)}
    />
  ) : item.previewType === 'html' && item.previewUrl ? (
    <iframe
      inert
      tabIndex={-1}
      title={`Thumbnail of ${item.title}`}
      src={item.previewUrl}
      sandbox=""
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  ) : (
    <Icon className="output-type-icon" size={45} strokeWidth={1.35} aria-hidden="true" />
  );
  return (
    <article className="output-tile" data-format={card.back.format} aria-label={`${name} · ${card.front.title}`}>
      <button
        type="button"
        className="output-flip"
        aria-label={`File details for ${card.front.title}`}
        title={flipped ? 'Return to preview' : 'Show file details'}
        aria-pressed={flipped}
        aria-controls={faceId}
        onClick={() => setFlipped((current) => !current)}
      >
        <FlipHorizontal2 size={15} />
      </button>
      <div id={faceId} className={flipped ? 'output-file-details' : 'output-thumbnail'}>
        {flipped ? (
          <dl>
            <dt>File</dt>
            <dd>{card.back.path}</dd>
            {card.back.tags?.length ? (
              <>
                <dt>Tags</dt>
                <dd>{card.back.tags.join(' · ')}</dd>
              </>
            ) : null}
            <dt>Modified</dt>
            <dd>
              <time dateTime={card.back.modifiedAt}>{new Date(card.back.modifiedAt).toLocaleString()}</time>
            </dd>
            <dt>Type</dt>
            <dd>{card.back.mediaType}</dd>
          </dl>
        ) : (
          <>
            {visual}
            {card.actions.includes('preview') && (
              <button className="output-preview-cover" onClick={onPreview} aria-label={`Preview ${card.front.title}`}>
                <span>
                  <Eye size={14} />
                  Preview
                </span>
              </button>
            )}
          </>
        )}
      </div>
      <div className="output-copy">
        <div className="output-format">
          <Icon size={14} aria-hidden="true" />
          {name}
        </div>
        <h3 title={card.back.path}>{card.front.title}</h3>
        <p className="output-metadata">
          {[card.front.detail, fileSize(card.back.byteSize)].filter(Boolean).join(' · ')}
        </p>
        <div className="output-actions">
          <FileActions item={item} card={card} />
        </div>
      </div>
    </article>
  );
}

function OutputPreview({ item, projectId, onClose }: { item: Output; projectId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState(false);
  const pages = item.previewPages ?? [];
  const slide = item.slides?.[page];
  const pageCount = item.slides?.length || pages.length;
  const source = pages[page] ?? item.previewUrl;
  const type = pages.length ? 'image' : item.previewType;
  const pageLabel = item.format === 'pptx' || item.format === 'adaptiveDeck' ? 'Slide' : 'Page';
  const { name, Icon } = formatInfo(item.format);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  function turn(next: number) {
    setFailed(false);
    setPage(next);
  }
  return (
    <dialog ref={dialog} className="output-dialog" aria-labelledby="output-dialog-title" onCancel={onClose}>
      <header>
        <div>
          <span className="output-format">
            <Icon size={14} />
            {name}
          </span>
          <h2 id="output-dialog-title">{item.title}</h2>
        </div>
        <button className="icon-button" autoFocus onClick={onClose} aria-label="Close preview">
          <X size={18} />
        </button>
      </header>
      <div className="output-preview-stage">
        {failed ? (
          <p role="status">This preview could not be loaded. Open the full file to view it.</p>
        ) : slide ? (
          <article className="output-slide">
            <h3>{slide.title}</h3>
            {slide.text.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </article>
        ) : type === 'image' ? (
          <img
            src={source}
            alt={pages.length ? `${item.title}, ${pageLabel.toLowerCase()} ${page + 1}` : item.title}
            onError={() => setFailed(true)}
          />
        ) : type === 'audio' ? (
          <audio aria-label={item.title} src={source} controls preload="metadata" onError={() => setFailed(true)} />
        ) : type === 'video' ? (
          <video
            aria-label={item.title}
            src={source}
            controls
            playsInline
            preload="metadata"
            onError={() => setFailed(true)}
          />
        ) : (
          <iframe title={item.title} src={source} sandbox="" referrerPolicy="no-referrer" />
        )}
      </div>
      <footer>
        {pageCount > 1 && (
          <div className="output-page-nav">
            <button
              className="icon-button"
              aria-label={`Previous ${pageLabel.toLowerCase()}`}
              disabled={page === 0}
              onClick={() => turn(page - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <span aria-live="polite">
              {pageLabel} {page + 1} of {pageCount}
            </span>
            <button
              className="icon-button"
              aria-label={`Next ${pageLabel.toLowerCase()}`}
              disabled={page === pageCount - 1}
              onClick={() => turn(page + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        )}
        <div className="output-actions">
          <FileActions item={item} card={createProjectOutputCard({ ...item, projectId })} />
        </div>
      </footer>
    </dialog>
  );
}

function ProjectOutputs({ projectId }: { projectId: string }) {
  const [items, setItems] = useState<Output[]>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [format, setFormat] = useState('');
  const [selectedPath, setSelectedPath] = useState('');
  const requestRefresh = useRef<() => void>(() => {});
  const [producing,setProducing]=useState(false);
  const [productionResult,setProductionResult]=useState('');
  async function buildWindowsOutputs() {
    if (producing || !projectId) return;
    setProducing(true);setProductionResult('Building Windows outputs…');
    try {
      const result=await bridgeRequest<{projectId:string;primaryFormats:string[];cached:boolean}>('native.project.produce',{projectId});
      if (result.projectId !== projectId) throw new Error('Unexpected production project');
      setProductionResult(`${result.primaryFormats.length} Windows formats ${result.cached ? 'verified' : 'built'}.`);
      requestRefresh.current();
    } catch(reason){setProductionResult(reason instanceof Error ? reason.message : String(reason));}
    finally{setProducing(false);}
  }
  useEffect(() => {
    if (!projectId || !isNative) return;
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      setLoading(true);
      try {
        const inventory = await bridgeRequest<Inventory>('library.project', { projectId });
        if (active && inventory.projectId === projectId) {
          setItems(inventory.items);
          setError('');
        }
      } catch (reason) {
        if (active) setError(String(reason instanceof Error ? reason.message : reason));
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    }
    requestRefresh.current = () => void refresh();
    void refresh();
    const interval = window.setInterval(refresh, projectCardRefreshMs);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [projectId]);
  const availableFormats = Array.from(new Set(items?.map((item) => item.format)));
  const selectedFormat = availableFormats.includes(format) ? format : '';
  const visible = items?.filter((item) => !selectedFormat || item.format === selectedFormat);
  const selected = items?.find((item) => item.path === selectedPath);
  return (
    <section aria-label="Project outputs" className="project-outputs">
      <div className="output-toolbar">
        <button className="secondary-button" disabled={!isNative || !projectId || producing} onClick={() => void buildWindowsOutputs()}>
          {producing ? 'Building…' : 'Build Windows outputs'}
        </button>
        <p>
          {items &&
            `${visible?.length}${selectedFormat ? ` of ${items.length}` : ''} ${items.length === 1 ? 'file' : 'files'}`}
        </p>
        {(items?.length ?? 0) > 0 && (
          <select
            aria-label="Filter outputs by format"
            value={selectedFormat}
            onChange={(event) => setFormat(event.target.value)}
          >
            <option value="">All formats</option>
            {availableFormats.map((key) => (
              <option key={key} value={key}>
                {formatInfo(key).name}
              </option>
            ))}
          </select>
        )}
        <button
          className="secondary-button"
          aria-label="Refresh project outputs"
          title="Refresh project outputs"
          disabled={loading || !projectId || !isNative}
          onClick={() => requestRefresh.current()}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {error && (
        <p className="output-error" role="alert">
          {error}
        </p>
      )}
      {productionResult && <p role="status">{productionResult}</p>}
      {!projectId ? (
        <p className="output-empty" role="status">
          Select a project to view its outputs.
        </p>
      ) : !items && !error ? (
        <p className="output-empty" role="status">
          Loading project outputs…
        </p>
      ) : items?.length === 0 ? (
        <p className="output-empty" role="status">
          This project has no generated files yet.
        </p>
      ) : (
        <div className="output-grid">
          {visible?.map((item) => (
            <OutputTile
              key={`${item.path}-${item.modifiedAt}`}
              item={item}
              projectId={projectId}
              onPreview={() => setSelectedPath(item.path)}
            />
          ))}
        </div>
      )}
      {selected && (
        <OutputPreview
          key={`${selected.path}-${selected.modifiedAt}`}
          item={selected}
          projectId={projectId}
          onClose={() => setSelectedPath('')}
        />
      )}
    </section>
  );
}

export function ProjectLibrary({ projectId, children }: { projectId: string; children: ReactNode }) {
  const [scope, setScope] = useState<'outputs' | 'knowledge' | 'narrative'>('outputs');
  const [audienceVersion, setAudienceVersion] = useState(0);
  return (
    <div className="library-view tab-content">
      <ProjectAudience
        key={projectId}
        projectId={projectId}
        onUpdated={() => setAudienceVersion((value) => value + 1)}
      />
      <div className="library-scopes" role="group" aria-label="Library collection">
        <button aria-pressed={scope === 'outputs'} onClick={() => setScope('outputs')}>
          Project outputs
        </button>
        <button aria-pressed={scope === 'knowledge'} onClick={() => setScope('knowledge')}>
          Workspace knowledge
        </button>
        <button aria-pressed={scope === 'narrative'} onClick={() => setScope('narrative')}>
          Narrative review
        </button>
      </div>
      {scope === 'outputs' ? (
        <ProjectOutputs key={`${projectId}-${audienceVersion}`} projectId={projectId} />
      ) : scope === 'narrative' ? (
        <NarrativeReview key={projectId} projectId={projectId} />
      ) : (
        children
      )}
    </div>
  );
}
