import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { sha256 } from '../../packages/core/src/canonical.ts';
import { intake } from '../../library/integrations/copilot/helpers.ts';
import {
  extractPdfText,
  videoMetadataDocument,
  videoMetadataUrl
} from '../../library/integrations/copilot/intake-documents.ts';

test('YouTube link variants resolve publisher metadata while preserving the video identity', () => {
  const id = 'hWUrUdyBqU4';
  for (const link of [
    `https://www.youtube.com/watch?v=${id}&t=40`,
    `https://youtu.be/${id}?si=share`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtube.com/shorts/${id}`,
    `https://youtube.com/live/${id}`,
    `https://youtube.com/embed/${id}`
  ]) {
    const result = videoMetadataUrl(new URL(link))!;
    assert.equal(result.origin, 'https://www.youtube.com');
    assert.equal(result.pathname, '/oembed');
    assert.equal(result.searchParams.get('url'), `https://www.youtube.com/watch?v=${id}`);
    assert.equal(result.searchParams.get('format'), 'json');
  }
  for (const link of [
    `https://youtube.com.evil.example/watch?v=${id}`,
    `https://youtube.com/watch?v=invalid`,
    `https://user:password@youtube.com/watch?v=${id}`,
    `ftp://youtube.com/watch?v=${id}`,
    'https://youtube.com/playlist?list=example'
  ]) {
    assert.equal(videoMetadataUrl(new URL(link)), undefined);
  }
  const link = `https://youtu.be/${id}?t=40`;
  const metadata = videoMetadataDocument(link, videoMetadataUrl(new URL(link))!, {
    title: 'Product workshop',
    author_name: 'Publisher',
    html: 'untrusted embed'
  });
  assert.equal(metadata.url, link);
  assert.match(metadata.coverage, /metadata only.*transcript/i);
  assert.equal('html' in metadata, false);
  for (const bad of [null, {}, { title: '', author_name: 'Publisher' }, { title: 'Title', author_name: 1 }])
    assert.throws(() => videoMetadataDocument(link, videoMetadataUrl(new URL(link))!, bad), /invalid_video_metadata/);
});

test('URL intake fetches YouTube metadata once and stores a linked draft without invented spoken claims', async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'a2swe-video-intake-'));
  const requested: string[] = [];
  const rawMetadata = JSON.stringify({
    title: 'Documented product workshop',
    author_name: 'Official publisher',
    html: '<iframe>not evidence</iframe>'
  });
  const request = ((url: URL, _options: unknown, callback: (response: unknown) => void) => {
    requested.push(url.href);
    const req = new EventEmitter() as EventEmitter & { end: () => void };
    req.end = () =>
      queueMicrotask(() => {
        const response = Object.assign(new PassThrough(), {
          statusCode: 200,
          headers: { 'content-type': 'application/json' }
        });
        callback(response);
        response.end(rawMetadata);
      });
    return req;
  }) as typeof https.request;
  t.mock.method(https, 'request', request);
  try {
    const link = 'https://youtu.be/hWUrUdyBqU4?t=40';
    const result = await intake(workspace, { input: link, name: 'Workshop' });
    const record = JSON.parse(await readFile(path.join(workspace, result.receipt.path), 'utf8'));
    assert.equal(requested.length, 1);
    assert.match(requested[0], /^https:\/\/www\.youtube\.com\/oembed\?/);
    assert.equal(record.source.url, link);
    assert.equal(record.source.digest, `sha256:${sha256(rawMetadata)}`);
    assert.equal(record.title, 'Workshop');
    assert.deepEqual(record.claims, []);
    const document = JSON.parse(record.text);
    assert.equal(document.type, 'video-metadata');
    assert.equal(document.title, 'Documented product workshop');
    assert.match(document.coverage, /transcript/);
    assert.doesNotMatch(record.text, /iframe/);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('PDF extraction bounds input, Unicode text, subprocess duration and output without writing source bytes to disk', async () => {
  const pdf = Buffer.from('%PDF-1.7 fixture');
  let calls = 0;
  const result = await extractPdfText(pdf, 8, async (command) => {
    ++calls;
    assert.equal(command.input, pdf);
    assert.deepEqual(command.args.slice(0, 2), ['-I', '-c']);
    assert.equal(command.args.at(-1), '8');
    assert.equal(command.timeoutMs, 30000);
    assert.equal(command.maxBuffer, 4 * 8 + 1024);
    assert.match(command.args[2], /sys\.stdin\.buffer\.read\(\)/);
    assert.match(command.args[2], /if remaining <= 0: break/);
    return '😀'.repeat(20);
  });
  assert.equal([...result].length, 8);
  assert.equal(calls, 1);
  for (const limit of [0, -1, 1.5, NaN, Infinity, 1024 * 1024 + 1])
    await assert.rejects(
      extractPdfText(pdf, limit, async () => {
        throw new Error('must not execute');
      }),
      /invalid_pdf_text_limit/
    );
  await assert.rejects(extractPdfText(Buffer.alloc(8 * 1024 * 1024 + 1), 8), /pdf_content_too_large/);
  const failure = new Error('pdf_text_extraction_failed: malformed PDF');
  await assert.rejects(
    extractPdfText(pdf, 8, async () => {
      throw failure;
    }),
    (error) => error === failure
  );
});

const python = process.env.A2SWE_PYTHON || fileURLToPath(new URL('../../.a2swe/speech315/python.exe', import.meta.url));
test(
  'local PyMuPDF extracts real page text, stops at the bound and fails clearly on malformed bytes',
  { skip: process.env.A2SWE_TEST_LOCAL_PDF !== '1' || !existsSync(python) },
  async (t) => {
    const fixture = spawnSync(
      python,
      [
        '-I',
        '-c',
        'import sys,pymupdf\nd=pymupdf.open()\np=d.new_page(); p.insert_text((72,72),"First page company facts. "*10)\np=d.new_page(); p.insert_text((72,72),"Second page source details.")\nsys.stdout.buffer.write(d.tobytes())'
      ],
      { timeout: 20000, windowsHide: true }
    );
    if (fixture.error && (fixture.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
      t.skip('Optional local Python fixture exceeded its 20-second budget on this host');
      return;
    }
    if (fixture.status !== 0 && /ModuleNotFoundError.*pymupdf/.test(fixture.stderr?.toString() ?? '')) {
      t.skip('Local Python does not provide PyMuPDF');
      return;
    }
    assert.equal(fixture.status, 0, fixture.error?.message ?? fixture.stderr?.toString());
    const complete = await extractPdfText(fixture.stdout, 1000);
    assert.match(complete, /\[Page 1\]/);
    assert.match(complete, /\[Page 2\]/);
    assert.match(complete, /First page company facts/);
    assert.match(complete, /Second page source details/);
    const bounded = await extractPdfText(fixture.stdout, 32);
    assert.ok([...bounded].length <= 32);
    assert.doesNotMatch(bounded, /Second page/);
    await assert.rejects(extractPdfText(Buffer.from('not a PDF'), 100), /pdf_text_extraction_failed/);
  }
);
