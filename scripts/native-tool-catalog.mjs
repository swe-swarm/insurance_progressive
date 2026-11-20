import {readFile, writeFile} from 'node:fs/promises';
import {toolsCatalog} from '../library/integrations/copilot/helpers.ts';

const {tools, bridgeMethods, coreCommands} = toolsCatalog();
const output = new URL('../apps/desktop/src-tauri/src/tool-catalog.json', import.meta.url);
const bytes = JSON.stringify({tools, bridgeMethods, coreCommands}, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (bytes !== await readFile(output, 'utf8')) throw new Error('Refresh the embedded tool schemas with node scripts/native-tool-catalog.mjs');
} else {
  await writeFile(output, bytes);
}
