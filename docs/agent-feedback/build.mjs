import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const outdir = here('../video-library/');

await build({
  entryPoints: {'agent-feedback': here('src/agent-feedback.mjs'), 'auth-bridge': here('src/auth-bridge.mjs')},
  outdir,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
});
