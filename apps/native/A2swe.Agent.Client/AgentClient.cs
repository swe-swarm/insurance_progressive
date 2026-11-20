using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

namespace A2swe.Agent.Client;

/// <summary>A message from the running desktop. Pass its ID to resume an interrupted event stream.</summary>
public sealed record AgentEvent(string Id, JsonElement Message);

/// <summary>Connects to the current user's desktop agent over authenticated loopback HTTP.</summary>
public sealed class AgentClient : IAsyncDisposable
{
    private readonly HttpClient http;
    private long nextId;
    private AgentClient(HttpClient http) => this.http = http;

    /// <summary>Opens the desktop's private connection descriptor and negotiates ACP v1.</summary>
    public static async Task<AgentClient> ConnectAsync(string? descriptorPath = null, CancellationToken cancellationToken = default)
    {
        descriptorPath ??= Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "a2swe", "protocol", "connection.json");
        await using var file = File.OpenRead(descriptorPath);
        using var descriptor = await JsonDocument.ParseAsync(file, cancellationToken: cancellationToken);
        var endpoint = new Uri(descriptor.RootElement.GetProperty("endpoint").GetString()!);
        if (endpoint.Scheme != "http" || !IPAddress.TryParse(endpoint.Host, out var address)
            || !IPAddress.IsLoopback(address) || endpoint.AbsolutePath != "/acp" || endpoint.UserInfo.Length != 0)
            throw new InvalidDataException("The desktop connection descriptor requires a numeric loopback /acp address.");
        var http = new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false })
            { BaseAddress = endpoint, Timeout = Timeout.InfiniteTimeSpan };
        var client = new AgentClient(http);
        try
        {
            http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
                descriptor.RootElement.GetProperty("token").GetString());
            var response = await client.RequestAsync("initialize", new { protocolVersion = 1, clientCapabilities = new { },
                clientInfo = new { name = "a2swe-dotnet", version = typeof(AgentClient).Assembly.GetName().Version!.ToString() } }, cancellationToken);
            if (response.GetProperty("protocolVersion").GetInt32() != 1) throw new InvalidDataException("Unsupported ACP version.");
            return client;
        }
        catch { http.Dispose(); throw; }
    }

    /// <summary>Invokes one JSON-RPC method and checks its correlation ID and result.</summary>
    public async Task<JsonElement> RequestAsync(string method, object parameters, CancellationToken cancellationToken = default)
    {
        long id = Interlocked.Increment(ref nextId);
        using var response = await http.PostAsJsonAsync("", new { jsonrpc = "2.0", id, method, @params = parameters }, cancellationToken);
        response.EnsureSuccessStatusCode();
        if (method == "initialize" && response.Headers.TryGetValues("a2swe-connection-id", out var connection))
            http.DefaultRequestHeaders.Add("a2swe-connection-id", connection.Single());
        using var message = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
        var root = message.RootElement;
        if (root.GetProperty("jsonrpc").GetString() != "2.0" || root.GetProperty("id").GetInt64() != id)
            throw new InvalidDataException("Unmatched JSON-RPC response.");
        if (root.TryGetProperty("error", out var error))
            throw new InvalidOperationException($"Agent error {error.GetProperty("code")}: {error.GetProperty("message").GetString()}");
        return root.GetProperty("result").Clone();
    }

    /// <summary>Invokes a desktop bridge method on the same live workspace as the UI.</summary>
    public Task<JsonElement> CallUiAsync(string method, object arguments, CancellationToken cancellationToken = default) =>
        RequestAsync("_a2swe/call", new { method, arguments }, cancellationToken);

    /// <summary>Lists the tool and bridge schemas advertised by the live desktop.</summary>
    public Task<JsonElement> ListToolsAsync(CancellationToken cancellationToken = default) =>
        CallUiAsync("tools.list", new { }, cancellationToken);

    /// <summary>Invokes one of the tools advertised by the desktop.</summary>
    public Task<JsonElement> CallToolAsync(string name, object arguments, CancellationToken cancellationToken = default) =>
        CallUiAsync("tools.call", new { name, arguments }, cancellationToken);

    /// <summary>Starts an ACP session bound to an existing project directory.</summary>
    public Task<JsonElement> NewSessionAsync(string projectDirectory, CancellationToken cancellationToken = default) =>
        RequestAsync("session/new", new { cwd = Path.GetFullPath(projectDirectory), mcpServers = Array.Empty<object>() }, cancellationToken);

    /// <summary>Sends a text prompt and awaits completion. Updates arrive on the event stream.</summary>
    public Task<JsonElement> PromptAsync(string sessionId, string text, CancellationToken cancellationToken = default) =>
        RequestAsync("session/prompt", new { sessionId, prompt = new[] { new { type = "text", text } } }, cancellationToken);

    /// <summary>Requests cancellation of the active turn in the specified session.</summary>
    public async Task CancelAsync(string sessionId, CancellationToken cancellationToken = default)
    {
        using var response = await http.PostAsJsonAsync("", new { jsonrpc = "2.0", method = "session/cancel", @params = new { sessionId } }, cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    /// <summary>Answers a request received on the event stream, including a user's ACP permission decision.</summary>
    public async Task RespondAsync(JsonElement requestId, object result, CancellationToken cancellationToken = default)
    {
        using var reply = await http.PostAsJsonAsync("", new { jsonrpc = "2.0", id = requestId, result }, cancellationToken);
        reply.EnsureSuccessStatusCode();
    }

    /// <summary>Returns a JSON-RPC error for a server request the client could not fulfill.</summary>
    public async Task RespondErrorAsync(JsonElement requestId, int code, string message, CancellationToken cancellationToken = default)
    {
        using var reply = await http.PostAsJsonAsync("", new { jsonrpc = "2.0", id = requestId, error = new { code, message } }, cancellationToken);
        reply.EnsureSuccessStatusCode();
    }

    /// <summary>Streams JSON-RPC notifications. Last-Event-ID resumes within the host's bounded replay window.</summary>
    public async IAsyncEnumerable<AgentEvent> WatchEventsAsync(string? lastEventId = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "");
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        if (lastEventId is not null) request.Headers.Add("Last-Event-ID", lastEventId);
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentType?.MediaType != "text/event-stream")
            throw new InvalidDataException("Expected a server-sent event stream.");
        using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(cancellationToken), Encoding.UTF8);
        var data = new StringBuilder();
        var id = "";
        var eventType = "message";
        while (await reader.ReadLineAsync(cancellationToken) is { } line)
        {
            if (line.Length == 0)
            {
                if (data.Length == 0) continue;
                if (eventType == "reset") throw new InvalidDataException("The desktop event replay window expired. Refresh the project state.");
                using var document = JsonDocument.Parse(data.ToString());
                yield return new AgentEvent(id, document.RootElement.Clone());
                data.Clear();
                eventType = "message";
            }
            else if (line.StartsWith("event:", StringComparison.Ordinal)) eventType = line[6..].TrimStart(' ');
            else if (line.StartsWith("id:", StringComparison.Ordinal)) id = line[3..].TrimStart(' ');
            else if (line.StartsWith("data:", StringComparison.Ordinal))
            {
                if (data.Length != 0) data.Append('\n');
                data.Append(line[5..].TrimStart(' '));
                if (data.Length > 16 * 1024 * 1024) throw new InvalidDataException("Event exceeds 16 MiB.");
            }
        }
    }

    /// <inheritdoc/>
    public async ValueTask DisposeAsync()
    {
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            using var reply = await http.DeleteAsync("", timeout.Token);
        }
        catch (HttpRequestException) { }
        catch (OperationCanceledException) { }
        finally { http.Dispose(); }
    }
}
