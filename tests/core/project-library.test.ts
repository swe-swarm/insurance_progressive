import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MediaReviewService } from '../../library/integrations/copilot/media-review.ts';
import { createProjectOutputCard } from '../../packages/core/src/project-output-card.ts';
import { Ajv2020 } from 'ajv/dist/2020.js';

test('project Library streams originals, binds live previews and isolates nested projects', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'a2swe-library-'));
  const workspace = path.join(root, 'workspace');
  const alias = path.join(root, 'alias');
  await mkdir(workspace);
  await symlink(workspace, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const service = new MediaReviewService(alias);
  const id = 'Customers/A';
  const folder = path.join(workspace, 'projects', id);
  const write = async (relative: string, text: string) => {
    const name = path.join(workspace, 'projects', relative);
    await mkdir(path.dirname(name), { recursive: true });
    await writeFile(name, text);
  };
  try {
    await write('Customers/A/canonical/domain-pack.json', '{}');
    await write('Customers/B/canonical/domain-pack.json', '{}');
    await write('Customers/C/canonical/domain-pack.json', '{}');
    await write('Customers/A/release/outputs/brief.html', '<link href="design/site.css" rel="stylesheet">');
    await write('Customers/A/release/outputs/design/site.css', 'body{color:navy}');
    await write('Customers/A/release/outputs/design/template.js', 'void 0');
    await write('Customers/A/release/outputs/deck.pptx', 'A office file');
    await write('Customers/B/release/outputs/deck.pptx', 'B office file');
    await write('Customers/A/qc/native-office/slides/Slide1.PNG', 'page 1');
    await write(
      'Customers/A/qc/native-office/native-render.json',
      JSON.stringify({
        pptx: { sha256: createHash('sha256').update('A office file').digest('hex'), slides: 1 }
      })
    );
    await write(
      'Customers/A/release/parity-manifest.json',
      JSON.stringify({
        outputs: [
          { path: 'outputs/deck.pptx' },
          { path: 'outputs/missing.pdf' },
          { path: 'outputs/../../B/release/outputs/deck.pptx' }
        ]
      })
    );
    await write('Customers/A/Board overview & rollout.html', '<html>Local deck</html>');
    await write(
      'Customers/A/release/outputs/brief.deck.json',
      JSON.stringify({
        slides: [
          {
            title: 'The decision',
            body: [{ type: 'Tile.Container', items: [{ type: 'Tile.Text', text: 'Approve the pilot' }] }]
          }
        ]
      })
    );
    const video = 'video fixture';
    await write('Customers/A/renders/edition/episode.mp4', video);
    await write('Customers/A/renders/edition/episode-archive.mp4', video);
    await write('Customers/A/renders/edition/episode-regen-1.mp4', 'new composition');
    await write('Customers/A/release/content-ir.json', JSON.stringify({ title: 'Handoff', audience: 'Tenant owners' }));
    await write(
      'Customers/A/renders/edition/revision.json',
      JSON.stringify({
        number: 1,
        status: 'current',
        outputs: [
          {
            path: 'episode.mp4',
            role: 'video',
            package: 'release',
            digest: createHash('sha256').update(video).digest('hex'),
            durationSeconds: 44
          },
          { path: 'episode-regen-1.mp4', role: 'video', visualRegeneration: { variant: 1 } }
        ]
      })
    );

    const first = await service.projectLibrary(id);
    assert.deepEqual(first.items.map((item) => item.format).sort(), [
      'adaptiveDeck',
      'html',
      'html',
      'pptx',
      'video',
      'video'
    ]);
    const editorial = first.items.find((item) => item.title === 'Handoff · Revision 01 · Editorial')!;
    assert.deepEqual(editorial.tags, ['Revision 01', 'Editorial', 'current', 'Tenant owners']);
    const card = createProjectOutputCard({ ...editorial, projectId: id });
    const schema = JSON.parse(
      await readFile(new URL('../../packages/core/schemas/project-output-card.schema.json', import.meta.url), 'utf8')
    );
    assert.equal(new Ajv2020().compile(schema)(card), true);
    assert.deepEqual(card.actions, ['preview', 'open', 'download']);
    assert.equal(card.back.path, editorial.path);
    assert.ok(!JSON.stringify(card).includes('127.0.0.1'));
    const media = await service.list(id);
    assert.equal(media.items.find((item) => item.path === editorial.path)?.title, editorial.title);
    assert.ok(first.items.every((item) => item.path.startsWith('projects/Customers/A/')));
    assert.deepEqual(first.items.find((item) => item.format === 'adaptiveDeck')?.slides, [
      { title: 'The decision', text: ['Approve the pilot'] }
    ]);
    const ppt = first.items.find((item) => item.format === 'pptx')!;
    assert.equal(ppt.detail, '1 slide');
    assert.equal(await (await fetch(ppt.previewPages![0])).text(), 'page 1');
    const download = await fetch(ppt.url);
    assert.match(download.headers.get('content-disposition')!, /^attachment;.*deck\.pptx/);
    assert.equal(await download.text(), 'A office file');
    const html = first.items.find((item) => item.title === 'brief.html')!;
    const document = await fetch(html.previewUrl!);
    assert.match(document.headers.get('content-security-policy')!, /sandbox/);
    assert.equal(await document.text(), '<link href="design/site.css" rel="stylesheet">');
    assert.equal(await (await fetch(new URL('design/site.css', html.previewUrl))).text(), 'body{color:navy}');
    assert.equal((await fetch(new URL('design/template.js', html.previewUrl))).status, 404);
    const videoPartial = await fetch(first.items.find((item) => item.format === 'video')!.url, {
      headers: { range: 'bytes=0-4' }
    });
    assert.equal(videoPartial.status, 206);
    assert.equal(await videoPartial.text(), 'video');

    const sibling = await service.projectLibrary('Customers/B');
    assert.equal(sibling.items.length, 1);
    assert.equal(await (await fetch(sibling.items[0].url)).text(), 'B office file');
    await assert.rejects(service.openLibraryFile(id, sibling.items[0].path), /file_not_in_project_library/);
    await assert.rejects(service.projectLibrary('Customers/A/release/outputs'), /library_project_not_found/);
    await assert.rejects(service.projectLibrary('../B'), /invalid_library_project/);
    assert.deepEqual((await service.projectLibrary('Customers/C')).items, []);
    assert.equal((await service.projectLibrary(id)).items.find((item) => item.title === ppt.title)?.url, ppt.url);
    await write('Customers/A/release/outputs/deck.pptx', 'revised office file');
    const changed = (await service.projectLibrary(id)).items.find((item) => item.title === ppt.title)!;
    assert.notEqual(changed.url, ppt.url);
    assert.equal(changed.previewPages, undefined);
    assert.equal((await fetch(ppt.previewPages![0])).status, 404);

    // Recheck physical containment on every read, also after the UI acquired the presentation grant.
    await rename(path.join(folder, 'release/outputs'), path.join(folder, 'release/old-outputs'));
    await symlink(
      path.join(workspace, 'projects/Customers/B/release/outputs'),
      path.join(folder, 'release/outputs'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    assert.equal((await fetch(changed.url)).status, 404);
    assert.equal(
      (await service.projectLibrary(id)).items.some((item) => item.title === 'deck.pptx'),
      false
    );
  } finally {
    await service.close();
    await rm(root, { recursive: true, force: true });
  }
});
