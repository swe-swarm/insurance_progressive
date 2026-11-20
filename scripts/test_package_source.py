"""Portable source-distribution policy and archive regressions (standard library)."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location('package_source', Path(__file__).with_name('package-source.py'))
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class SourceDistributionTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='a2swe-source-policy-')
        self.root = Path(self.temporary.name)
        for marker in MODULE.WORKSPACE_MARKERS:
            self.write(marker, '{}\n')
        self.write('package.json', json.dumps({'name': 'a2swe', 'version': '1.2.3'}))
        self.write(MODULE.SAFE_NPMRC, '@microsoft:registry=https://registry.npmjs.org/\nreplace-registry-host=never\n')
        self.write('apps/desktop/.npmrc', 'replace-registry-host=never\n')
        self.write('docs/source-distribution.md', '# Source installation\nProvision dependencies separately.\n')

    def tearDown(self):
        self.temporary.cleanup()

    def write(self, relative, data):
        destination = self.root / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data if isinstance(data, bytes) else data.encode('utf-8'))

    def test_curated_source_retains_locks_controls_runtime_assets_and_public_registry(self):
        included = ['apps/desktop/package-lock.json', 'apps/desktop/src/NarrativeReview.tsx',
                    'library/integrations/copilot/media-review.ts', 'docs/sidebars.ts',
                    'docs/scripts/build-library.mjs', 'template/public/fonts/Inter.woff2',
                    'apps/native/A2swe.Agent.Client/AgentClient.cs',
                    'apps/native/A2swe.Agent.Client/A2swe.Agent.Client.csproj',
                    'apps/native/A2swe.Production/Program.cs', 'apps/native/A2swe.Production/A2swe.Production.csproj',
                    'scripts/prepare-native-payload.ps1', 'scripts/package-native-nuget.ps1',
                    'scripts/test-native-nuget.ps1',
                    'scripts/packaging/A2swe.Agent.Client.props', 'scripts/packaging/A2swe.Agent.Client.nuspec']
        excluded = ['projects/private/canonical/content.json', 'projects/private/intake/raw.pdf',
                    'docs/audit/research.json', 'docs/static/library/captions/private.vtt',
                    'library/assets/knowledge/capture.json', 'library/assets/product_knowledgebase/raw.txt',
                    'node_modules/dependency/index.js', '.a2swe/run.log',
                    'apps/desktop/src-tauri/target/release/application.exe',
                    'apps/native/A2swe.Agent.Client/bin/Release/net10.0/A2swe.Agent.Client.deps.json',
                    'apps/native/A2swe.Agent.Client/obj/project.assets.json',
                    'apps/native/A2swe.Production/bin/Release/net10.0-windows/win-x64/publish/A2swe.Production.runtimeconfig.json',
                    'apps/native/PortableConsumer/bin/Release/net10.0/Consumer.deps.json',
                    'template/build_production/frames/image.png', 'library/integrations/copilot/.env',
                    'library/integrations/copilot/credentials.json', 'library/skills/optional/source.docx']
        for name in included + excluded:
            self.write(name, 'Synthetic fixture only')
        for name in MODULE.REPLACEMENTS:
            self.write(name, '{"private-project":"Must be removed"}')
        files, _, _ = MODULE.select_source(self.root)
        for name in included:
            self.assertIn(name, files)
        for name in excluded:
            self.assertNotIn(name, files)
        for name, data in MODULE.REPLACEMENTS.items():
            self.assertEqual(files[name], data)
        self.assertEqual(files['DISTRIBUTION_README.md'], files['docs/source-distribution.md'])
        self.assertIn('apps/desktop/.npmrc', files)

    def test_real_zip_contains_empty_projects_and_a_verified_inventory(self):
        output = self.root / 'outputs' / 'framework.zip'
        command = [sys.executable, str(Path(MODULE.__file__)), '--root', str(self.root)]
        preview = subprocess.run(command + ['--dry-run'], capture_output=True, text=True, check=True)
        self.assertTrue(json.loads(preview.stdout)['dryRun'])
        self.assertFalse(output.parent.exists())
        result = subprocess.run(command + ['--out', str(output), '--revision', 'fixture-commit'],
                                capture_output=True, text=True, check=True)
        self.assertFalse(json.loads(result.stdout)['dryRun'])
        with zipfile.ZipFile(output) as package:
            self.assertEqual(package.read('a2swe/projects/'), b'')
            manifest = json.loads(package.read('a2swe/SOURCE_MANIFEST.json'))
            self.assertEqual(manifest['revision'], 'fixture-commit')
            self.assertFalse(manifest['dependenciesBundled'])
            self.assertFalse(manifest['modelsBundled'])
            for entry in manifest['files']:
                data = package.read('a2swe/' + entry['path'])
                self.assertEqual(len(data), entry['bytes'])
                self.assertEqual(MODULE.sha256(data), entry['sha256'])
        self.assertTrue(output.with_suffix('.README.md').is_file())
        self.assertTrue(output.with_suffix('.sha256').is_file())

    def test_possible_secret_in_source_fails_without_echoing_value(self):
        token = 'ghp_' + 'A' * 40
        self.write('packages/core/src/accident.ts', token)
        with self.assertRaisesRegex(ValueError, 'Possible credential material.*accident.ts') as caught:
            MODULE.select_source(self.root)
        self.assertNotIn(token, str(caught.exception))

    def test_non_public_or_authenticated_npm_policy_is_rejected(self):
        self.write(MODULE.SAFE_NPMRC, '@microsoft:registry=https://private.example/\n')
        with self.assertRaisesRegex(ValueError, 'only the public registry policy'):
            MODULE.select_source(self.root)


if __name__ == '__main__':
    unittest.main()
