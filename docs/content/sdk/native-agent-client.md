# Windows agent client

The desktop exposes the current user's workspace through a loopback endpoint. A .NET 10 client can connect to the open a2swe window or to a dedicated headless process. The same Rust executable hosts both.

```powershell
a2swe-desktop.exe --protocol-only --workspace G:\a2swe --connection-file "$env:LOCALAPPDATA\a2swe\protocol\test-connection.json"
```

The connection file contains a per-process bearer credential. Keep it in the user's private profile. The client discovers the desktop through `%LOCALAPPDATA%\a2swe\protocol\connection.json` by default.

```csharp
using A2swe.Agent.Client;

await using var client = await AgentClient.ConnectAsync();
var projects = await client.CallUiAsync("projects", new {});
var catalog = await client.ListToolsAsync();
var evidence = await client.CallToolAsync("native.project.verify", new { projectId });
await client.CallUiAsync("ui.navigate", new { projectId, tab = "library" });
var view = await client.CallUiAsync("ui.state", new {});
```

## Agent turns

Start an event reader, open a session with an absolute project directory, then send a prompt. Each connection owns one native Copilot ACP process and its sessions. Read `session/update` messages for text, tool execution and progress. An interactive client can present `session/request_permission` to its user and reply with `RespondAsync` or `RespondErrorAsync`. `CancelAsync` cancels the upstream turn. Disposing the client closes the connection and its process.

```csharp
var session = await client.NewSessionAsync(projectDirectory);
var sessionId = session.GetProperty("sessionId").GetString()!;
var response = await client.PromptAsync(sessionId, "Review the current project deliverables.");
```

## Wire format

POST UTF-8 JSON-RPC to `/acp`. Send the bearer credential in the Authorization header. The initialize response supplies an `a2swe-connection-id` header. Include it on subsequent POST, GET and DELETE requests. GET uses `text/event-stream` and emits one JSON-RPC message per event. Reconnect with `Last-Event-ID` to replay buffered events. A stale cursor requires a state refresh. The server binds to a numeric loopback address and checks Host and Origin.

ACP v1 defines the agent message lifecycle and standard stdio transport. The desktop forwards requests and bidirectional responses to the installed Copilot executable using its native ACP stdio interface. HTTP/SSE is the a2swe transport extension. The session receives an MCP Streamable HTTP server at `/mcp` for a2swe tools. Its transport is stateless and its POST responses use JSON. The desktop extension `_a2swe/call` accepts a bridge method and its arguments. `_a2swe/event` carries desktop events. [ACP transports](https://agentclientprotocol.com/protocol/v1/transports) · [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

The native workspace tools discover projects, inspect source bindings, hash assets, export reviews and run the Windows production worker. These tools and the streaming client run without Node or npm. The existing Remotion and TypeScript Copilot workflows use Node 26.
