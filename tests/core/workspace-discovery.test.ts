import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const registration = fileURLToPath(new URL('../../scripts/workspace-registration.ps1', import.meta.url));
const toolbox = fileURLToPath(new URL('../../scripts/toolbox.ps1', import.meta.url));
const available =
  spawnSync('pwsh', ['-NoLogo', '-NoProfile', '-Command', 'exit 0'], { windowsHide: true, timeout: 15000 }).status ===
  0;
const required = [
  'packages/core/bin/a2swe.mjs',
  'packages/core/schemas/contracts.schema.json',
  'library/integrations/copilot/desktop.ts',
  'library/integrations/copilot/package.json',
  'apps/desktop/src-tauri/tauri.conf.json',
  'scripts/toolbox.ps1'
];
async function fixture(root: string) {
  for (const file of required) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, '{}');
  }
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'a2swe', version: '0.6.0' }));
}
function runRegistration(root: string, target: string) {
  return spawnSync(
    'pwsh',
    [
      '-NoLogo',
      '-NoProfile',
      '-Command',
      '. $env:A2SWE_TEST_REGISTRATION; Register-A2sweWorkspace -RepoRoot $env:A2SWE_TEST_WORKSPACE -RegistrationPath $env:A2SWE_TEST_DESTINATION | ConvertTo-Json -Compress'
    ],
    {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 20000,
      env: {
        ...process.env,
        A2SWE_TEST_REGISTRATION: registration,
        A2SWE_TEST_WORKSPACE: root,
        A2SWE_TEST_DESTINATION: target
      }
    }
  );
}

test(
  'source-only workspace registration supports spaces and relocation without Git, dependencies or a build-machine path',
  { skip: !available },
  async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'a2swe-workspace-registration-'));
    try {
      const source = path.join(temporary, 'Source With Spaces');
      await fixture(source);
      const target = path.join(temporary, 'local-app-data', 'a2swe', 'workspace.json');
      const first = runRegistration(source, target);
      assert.equal(first.status, 0, first.stderr);
      const record = JSON.parse(await readFile(target, 'utf8'));
      assert.equal(record.schemaVersion, '1.0.0');
      assert.equal(record.workspace, source);
      assert.equal('nodePath' in record, false);
      const relocated = path.join(temporary, 'Relocated Source');
      await rename(source, relocated);
      const second = runRegistration(relocated, target);
      assert.equal(second.status, 0, second.stderr);
      assert.equal(JSON.parse(await readFile(target, 'utf8')).workspace, relocated);
      const bad = runRegistration(path.join(temporary, 'local-app-data'), target);
      assert.notEqual(bad.status, 0);
      assert.equal(
        JSON.parse(await readFile(target, 'utf8')).workspace,
        relocated,
        'an invalid location must not replace the last verified workspace'
      );
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
);

test(
  'toolbox Workspace step only registers the chosen extracted checkout and has no installation or launch side effects',
  { skip: !available },
  async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'a2swe-toolbox-workspace-'));
    try {
      const source = path.join(temporary, 'extracted');
      await fixture(source);
      const local = path.join(temporary, 'user-local');
      const result = spawnSync(
        'pwsh',
        [
          '-NoLogo',
          '-NoProfile',
          '-File',
          toolbox,
          '-Step',
          'Workspace',
          '-RepoRoot',
          source,
          '-LogRoot',
          path.join(temporary, 'logs')
        ],
        { windowsHide: true, encoding: 'utf8', timeout: 30000, env: { ...process.env, LOCALAPPDATA: local } }
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.equal(JSON.parse(await readFile(path.join(local, 'a2swe', 'workspace.json'), 'utf8')).workspace, source);
      assert.doesNotMatch(result.stdout, /Stopping PID|Installing|== Launch ==|Temporary npm and Cargo downloads/);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
);
