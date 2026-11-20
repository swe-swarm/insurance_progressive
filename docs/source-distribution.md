# a2swe framework source distribution

This archive contains the desktop/core/CLI source, narrative schemas, shared
templates and fonts, dependency lockfiles, toolbox and tests. It starts with an
empty `projects/` directory. Customer projects, source attachments, credentials,
generated movies, dependency caches and local logs are excluded. See
`SOURCE_MANIFEST.json` for the file inventory and SHA-256 hashes.

The Windows installer contains the Rust desktop shell and frontend. Its native
local protocol and the `net10.0` client in `A2swe.Agent.Client` require no installed
Node or npm. Source authoring, rendering and the compatibility TypeScript bridge
have separate toolchain requirements. Node/npm packages, the Python environment,
trained model files, FFmpeg and browser runtimes are not embedded in this source
archive or installed by NuGet restore.

## Prepare another Windows machine

Extract the archive to a permanent writable directory, for example
`D:\Tools\a2swe`. Run the commands from its `a2swe` folder using PowerShell 7.2
or newer. Keep the extracted source after installing the desktop app.

| Dependency | Use and provisioning |
| --- | --- |
| Node 26.0+ within major version 26 | TypeScript core, compatibility bridge, tests and Remotion authoring. NativeBuild and the native protocol do not need it. Toolbox installs a verified official Node archive for the compatibility workflow when needed. |
| Public npm registry | Install locked root, desktop, integration and optional docs packages. The integration `.npmrc` pins the public `@microsoft` scope to `https://registry.npmjs.org/`. |
| Copilot SDK/account | The integration pins public `@microsoft/copilot-sdk` 2.0.1 and its bundled compatible runtime. Account sign-in is separate from package installation. |
| Native Copilot CLI/account | Install the native Windows CLI separately, for example `winget install GitHub.Copilot`, following the [official quickstart](https://docs.github.com/en/copilot/get-started/cli-quickstart). Native ACP connections use that executable and account access; NuGet restore supplies neither. `A2SWE_COPILOT_EXE` can select its absolute path. |
| Git and GitHub CLI | Toolbox retrieves the pinned Kokoro/Misaki fork commits in `template/speech-sources.json`. Provide GitHub access to those repositories. |
| Python 3.15 renderer | Toolbox provisions `.a2swe/speech315`, CPU ONNX Runtime, speech forks, Torch, NumPy/SciPy, SoundFile, Pillow, PyMuPDF and spaCy. |
| Speech/semantic model files | External hash-verified assets from the speech and semantic registries. The normalized ONNX export must be supplied explicitly to toolbox. |
| FFmpeg and ffprobe | Encoding, mixing, probing and media QC. Toolbox installs them when missing. |
| Chromium/headless shell | Remotion rendering. Provision the browser explicitly or allow the declared render tooling to fetch its browser on first use. |
| Rust/MSVC/Windows SDK/WebView2 | Native source builds and packaging. Toolbox checks these dependencies. Signing uses your existing certificate, supplied separately. |
| .NET 10 SDK/runtime | Build/package the native protocol client or compile a consumer; a framework-dependent .NET consumer needs its runtime. No Node/npm dependency for the native client transport. |
| Word and PowerPoint | Required for native Office proof/preview gates when requested. Core file generation itself authors editable DOCX/PPTX without these applications. |

The checked normalized ONNX export is 325,508,191 bytes (about 310 MiB), with
SHA-256 `38d9b475042451924cfc9313cdf1e996da27228ab51ffa96a69e7ac7c6942bfa`.
The voice bank, PyTorch checkpoint, semantic model and Python packages need
additional storage. Toolbox checks the registry hashes; a different ONNX export
does not satisfy the pinned model requirement.

```powershell
# Full toolbox run: declared dependency downloads, gates, native build,
# package, install, workspace registration, launch and verification.
$env:npm_config_registry = 'https://registry.npmjs.org/'
pwsh -File .\scripts\toolbox.ps1 -NoUprev -SkipDocs `
  -KokoroOnnxModel 'D:\Models\kokoro-v1.0.onnx'
```

Review the toolbox help before choosing partial steps. `-Step Deps
-SkipRenderDeps` prepares native build prerequisites without provisioning the
speech stack. It does not make narration/model-dependent gates pass. The toolbox
does not provide a replacement for the normalized ONNX export or your account
credentials.

For a source-only Node setup, install the locked packages using the public
registry. Keep both the desktop and integration `.npmrc` files: they preserve
the official integrity-pinned lockfile tarball URLs when your global npm
configuration uses a different registry.

```powershell
npm ci --ignore-scripts --registry=https://registry.npmjs.org/
npm --prefix library/integrations/copilot ci --ignore-scripts `
  --registry=https://registry.npmjs.org/ `
  '--@microsoft:registry=https://registry.npmjs.org/'
```

## Workspace discovery and relocation

Toolbox `Install` records the verified workspace and supported Node executable in
`%LOCALAPPDATA%\a2swe\workspace.json`. This lets Start-menu launches locate the
source independently of the directory used to build the installer.

After moving or extracting the source, re-register it without downloads, app
restart or reinstallation:

```powershell
pwsh -File .\scripts\toolbox.ps1 -Step Workspace
```

Discovery checks the canonical framework structure. It uses an explicit
`A2SWE_WORKSPACE` first, then valid saved desktop settings, the toolbox
registration and verified ancestors of the working/executable directory. Release
builds do not fall back to an embedded developer checkout path. Valid saved
settings intentionally keep their priority over registration; change Workspace
settings or set the process environment to select a different valid checkout.

```powershell
$env:A2SWE_WORKSPACE = 'D:\Tools\a2swe'
$env:A2SWE_NODE = 'C:\Path\To\Node26\node.exe'
```

## Verify the runtime and source

```powershell
node scripts/check-runtime.mjs --models
npm run contracts:check
npm run typecheck
node --test tests/core/narrative-cli.test.ts `
  tests/core/narrative-audience.test.ts tests/core/narrative-desktop.test.ts `
  tests/core/workspace-discovery.test.ts tests/core/media-review-inventory.test.ts
node library/integrations/copilot/desktop.ts --doctor
```

`check-runtime` performs actual imports, executable probes and optional streamed
model-hash checks. It does not install packages, download models, authenticate or
run inference. Read each result; a timeout or missing module is a failed check.
The bridge doctor separately reports connection/authentication readiness.

## Native SDK and package parity

`pwsh -File scripts/toolbox.ps1 -Step Package` creates EXE/MSIX companions and
`A2swe.Agent.Client.<version>.nupkg`. `-Step NuGet` packages an already built
desktop without installing, launching or stopping an application. The package
contains the actual client DLL/XML, the exact release desktop and self-contained
native production worker bytes, schemas,
MSBuild asset properties and an integrity manifest. It never publishes to a feed.
Packaging requires the .NET 10 SDK and the versions of the framework, client and
desktop must agree.

`-Step NativeBuild` authors the same React frontend with the standalone verified
esbuild tool and pinned browser libraries, then uses .NET and the official stable
`tauri-cli` 2.12.6 through cargo to produce EXE, NSIS, MSIX and SDK packages without
Node/npm or cached frontend assets. Cargo installs that exact CLI with `--locked`
when needed; it never selects the unqualified alpha release. `-Step Build` retains
the Node26 authoring workflow. The pin was checked against
[official Tauri release notes](https://tauri.app/release/tauri-cli/all-versions/)
and `cargo info tauri-cli@2.12.6` on the release host. Native production assets are
published first and passed to Tauri through a generated per-build resource
override; the base development configuration does not reference absent workers.
MSIX and NuGet place the same worker inventory beside the desktop executable.

```powershell
dotnet add package A2swe.Agent.Client --version 0.5.0 --source D:\A2sweFeed
pwsh -File scripts/test-native-nuget.ps1 `
  -Package D:\A2sweFeed\A2swe.Agent.Client.0.5.0.nupkg -OutDirectory .\work\consumer
```

The consumer check uses a fresh local-only feed/cache, compiles and loads the real
client and verifies restored desktop/contracts bytes. An explicit
`-StartDedicatedHost -Workspace <path> -MaskNode` additionally starts only its
packaged headless native endpoint, calls read-only project/tool methods and stops
that owned process. The private connection descriptor/token is never printed.
See `scripts/packaging/NUGET-README.md` for the client API and manifest contract.

Native Windows production outputs use the same Library flipcards and project
video selector in Studio/Media. The native adapter inventories only completed
`qc/native-production/<run-id>/manifest.json` packages whose project identity,
canonical snapshots, required eight files, measured captions and receipts match
their hashes. Page previews are exact receipt-bound images. HTTP grants name one
verified file, support bounded ranges and expire; workspace relocation revokes
old grants/review state. Local FFmpeg supplies actual frame/spectrogram captures
with source-bound receipts. Native canonical films do not imply an editable
Remotion scene, final editorial approval or a promoted release. In a normal
Node-capable workspace the compatibility inventory retains its legacy artifacts.

## Produce and review the three treatments

New desktop projects default to **Include character story + hybrid**. New
`project-init` specifications also default to all variants. Historical requests
without `narrativeVariants` remain Classic-only. Turning the toggle off schedules
no Character or Hybrid branch.

Author the normal ready DomainPack, ContentIR, RenderSpec and ApprovalManifest
and produce the ordinary Classic release using the main README workflow. Then:

```powershell
node packages/core/src/cli.ts variant-produce --root projects/example --dry-run
node packages/core/src/cli.ts variant-produce --root projects/example
node packages/core/src/cli.ts variants-verify --root projects/example
```

`--narrative-variants classic` selects the existing Classic path. `--variant
classic|character|hybrid` selectively rerenders a branch while retaining the
persisted three-variant contract. Enabled sets contain three treatments across
eight primary formats. Failures remain partial and preserve Classic.

Open **Narrative review** in the workspace or Library for synchronized playback,
captions, contact sheets, claim/source inspection and independent variant/scene
decisions. Generation leaves editorial review open; a verified render is not an
approval. Approved promotion is a separate local action. Audience overlays remain
separate from canonical facts and invalidate derived story caches when changed.

The review screen's **Generate three treatments** action explicitly opts a
historical project into one all-variant run without changing its saved defaults.
Partial sets expose all-incomplete and branch-specific retries. Refresh follows
the selected project's progress; existing outputs stay available while rendering.

Azure Speech is optional. It requires explicit text-only consent, stock role
voices, region, an environment-secret reference, configured pricing and a cost
budget. Authentic demos require source hashes, frame bounds and evidence links;
without supplied footage the new treatments use disclosed illustrations.

The source archive carries the repository notices. Account access, third-party
model/media files and signing certificates remain separately provisioned inputs.
The core regression suite generates its synthetic episode media in temporary
directories. Its small producer/composition source fixtures live under
`tests/fixtures`; no archived user project is required for those checks.
