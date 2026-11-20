# Windows node runbook

## One-command bootstrap

Run PowerShell 7.2 or newer. The command downloads the current toolbox directly
from the repository, clones the checkout when `-RepoRoot` is absent, and leaves
an existing dirty checkout untouched.

```powershell
$toolbox = Join-Path $env:TEMP 'a2swe-toolbox.ps1'
Invoke-WebRequest `
  -Uri 'https://raw.githubusercontent.com/DarbotLM/a2swe/main/scripts/toolbox.ps1' `
  -OutFile $toolbox
pwsh -NoProfile -File $toolbox -Step Node -RepoRoot 'G:\a2swe' -NoUprev
```

Use the currently mounted drive when `G:` is unavailable. For example, pass
`-RepoRoot 'Q:\a2swe'`. Keep the same path on later runs.

## What `Node` does

The toolbox performs this production path:

1. Clones the selected Git ref into `-RepoRoot`, or verifies the existing
   checkout without resetting, stashing, or discarding local work.
2. Installs or verifies Git, Node 24, Python 3.15, `uv`, FFmpeg, Rust, the
   Windows SDK, Visual Studio C++ build tools, and WebView2.
3. Builds the pinned Kokoro, Kokoro ONNX, and Misaki wheels from their locked
   source commits.
4. Downloads or regenerates every model with the repository's SHA-256 registry,
   including the normalized real-valued STFT ONNX export and semantic model.
   If a range-pinned exporter produces verified bytes that drift from the stored
   registry hash, the toolbox retains that export under the user profile with
   its actual hash and verification receipt, then configures explicit
   `KOKORO_ONNX_*` paths. It never relabels drifted bytes as the registry model.
5. Runs the contracts, typecheck, tests, asset proof, and documentation checks.
6. Builds and packages the Tauri desktop app, installs it per user, sets
   `A2SWE_WORKSPACE` and `A2SWE_NODE`, launches the app, and verifies the running
   window and installed payload hash.

The older `-Step All` release flow remains available and still supports its
version-uprev and clean-build options. `-Step Node` intentionally does not
increment version files or delete local dependencies.

## Interactive prerequisites

An unattended script cannot supply Windows elevation, a Copilot account, or API
credentials. Approve WinGet elevation prompts when machine-wide build tools are
missing and complete the app's first-run Copilot sign-in. No credential is
written to the repository or passed to the toolbox.

## Logs and recovery

Toolbox output is written under `%LOCALAPPDATA%\a2swe\toolbox\logs`. Re-run the
same `-RepoRoot` command after correcting a reported dependency. The command is
idempotent for installed tools and verified model hashes. Use `-Step Deps`,
`-Step RenderDeps`, `-Step Gate`, `-Step Build`, `-Step Install`, `-Step Launch`,
or `-Step Verify` to resume one stage.

