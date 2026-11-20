import { useEffect, useState } from "react";
import { BookOpen, ExternalLink, Film } from "lucide-react";
import { bridgeRequest, isNative } from "./bridge";
import "./wiki.css";

export type WikiPage = { slug: string; page: string; title: string; url: string; summary: string[]; videoUrl?: string; video?: string };
export type WikiData = { wikiId: string; title: string; repository: string; commit: string; mediaRoot: string; missingVideos: number; pages: WikiPage[] };

/** Narrated documentation wikis (library/wiki). Each page pairs the source summary with its a2swe-rendered video. */
export function Wiki() {
  const [wikis, setWikis] = useState<WikiData[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(isNative);

  useEffect(() => {
    if (!isNative) return;
    let live = true;
    bridgeRequest<{ wikis: WikiData[] }>("wiki.list")
      .then((result) => {
        if (!live) return;
        setWikis(result.wikis);
        const first = result.wikis[0]?.pages[0];
        if (first) setSelected(`${result.wikis[0].wikiId}/${first.slug}`);
      })
      .catch((reason: unknown) => live && setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, []);

  if (!isNative) return <section className="wiki-panel"><p className="wiki-empty">Open the desktop app to browse narrated wikis.</p></section>;
  if (loading) return <section className="wiki-panel"><p className="wiki-empty">Loading wikis...</p></section>;
  if (error) return <section className="wiki-panel"><p className="wiki-error" role="alert">{error}</p></section>;
  if (!wikis.length) return <section className="wiki-panel"><p className="wiki-empty">No wikis in library/wiki.</p></section>;

  const [wikiId, slug] = selected.split("/");
  const wiki = wikis.find((item) => item.wikiId === wikiId) ?? wikis[0];
  const page = wiki.pages.find((item) => item.slug === slug) ?? wiki.pages[0];
  return (
    <section className="wiki-panel">
      <nav className="wiki-nav" aria-label="Wiki pages">
        {wikis.map((item) => (
          <div key={item.wikiId}>
            <h3><BookOpen size={14} /> {item.title}</h3>
            <p className="wiki-meta">{item.repository}@{item.commit.slice(0, 8)} · {item.pages.length - item.missingVideos}/{item.pages.length} videos</p>
            <ul>{item.pages.map((entry) => {
              const key = `${item.wikiId}/${entry.slug}`;
              return <li key={key}><button className={key === `${wiki.wikiId}/${page?.slug}` ? "active" : ""} onClick={() => setSelected(key)}>
                {entry.videoUrl ? <Film size={13} aria-label="video" /> : <span className="wiki-pending" title="Video not rendered">○</span>} {entry.title}
              </button></li>;
            })}</ul>
          </div>
        ))}
      </nav>
      {page && <article className="wiki-page">
        <header>
          <h2>{page.title}</h2>
          <a href={page.url} target="_blank" rel="noreferrer">{page.page} <ExternalLink size={12} /></a>
        </header>
        {page.videoUrl
          ? <video key={page.videoUrl} className="wiki-video" src={page.videoUrl} controls preload="metadata" />
          : <p className="wiki-empty">Video not rendered yet. Render it under {wiki.mediaRoot}\{wiki.wikiId}-wiki\{page.slug}\release.</p>}
        <ul className="wiki-summary">{page.summary.map((line) => <li key={line}>{line}</li>)}</ul>
      </article>}
    </section>
  );
}
