import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { discoverWikis, wikiMediaRoot } from '../../library/integrations/copilot/wiki.ts';

const workspace = path.resolve(import.meta.dirname, '..', '..');

test('the committed gen-audio wiki index covers README and every docs page at a pinned commit', async () => {
  const index = JSON.parse(await readFile(path.join(workspace, 'library', 'wiki', 'gen-audio', 'wiki-index.json'), 'utf8'));
  assert.equal(index.schemaVersion, '1.0.0');
  assert.equal(index.repository, 'darbotlabs/gen-audio');
  assert.match(index.commit, /^[0-9a-f]{40}$/);
  const pages = index.pages.map((page: { page: string }) => page.page);
  assert.ok(pages.includes('README.md'));
  assert.ok(pages.filter((page: string) => page.startsWith('docs/')).length >= 8);
  assert.equal(new Set(index.pages.map((page: { slug: string }) => page.slug)).size, index.pages.length);
  for (const page of index.pages) {
    assert.ok(page.url.startsWith(`https://github.com/darbotlabs/gen-audio/blob/${index.commit}/`));
    assert.ok(page.summary.length > 0, page.slug);
  }
});

test('wiki discovery resolves rendered videos under the media root and reports the missing ones', async () => {
  const media = await mkdtemp(path.join(os.tmpdir(), 'a2swe-wiki-'));
  try {
    const dist = path.join(media, 'gen-audio-wiki', 'gen-audio-readme', 'release', 'outputs', 'remotion', 'dist');
    await mkdir(dist, { recursive: true });
    await writeFile(path.join(dist, 'render.mp4'), 'not-a-real-video');
    const [wiki] = await discoverWikis(workspace, { A2SWE_WIKI_MEDIA_ROOT: media });
    assert.equal(wiki.wikiId, 'gen-audio');
    assert.equal(wiki.pages.find((page) => page.slug === 'gen-audio-readme')?.video, path.join(dist, 'render.mp4'));
    assert.equal(wiki.missingVideos, wiki.pages.length - 1);
  } finally {
    await rm(media, { recursive: true, force: true });
  }
});

test('the wiki media root defaults beside the checkout and rejects relative overrides', () => {
  assert.equal(wikiMediaRoot(path.join(path.sep, 'src', 'a2swe'), {}), path.resolve(path.sep, 'src', 'a2swe-deliverables'));
  assert.throws(() => wikiMediaRoot(workspace, { A2SWE_WIKI_MEDIA_ROOT: 'relative' }), /absolute/);
});
