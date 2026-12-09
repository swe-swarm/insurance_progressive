import {readFile, readdir, writeFile, realpath, mkdir, copyFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {createCaptureTools} from '../library/integrations/browser/capture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktopRequire = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const captureRenderer = await readFile(desktopRequire.resolve('html2canvas/dist/html2canvas.min.js'), 'utf8');
const captureLicense = await readFile(desktopRequire.resolve('html2canvas/LICENSE'), 'utf8');
const captureStyles = await readFile(path.join(root, 'library', 'integrations', 'browser', 'capture.css'), 'utf8');
const captureRuntime = `/* html2canvas 1.4.1 MIT license\n${captureLicense}*/\n${captureRenderer}\nwindow.ProgressiveCapture=(${createCaptureTools.toString()})(window.html2canvas);`;
const template = (await readFile(path.join(root, 'apps', 'canvas', 'workspace.html'), 'utf8'))
  .replace('/* CAPTURE_STYLES */', () => captureStyles)
  .replace('/* CAPTURE_RUNTIME */', () => captureRuntime.replaceAll('</script', '<\\/script'));
const claimsPack = JSON.parse(await readFile(path.join(root, 'library', 'assets', 'knowledge', 'progressive-claims-ignite.json'), 'utf8'));
async function claimsPlaybook(projectRoot) {
  const intake = path.join(projectRoot, 'intake', 'ignite-2026');
  const manifest = JSON.parse(await readFile(path.join(intake, 'manifest.json'), 'utf8'));
  if (manifest.packId !== claimsPack.id || manifest.projectId !== claimsPack.projectId) throw new Error('Claims playbook source scope mismatch.');
  const base = await realpath(projectRoot);
  let embeddedBytes = 0;
  async function embed(file) {
    if (!['image/jpeg', 'video/mp4'].includes(file.mediaType)) throw new Error('Unsupported portable playbook media.');
    const full = await realpath(path.resolve(base, file.path));
    const relative = path.relative(base, full);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Playbook asset outside its project.');
    const bytes = await readFile(full);
    embeddedBytes += bytes.length;
    if (embeddedBytes > 4 * 1024 * 1024 || bytes.length !== file.byteSize ||
      createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error('Playbook asset receipt or size mismatch.');
    return `data:${file.mediaType};base64,${bytes.toString('base64')}`;
  }
  const media = [];
  for (const video of manifest.videos) {
    media.push({...video, previewDataUrl: await embed(video.excerpt),
      posterDataUrl: await embed(video.excerpt.poster)});
  }
  const images = [];
  for (const file of manifest.portableImages) {
    images.push({...file, dataUrl: await embed(file), use: manifest.files.find(source => source.id === file.id).use});
  }
  return {...claimsPack, manifest, media, images,
    videoDraft: JSON.parse(await readFile(path.join(intake, 'video-draft.json'), 'utf8'))};
}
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
  const snapshot = {
    id: directory.name,
    name,
    content,
    sources: domain.sources ?? [],
    source: {path: `projects/${directory.name}/canonical/content-ir.json`, sha256: createHash('sha256').update(raw).digest('hex')},
  };
  if (directory.name === claimsPack.projectId) snapshot.playbook = await claimsPlaybook(path.dirname(canonical));
  projects.push(snapshot);
}
projects.sort((a, b) => a.name.localeCompare(b.name));
if (!projects.length) throw new Error('No canonical project snapshots found.');
for (const mode of ['offline', 'live']) {
  const data = {version: 1, mode, capturedAt: new Date().toISOString(), projects};
  const filename = mode === 'offline' ? 'Progressive_Insurance_canvas.html' : 'Progressive_Insurance_canvas_live.html';
  const html = template.replace('<!-- CANVAS_DATA -->', JSON.stringify(data).replaceAll('<', '\\u003c'));
  await writeFile(path.join(root, filename), html);
  console.log(`${filename}: ${projects.length} real canonical snapshots, ${Buffer.byteLength(html)} bytes`);
  if (mode === 'offline') {
    const site = path.join(root, 'docs', 'flobot', 'index.html');
    await mkdir(path.dirname(site), {recursive: true});
    const nav = `<style>.site-nav{position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:1500;display:flex;gap:6px;background:#0a3360e8;border:1px solid #8fd8f2;border-radius:24px;padding:4px;box-shadow:0 3px 14px #001a2f30}.site-nav a{color:#fff;text-decoration:none;font:600 11px/1.2 "Segoe UI",Arial,sans-serif;padding:7px 11px;border-radius:18px}.site-nav a[aria-current=page]{background:#8fd8f2;color:#0a3360}@media(max-width:700px){.site-nav{position:relative;top:auto;left:auto;transform:none;margin:10px auto;width:max-content}}</style><nav class="site-nav" aria-label="Progressive production workspace"><a href="../claims-futures/">Screening room</a><a href="../presentation/">Run of show</a><a href="../video-library/">Revision Library</a><a href="./" aria-current="page">Flobot workspace</a><a href="https://darbotlm.github.io/autobot_claims/">Autobot Claims</a></nav>`;
    await writeFile(site, html.replace('<!-- SITE_NAV -->', nav));
  }
}
