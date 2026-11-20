import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The provider's metadata endpoint describes the linked video without treating the watch page as a transcript. */
export function videoMetadataUrl(url: URL): URL | undefined {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
  const host = url.hostname.toLowerCase();
  if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) return;
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1)
      : url.pathname === '/watch'
        ? url.searchParams.get('v')
        : /^\/(?:live|shorts|embed)\/([^/]+)$/.exec(url.pathname)?.[1];
  if (!id || !/^[\w-]{11}$/.test(id)) return;
  const endpoint = new URL('https://www.youtube.com/oembed');
  endpoint.searchParams.set('url', `https://www.youtube.com/watch?v=${id}`);
  endpoint.searchParams.set('format', 'json');
  return endpoint;
}

export function videoMetadataDocument(rawUrl: string, metadataUrl: URL, value: unknown) {
  const metadata = value as { title?: unknown; author_name?: unknown;thumbnail_url?:unknown } | null;
  if (
    !metadata ||
    typeof metadata.title !== 'string' ||
    !metadata.title.trim() ||
    typeof metadata.author_name !== 'string' ||
    !metadata.author_name.trim()
  )
    throw new Error('invalid_video_metadata');
  return {
    type: 'video-metadata',
    title: metadata.title,
    publisher: metadata.author_name,
    url: rawUrl,
    metadataUrl: metadataUrl.href,
    embedUrl: `https://www.youtube.com/embed/${new URL(metadataUrl.searchParams.get('url')!).searchParams.get('v')}`,
    ...(typeof metadata.thumbnail_url==='string'&&/^https:\/\/(?:i\.ytimg\.com|img\.youtube\.com)\//.test(metadata.thumbnail_url)?{thumbnailUrl:metadata.thumbnail_url}:{}),
    coverage: 'Publisher metadata only. Cite a transcript for spoken claims.'
  };
}

export interface PdfExtractionCommand {
  python: string;
  args: string[];
  input: Buffer;
  maxBuffer: number;
  timeoutMs: number;
}
export type PdfExtractionExecutor = (command: PdfExtractionCommand) => Promise<string>;

const runExtraction: PdfExtractionExecutor = (command) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      command.python,
      command.args,
      { windowsHide: true, timeout: command.timeoutMs, maxBuffer: command.maxBuffer },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(stdout);
          return;
        }
        const detail = error.killed
          ? `parser exceeded ${command.timeoutMs}ms`
          : error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
            ? 'parser output exceeded its byte limit'
            : stderr.trim().slice(-1200) || error.message.split('\n')[0];
        reject(new Error(`pdf_text_extraction_failed: ${detail}`));
      }
    );
    child.stdin?.on('error', (error) => {
      if ((error as NodeJS.ErrnoException).code !== 'EPIPE') reject(error);
    });
    child.stdin?.end(command.input);
  });

export async function extractPdfText(
  bytes: Buffer,
  maxCharacters: number,
  execute: PdfExtractionExecutor = runExtraction
): Promise<string> {
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1 || maxCharacters > 1024 * 1024)
    throw new Error('invalid_pdf_text_limit');
  if (bytes.length > 8 * 1024 * 1024) throw new Error('pdf_content_too_large');
  const python =
    process.env.A2SWE_PYTHON || fileURLToPath(new URL('../../../.a2swe/speech315/python.exe', import.meta.url));
  const code = [
    'import sys,pymupdf',
    'doc = pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf")',
    'remaining = int(sys.argv[1])',
    'for n, page in enumerate(doc):',
    ' text = ("\\n[Page %d]\\n" % (n+1) + page.get_text())[:remaining]',
    ' sys.stdout.buffer.write(text.encode("utf-8"))',
    ' remaining -= len(text)',
    ' if remaining <= 0: break'
  ].join('\n');
  const text = await execute({
    python,
    args: ['-I', '-c', code, String(maxCharacters)],
    input: bytes,
    timeoutMs: 30000,
    maxBuffer: 4 * maxCharacters + 1024
  });
  return [...text].slice(0, maxCharacters).join('').trim();
}
