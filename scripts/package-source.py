#!/usr/bin/env python3
"""Create a curated, auditable framework source archive without local project data.

Standard library only. --dry-run performs the same selection and token checks but
writes nothing. Dependencies, native builds, models and customer projects are
intentionally provisioned separately.
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile

ROOT_FILES = {
    '.gitattributes', '.gitignore', '.python-version', 'BRAND_CONTENT_SPEC.md',
    'CITATION.cff', 'README.md', 'SKILL.md', 'THIRD_PARTY_NOTICES.md',
    'package.json', 'package-lock.json', 'tsconfig.json',
}
SOURCE_ROOTS = {'.github', 'apps', 'docs', 'library', 'packages', 'reference', 'scripts', 'template', 'tests'}
EXCLUDED_PARTS = {
    '.git', '.a2swe', '.venv', '.cache', '.docusaurus', '.remotion', '.playwright-mcp',
    'node_modules', '__pycache__', 'target', 'dist', 'build', 'build_production', 'obj',
    'renders', 'frames', 'fin_frames', 'stills', 'audio', 'logs', 'outputs', 'work',
}
EXCLUDED_PREFIXES = (
    'docs/audit/', 'docs/static/library/', 'apps/desktop/src-tauri/gen/',
    'library/assets/knowledge/', 'library/assets/product_knowledgebase/',
    'apps/native/A2swe.Agent.Client/bin/',
    'apps/native/A2swe.Production/bin/',
)
TEXT_EXTENSIONS = {
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.yaml', '.yml', '.md',
    '.mdx', '.txt', '.toml', '.lock', '.rs', '.py', '.ps1', '.sh', '.css', '.html',
    '.svg', '.xml', '.cff', '.csv', '.ini', '.cfg', '.example', '.template', '.sql',
    '.cs', '.csproj', '.props', '.targets', '.nuspec', '.sln', '.slnx', '.resx',
}
ASSET_EXTENSIONS = {'.woff', '.woff2', '.ttf', '.otf', '.ico', '.png', '.jpg', '.jpeg', '.webp'}
SPECIAL_NAMES = {'.gitignore', '.gitattributes', '.python-version', '.npmrc', 'LICENSE', 'NOTICE', 'COPYING'}
SAFE_NPMRC = 'library/integrations/copilot/.npmrc'
NPMRC_POLICIES = {
    SAFE_NPMRC: {'@microsoft:registry=https://registry.npmjs.org/', 'replace-registry-host=never'},
    'apps/desktop/.npmrc': {'replace-registry-host=never'},
}
REPLACEMENTS = {
    'docs/catalog/projects.json': b'{}\n',
    'docs/catalog/media.json': b'{}\n',
    'docs/src/data/library.json': b'{"schemaVersion":1,"projects":[],"templates":[]}\n',
}
WORKSPACE_MARKERS = (
    'package.json', 'packages/core/bin/a2swe.mjs', 'packages/core/schemas/contracts.schema.json',
    'library/integrations/copilot/desktop.ts', 'library/integrations/copilot/package.json',
    'apps/desktop/src-tauri/tauri.conf.json', 'scripts/toolbox.ps1',
)
TOKEN_PATTERNS = (
    re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'),
    re.compile(rb'\bgithub_pat_[A-Za-z0-9_]{50,}\b'),
    re.compile(rb'\bgh[pousr]_[A-Za-z0-9]{36,}\b'),
    re.compile(rb'\bsk-proj-[A-Za-z0-9_-]{40,}\b'),
    re.compile(rb'\bAKIA[A-Z0-9]{16}\b'),
)


def permitted(relative: str) -> bool:
    parts = Path(relative).parts
    if not parts or parts[0] not in SOURCE_ROOTS and relative not in ROOT_FILES:
        return False
    if any(part in EXCLUDED_PARTS or part.startswith(('build_', 'fin_frames_')) for part in parts):
        return False
    if parts[:2] == ('apps', 'native') and 'bin' in parts[2:]:
        return False
    if relative.startswith(EXCLUDED_PREFIXES):
        return False
    name = parts[-1]
    if name.startswith('.env') or name.lower() in {'credentials.json', 'secrets.json', 'id_rsa', 'id_ed25519'}:
        return False
    if name == '.npmrc':
        return relative in NPMRC_POLICIES
    if name.endswith(('.log', '.tsbuildinfo', '.pyc', '.map')):
        return False
    # Bundled starter text is framework-authored; arbitrary attachments and model
    # payloads are never selected, even inside a library skill directory.
    return name in SPECIAL_NAMES or Path(name).suffix.lower() in TEXT_EXTENSIONS | ASSET_EXTENSIONS


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def select_source(root: Path) -> tuple[dict[str, bytes], dict[str, str], Counter]:
    files: dict[str, bytes] = {}
    original_hashes: dict[str, str] = {}
    excluded: Counter = Counter()
    for directory, dirs, names in os.walk(root, followlinks=False):
        base = Path(directory)
        relative_base = base.relative_to(root).as_posix()
        dirs[:] = sorted(d for d in dirs if not (base / d).is_symlink()
                         and d not in EXCLUDED_PARTS and not d.startswith(('build_', 'fin_frames_'))
                         and (relative_base != '.' or d in SOURCE_ROOTS)
                         and not ((base / d).relative_to(root).as_posix() + '/').startswith(EXCLUDED_PREFIXES))
        if base.relative_to(root).parts[:2] == ('apps', 'native'):
            dirs[:] = [directory for directory in dirs if directory != 'bin']
        for name in sorted(names):
            source = base / name
            relative = source.relative_to(root).as_posix()
            if source.is_symlink() or not permitted(relative):
                excluded['policy'] += 1
                continue
            if relative in REPLACEMENTS:
                continue
            data = source.read_bytes()
            asset_limit = 64 * 1024 * 1024 if source.suffix.lower() in {'.ttf', '.otf'} else 16 * 1024 * 1024
            if len(data) > asset_limit:
                raise ValueError(f'Unexpected large source asset: {relative}')
            if relative in NPMRC_POLICIES:
                settings = [line.strip() for line in data.decode('utf-8-sig').splitlines() if line.strip() and not line.lstrip().startswith('#')]
                if set(settings) != NPMRC_POLICIES[relative]:
                    raise ValueError(f'{relative} must contain only the public registry policy')
            if any(pattern.search(data) for pattern in TOKEN_PATTERNS):
                raise ValueError(f'Possible credential material in selected file: {relative}')
            files[relative] = data
            original_hashes[relative] = sha256(data)
    for marker in WORKSPACE_MARKERS:
        if marker not in files:
            raise ValueError(f'Incomplete canonical framework source: {marker}')
    for policy in NPMRC_POLICIES:
        if policy not in files:
            raise ValueError(f'Required public dependency registry policy missing: {policy}')
    files.update(REPLACEMENTS)
    guide = files.get('docs/source-distribution.md')
    if not guide:
        raise ValueError('Source distribution guide missing')
    files['DISTRIBUTION_README.md'] = guide
    return dict(sorted(files.items())), original_hashes, excluded


def verify_zip(archive: Path, expected: dict[str, bytes], manifest: dict) -> None:
    with zipfile.ZipFile(archive) as package:
        names = package.namelist()
        expected_names = {f'a2swe/{name}' for name in expected} | {'a2swe/SOURCE_MANIFEST.json', 'a2swe/projects/'}
        if set(names) != expected_names or len(names) != len(expected_names) or package.testzip():
            raise ValueError('Archive inventory or CRC verification failed')
        for name, data in expected.items():
            if package.read(f'a2swe/{name}') != data:
                raise ValueError(f'Archive content mismatch: {name}')
        if json.loads(package.read('a2swe/SOURCE_MANIFEST.json')) != manifest:
            raise ValueError('Archive manifest verification failed')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument('--out', type=Path, help='Destination ZIP (required unless --dry-run)')
    parser.add_argument('--revision', default='working-tree', help='Source revision label supplied by the release operator')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    files, originals, excluded = select_source(root)
    version = json.loads(files['package.json'])['version']
    manifest = {
        'schemaVersion': '1.0.0', 'kind': 'a2swe-framework-source', 'version': version,
        'revision': args.revision, 'createdAt': datetime.now(timezone.utc).isoformat(),
        'projects': 'empty', 'dependenciesBundled': False, 'modelsBundled': False,
        'catalogs': 'Reset to empty; no customer project metadata is included.',
        'files': [{'path': name, 'bytes': len(data), 'sha256': sha256(data)} for name, data in files.items()],
        'exclusions': ['user projects and attachments', 'research captures', 'credentials and signing keys',
                       'dependency caches and environments', 'generated media, builds and logs',
                       'optional binary skill attachments', 'local project catalogs'],
    }
    summary = {'version': version, 'files': len(files), 'sourceBytes': sum(map(len, files.values())), 'dryRun': args.dry_run}
    if args.dry_run:
        print(json.dumps(summary, indent=2))
        return 0
    if args.out is None:
        parser.error('--out is required unless --dry-run')
    destination = args.out.resolve()
    if destination.exists():
        raise ValueError('Archive already exists; select a new output filename')
    destination.parent.mkdir(parents=True, exist_ok=True)
    manifest_bytes = (json.dumps(manifest, indent=2, ensure_ascii=False) + '\n').encode('utf-8')
    descriptor, staging_name = tempfile.mkstemp(prefix=destination.stem + '-', suffix='.tmp', dir=destination.parent)
    os.close(descriptor)
    staging = Path(staging_name)
    try:
        with zipfile.ZipFile(staging, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as package:
            package.writestr('a2swe/projects/', b'')
            for name, data in files.items():
                package.writestr(f'a2swe/{name}', data)
            package.writestr('a2swe/SOURCE_MANIFEST.json', manifest_bytes)
        verify_zip(staging, files, manifest)
        # A concurrent source change must not silently yield an obsolete release.
        for name, expected in originals.items():
            if sha256((root / name).read_bytes()) != expected:
                raise ValueError(f'Source changed while packaging: {name}')
        staging.replace(destination)
    finally:
        staging.unlink(missing_ok=True)
    destination.with_suffix('.manifest.json').write_bytes(manifest_bytes)
    destination.with_suffix('.README.md').write_bytes(files['DISTRIBUTION_README.md'])
    archive_hash = sha256(destination.read_bytes())
    destination.with_suffix('.sha256').write_text(f'{archive_hash}  {destination.name}\n', encoding='utf-8')
    print(json.dumps({**summary, 'archive': str(destination), 'archiveBytes': destination.stat().st_size, 'sha256': archive_hash}, indent=2))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        print(f'package-source: {error}', file=sys.stderr)
        sys.exit(1)
