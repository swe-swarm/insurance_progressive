"""Speech provenance and model-derived caption timing."""
import hashlib
import json
import math
import os
import re
import sys
import tempfile
from importlib.metadata import distribution
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import url2pathname

_dll_directory = None


def configure_native_libraries():
    global _dll_directory
    directory = Path(sys.prefix) / 'Library' / 'bin'
    if sys.platform == 'win32' and directory.is_dir() and _dll_directory is None:
        _dll_directory = os.add_dll_directory(str(directory))
        os.environ['PATH'] = str(directory) + os.pathsep + os.environ.get('PATH', '')


def sha256(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def write_json_atomic(path, value):
    path = Path(path)
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent,
                                     suffix='.tmp', delete=False) as stream:
        temporary = Path(stream.name)
        json.dump(value, stream, indent=2)
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def read_timing(wav):
    timing = json.loads(Path(wav).with_suffix('.timing.json').read_text(encoding='utf-8'))
    if timing.get('schema') != 1 or timing.get('audio_sha256') != sha256(wav):
        raise ValueError(f'Invalid Kokoro cache pair; remove and regenerate: {wav}')
    return timing['words']


def fork_provenance(root, engine):
    names = {'kokoro': ('kokoro', 'misaki'), 'kokoro_onnx': ('kokoro', 'misaki', 'kokoro-onnx')}.get(engine, ())
    if not names:
        return {}
    try:
        sources = json.loads((Path(root) / 'speech-sources.json').read_text(encoding='utf-8'))
        builds = json.loads((Path(sys.prefix) / 'a2swe-speech-wheels.json').read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        raise SystemExit('Verified speech environment missing. Run toolbox.ps1 -Step RenderDeps.') from exc
    result = {}
    for name in names:
        package = distribution(name)
        source = json.loads(package.read_text('direct_url.json') or '{}')
        build = builds.get(name, {})
        url = urlparse(source.get('url', ''))
        wheel = Path(url2pathname(url.path)) if url.scheme == 'file' and not url.netloc else None
        expected_folder = (Path(sys.prefix) / 'verified-wheels').resolve()
        if not wheel or wheel.resolve().parent != expected_folder or not wheel.is_file():
            raise SystemExit(f'{name} has no retained verified wheel. Run toolbox.ps1 -Step RenderDeps.')
        digest = sha256(wheel)
        if (name not in sources or build.get('source') != sources[name] or build.get('version') != package.version
                or not re.fullmatch(r'[a-f0-9]{64}', digest) or digest != build.get('sha256')):
            raise SystemExit(f'{name} is not the verified fork build. Run toolbox.ps1 -Step RenderDeps.')
        result[name] = {'version': package.version, 'url': sources[name],
                        'locked_wheel_sha256': digest, 'installed_source': source}
    return result


def caption_starts(text, chunks, words, lead_cut, duration):
    """Map subtitle boundaries to actual tokens; never estimate by character count."""
    if ' '.join(chunks) != text:
        raise ValueError('Caption text must match the synthesized sentence')
    spans = []
    cursor = 0
    for word in words:
        token = word['text']
        if not token or not math.isfinite(word['t']) or not math.isfinite(word['d']) or min(word['t'], word['d']) < 0:
            raise ValueError('Invalid Kokoro token timing')
        offset = text.find(token, cursor)
        if offset < 0 or text[cursor:offset].strip():
            raise ValueError(f'Kokoro token does not match narration: {token!r}')
        end = offset + len(token)
        spans.append((offset, end, word['t']))
        cursor = end
    if text[cursor:].strip():
        raise ValueError('Kokoro timing does not cover the complete narration')
    starts = []
    cursor = 0
    for chunk in chunks:
        token = next((span for span in spans if span[0] <= cursor < span[1]), None)
        if token is None:
            raise ValueError(f'No model timestamp for subtitle: {chunk!r}')
        starts.append(max(0.0, token[2] - lead_cut))
        cursor += len(chunk) + 1
    starts[0] = 0.0
    if any(a >= b for a, b in zip(starts, starts[1:])) or starts[-1] >= duration:
        raise ValueError('Invalid or non-increasing Kokoro caption timestamps')
    return starts


def verify_narration(root):
    root = Path(root)
    timeline_path = root / 'script/timeline.json'
    timeline = json.loads(timeline_path.read_text(encoding='utf-8'))
    metadata = json.loads((root / 'audio/narration-metadata.json').read_text(encoding='utf-8'))
    if timeline['engine'] not in ('kokoro', 'kokoro_onnx'):
        raise ValueError('Expected local Kokoro narration; rebuild audio')
    for field in ('engine', 'voice', 'rate', 'runtime_fingerprint', 'models', 'forks'):
        if not timeline.get(field) or timeline[field] != metadata.get(field):
            raise ValueError(f'Speech provenance mismatch: {field}')
    inputs = {'narration_sha256': root / 'script/narration.txt',
              'timeline_sha256': timeline_path,
              'audio_sha256': root / metadata['audio_file']}
    profile = root / 'script/speech.json'
    if profile.exists():
        inputs['profile_sha256'] = profile
    for field, path in inputs.items():
        if sha256(path) != metadata.get(field):
            raise ValueError(f'Speech input changed: {field}; rebuild audio')
    for filename, digest in metadata['generated_files'].items():
        if sha256(root / filename) != digest:
            raise ValueError(f'Generated timing changed: {filename}; rebuild audio')
    for filename, digest in metadata['producer_files'].items():
        if sha256(root / filename) != digest:
            raise ValueError(f'Speech producer changed: {filename}; rebuild audio')
    return metadata
