using System.Collections;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using A2swe.Production;

// Owned synthetic fixtures only. A real ACP/source/production proof is a separate acceptance run.
var workspace = Path.GetFullPath(args.Length > 0 ? args[0] : Path.Combine(AppContext.BaseDirectory, "../../../../../.."));
var schema = JsonNode.Parse(File.ReadAllText(Path.Combine(workspace, "packages/core/schemas/contracts.schema.json")))!;
var results = new List<object>();
var loadContext = typeof(NativeAuthoring).GetMethod("LoadContextAsync", BindingFlags.NonPublic | BindingFlags.Static)!;
string[] Context(string role) => ((Task<string[]>)loadContext.Invoke(null, [workspace, role, CancellationToken.None])!).GetAwaiter().GetResult();
var platformGuide = File.ReadAllText(Path.Combine(workspace, "library/skills/copilot-studio-harness-picker/references/current-platform-context.md"));
foreach (var role in new[] { "flobot-analyst", "flobot-flashcard", "flobot-swe", "flobot-claims" })
    Test("current-platform-context-" + role, () =>
    {
        var blocks = Context(role);
        if (blocks.Length != 4 || blocks[^1] != platformGuide
            || blocks[1] != File.ReadAllText(Path.Combine(workspace, "agent/profiles/" + role + ".md")))
            throw new Exception("Profile or complete platform context was not loaded");
    });
Test("context-unknown-profile-rejected", () => Context("../other"), true);
void Test(string name, Action action, bool reject = false)
{
    try { action(); if (reject) throw new Exception("Expected strict rejection"); results.Add(new { name, passed = true }); }
    catch (Exception error)
    {
        var cause = error is TargetInvocationException invocation ? invocation.InnerException! : error;
        if (reject && cause is InvalidDataException) results.Add(new { name, passed = true, rejected = cause.Message });
        else throw new Exception(name, cause);
    }
}
var capture = typeof(NativeAuthoring).GetNestedType("Capture", BindingFlags.NonPublic)!;
var sources = (IList)Activator.CreateInstance(typeof(List<>).MakeGenericType(capture))!;
const string quote = "Human reviewers can approve the specific request.";
for (int i = 1; i <= 3; i++) sources.Add(Activator.CreateInstance(capture, "src-" + i, "https://example.com/" + i,
    "Owned synthetic unit fixture", quote + " Additional original test-only context.", new string((char)('a' + i - 1), 64), "2026-11-20T00:00:00.000Z"));
var model = new JsonObject
{
    ["title"] = "A synthetic authoring test", ["summary"] = "An authored synthetic validation fixture with an accountable human and an evidence-bound approval.",
    ["decision"] = "Review before release",
    ["claims"] = new JsonArray(Enumerable.Range(1, 3).Select(i => (JsonNode)new JsonObject { ["id"] = "claim-" + i, ["sourceId"] = "src-" + i, ["quote"] = quote }).ToArray()),
    ["sections"] = new JsonArray(Enumerable.Range(1, 3).Select(i => (JsonNode)new JsonObject
    {
        ["id"] = "section-" + i, ["title"] = "Test stage " + i,
        ["body"] = string.Join(" ", Enumerable.Repeat("The fictional owner reviews the specific request before any proposed action is issued.", 4)),
        ["claimIds"] = new JsonArray("claim-" + i)
    }).ToArray())
};
var request = new NativeAuthoringRequest("Owned test fixture", "Synthetic unit fixture only", "Test reviewers", "Example", "https://example.com", ["https://example.com/1"]);
var build = typeof(NativeAuthoring).GetMethod("BuildCanonical", BindingFlags.NonPublic | BindingFlags.Static)!;
Dictionary<string, JsonNode> Build(JsonObject value) => (Dictionary<string, JsonNode>)build.Invoke(null, ["native-author-test", request, sources, value])!;
var canonical = Build((JsonObject)model.DeepClone());
foreach (var (file, definition) in new[] { ("domain-pack.json", "DomainPack"), ("content-ir.json", "ContentIR"), ("render-spec.json", "RenderSpec"), ("approval-manifest.json", "ApprovalManifest") })
    Test("existing-schema-valid-" + definition, () => NativeAuthoring.ValidateSchema(schema, definition, canonical[file]));
Test("schema-missing-required-rejected", () => NativeAuthoring.ValidateSchema(schema, "ContentIR", new JsonObject()), true);
var wrong = canonical["content-ir.json"].DeepClone(); wrong["unsupported"] = "invented";
Test("schema-unknown-property-rejected", () => NativeAuthoring.ValidateSchema(schema, "ContentIR", wrong), true);
var pronunciationContent = canonical["content-ir.json"].DeepClone(); pronunciationContent["voice"]!["pronunciations"] = new JsonObject { ["Maya"] = "MY-uh" };
Test("schema-typed-pronunciation-map", () => NativeAuthoring.ValidateSchema(schema, "ContentIR", pronunciationContent));
pronunciationContent["voice"]!["pronunciations"]!["Maya"] = 7;
Test("schema-pronunciation-type-rejected", () => NativeAuthoring.ValidateSchema(schema, "ContentIR", pronunciationContent), true);
var badModel = (JsonObject)model.DeepClone(); badModel["claims"]![0]!["quote"] = "This invented quotation never appeared in the captured source.";
Test("invented-quotation-rejected", () => Build(badModel), true);
badModel = (JsonObject)model.DeepClone(); badModel["sections"]![0]!["claimIds"] = new JsonArray("claim-absent");
Test("unknown-claim-reference-rejected", () => Build(badModel), true);
badModel = (JsonObject)model.DeepClone(); badModel["claims"]![1]!["id"] = "claim-1";
Test("duplicate-claim-rejected", () => Build(badModel), true);
badModel = (JsonObject)model.DeepClone(); badModel["sections"]![0]!["body"] = "Too short";
Test("unsubstantive-fallback-rejected", () => Build(badModel), true);
var candidateType = typeof(NativeAuthoring).GetNestedType("QuoteCandidate", BindingFlags.NonPublic)!;
var candidates = (IList)Activator.CreateInstance(typeof(List<>).MakeGenericType(candidateType))!;
candidates.Add(Activator.CreateInstance(candidateType, "src-1-quote-1", "src-1", quote, 0, true, 1));
var resolve = typeof(NativeAuthoring).GetMethod("ResolveQuoteSelections", BindingFlags.NonPublic | BindingFlags.Static)!;
JsonObject Selection(string id = "src-1-quote-1", string source = "src-1") => new() { ["claims"] = new JsonArray(new JsonObject { ["id"] = "claim-1", ["sourceId"] = source, ["quoteId"] = id }) };
var selected = Selection();
Test("captured-quote-id-materializes-exact-span", () => { resolve.Invoke(null, [selected, candidates]); if (selected["claims"]![0]!["quote"]!.GetValue<string>() != quote) throw new Exception("Selected quote changed"); });
Test("invented-quote-id-rejected", () => resolve.Invoke(null, [Selection("invented-id"), candidates]), true);
Test("quote-id-source-mismatch-rejected", () => resolve.Invoke(null, [Selection(source: "src-2"), candidates]), true);
selected = Selection(); selected["claims"]![0]!["quote"] = "A model retyped quotation";
Test("model-retyped-quote-field-rejected", () => resolve.Invoke(null, [selected, candidates]), true);
var publicIp = typeof(NativeAuthoring).GetMethod("IsPublic", BindingFlags.NonPublic | BindingFlags.Static)!;
foreach (var ip in new[] { "127.0.0.1", "10.0.0.5", "169.254.169.254", "172.20.0.1", "192.168.1.1", "::1", "2001:db8::1" })
    Test("private-source-rejected-" + ip, () => { if ((bool)publicIp.Invoke(null, [System.Net.IPAddress.Parse(ip)])!) throw new Exception("Private address allowed"); });
Console.WriteLine(JsonSerializer.Serialize(new { schemaVersion = "1.0.0", scope = "Owned synthetic offline regression fixtures; real ACP production acceptance is separate", passed = results.Count, results }, new JsonSerializerOptions { WriteIndented = true }));
