import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** One narrated wiki page: the source document, its spoken summary and, when rendered, the a2swe release video. */
export type WikiPage = {
  slug: string;
  page: string;
  title: string;
  url: string;
  summary: string[];
  /** Absolute path of the rendered 1080p MP4; absent until the page's release has been produced. */
  video?: string;
};

export type Wiki = { wikiId: string; title: string; repository: string; commit: string; mediaRoot: string; pages: WikiPage[]; missingVideos: number };

type WikiIndex = {
  schemaVersion: string;
  title?: string;
  repository: string;
  commit: string;
  pages: Array<{ slug: string; page: string; title: string; url: string; summary?: string[] }>;
};

const SLUG = /^[a-z0-9][a-z0-9-]{0,127}$/;

/**
 * Wiki indexes live in library/wiki/<wikiId>/wiki-index.json. Rendered media stays outside the checkout in
 * <mediaRoot>/<wikiId>-wiki/<slug>/release/, where mediaRoot is A2SWE_WIKI_MEDIA_ROOT or the checkout's sibling a2swe-deliverables.
 */
export function wikiMediaRoot(workspace: string, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.A2SWE_WIKI_MEDIA_ROOT?.trim();
  if (configured && !path.isAbsolute(configured)) throw new Error('A2SWE_WIKI_MEDIA_ROOT must be an absolute path');
  return path.resolve(configured || path.join(path.dirname(path.resolve(workspace)), 'a2swe-deliverables'));
}

export async function discoverWikis(workspace: string, env: NodeJS.ProcessEnv = process.env): Promise<Wiki[]> {
  const root = path.join(workspace, 'library', 'wiki');
  if (!existsSync(root)) return [];
  const mediaRoot = wikiMediaRoot(workspace, env);
  const wikis: Wiki[] = [];
  for (const entry of (await readdir(root, { withFileTypes: true })).filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!SLUG.test(entry.name)) continue;
    const indexFile = path.join(root, entry.name, 'wiki-index.json');
    if (!existsSync(indexFile)) continue;
    const index = JSON.parse(await readFile(indexFile, 'utf8')) as WikiIndex;
    if (index.schemaVersion !== '1.0.0' || !Array.isArray(index.pages)) throw new Error(`invalid_wiki_index: ${entry.name}`);
    const pages: WikiPage[] = [];
    for (const page of index.pages) {
      if (!SLUG.test(page.slug)) throw new Error(`invalid_wiki_slug: ${page.slug}`);
      const remotion = path.join(mediaRoot, `${entry.name}-wiki`, page.slug, 'release', 'outputs', 'remotion');
      const video = path.join(remotion, 'dist', 'render.mp4');
      pages.push({ slug: page.slug, page: page.page, title: page.title, url: page.url, summary: page.summary ?? [],
        ...(existsSync(video) ? { video } : {}) });
    }
    wikis.push({ wikiId: entry.name, title: index.title ?? `${index.repository} wiki`, repository: index.repository, commit: index.commit,
      mediaRoot, pages, missingVideos: pages.filter((page) => !page.video).length });
  }
  return wikis;
}
