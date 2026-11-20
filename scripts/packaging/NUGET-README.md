# A2swe.Agent.Client

The package contains the actual `net10.0` protocol client assembly, XML API
documentation, the matching `win-x64` Rust desktop executable and self-contained
native production worker, JSON contracts and
a SHA-256 release manifest. Its native client transport requires no Node or npm.
The optional source authoring/Remotion toolchain has its own documented build and
render prerequisites; they are not installed by NuGet restore.

Restore from an explicitly configured local/private feed:

```powershell
dotnet add package A2swe.Agent.Client --version 0.5.0 --source D:\A2sweFeed
```

```csharp
using A2swe.Agent.Client;
using var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(90));
await using var client = await AgentClient.ConnectAsync(cancellationToken: cancellation.Token);
var projects = await client.CallUiAsync("projects", new {}, cancellation.Token);
var tools = await client.ListToolsAsync(cancellation.Token);
```

The native desktop must already be running. The client reads the current user's
private connection descriptor from
`LocalApplicationData/a2swe/protocol/connection.json`, or an explicit descriptor
passed to `ConnectAsync`. Never publish or log that descriptor or its token.
The native agent uses an installed [Copilot CLI](https://docs.github.com/en/copilot/get-started/cli-quickstart),
for example `winget install GitHub.Copilot`, with separately configured account
access. NuGet does not install or authenticate that agent. An explicit absolute
`A2SWE_COPILOT_EXE` selects a native executable. The isolated smoke resolves it
before masking PATH/user state and records cold connection timings within a
90-second bound; actual turns use the caller's cancellation policy.

MSBuild properties `A2sweDesktopExecutable`, `A2sweReleaseManifest` and
`A2sweSchemaDirectory` expose the packaged assets. `A2sweProductionExecutable`
names the native worker beside the desktop. Restore only extracts files;
it does not launch the desktop, register a workspace, install models, change
services, trust a certificate, download another runtime or modify your feeds.

The same payload can be launched explicitly for an isolated protocol test:

```powershell
& $DesktopExe --protocol-only --workspace $Workspace --connection-file $PrivateDescriptor
```

Normal desktop installation is supplied separately as EXE/MSIX. The package's
release manifest identifies exact native/client bytes, source revision and any
provided companion EXE/MSIX checksums; it hashes every production payload and
schema file as well. Verify those hashes when comparing
formats. Runtime/model/Office capabilities remain explicit external requirements;
this package does not carry user projects, model weights or credentials.

The private release package is not automatically published or NuGet-signed.
Use the adjacent checksum and release manifest for integrity; configure signing
and a publication endpoint separately when authorized.
