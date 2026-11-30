import {readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = await readFile(path.join(root, 'apps', 'canvas', 'workspace.html'), 'utf8');
const projects = [];
for (const directory of await readdir(path.join(root, 'projects'), {withFileTypes: true})) {
  if (!directory.isDirectory() || directory.isSymbolicLink()) continue;
  const canonical = path.join(root, 'projects', directory.name, 'canonical');
  let raw;
  try { raw = await readFile(path.join(canonical, 'content-ir.json'), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  const content = JSON.parse(raw);
  const domain = JSON.parse(await readFile(path.join(canonical, 'domain-pack.json'), 'utf8'));
  let request = {};
  try { request = JSON.parse(await readFile(path.join(canonical, 'generation-request.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const name = [request.name, domain.canonicalName, content.title, directory.name]
    .find(value => typeof value === 'string' && value.trim()).trim();
  projects.push({
    id: directory.name,
    name,
    content,
    sources: domain.sources ?? [],
    source: {path: `projects/${directory.name}/canonical/content-ir.json`, sha256: createHash('sha256').update(raw).digest('hex')},
  });
}
projects.sort((a, b) => a.name.localeCompare(b.name));
if (!projects.length) throw new Error('No canonical project snapshots found.');
for (const mode of ['offline', 'live']) {
  const data = {version: 1, mode, capturedAt: new Date().toISOString(), projects};
  const filename = mode === 'offline' ? 'Progressive_Insurance_canvas.html' : 'Progressive_Insurance_canvas_live.html';
  const html = template.replace('<!-- CANVAS_DATA -->', JSON.stringify(data).replaceAll('<', '\\u003c'));
  await writeFile(path.join(root, filename), html);
  console.log(`${filename}: ${projects.length} real canonical snapshots, ${Buffer.byteLength(html)} bytes`);
}
