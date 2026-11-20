import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ensureNarrativeVariants } from "../../library/integrations/copilot/narrative-orchestration.ts";
import {
  advanceNarrativePlayhead,
  captionAt,
  isNarrativeVariantApproved,
  narrativeDecisionScope,
  parseNarrativeCaptions,
  seekNarrativePlayers,
} from "../../apps/desktop/src/narrative-review-model.ts";
import { ProjectLibraryService } from "../../library/integrations/copilot/project-library.ts";
import { DesktopBridge } from "../../library/integrations/copilot/desktop.ts";
import { resolveGenerationProfile } from "../../packages/core/src/generation-profile.ts";
import { validate } from "../../packages/core/src/contracts.ts";
import {
  ORIGINAL_CHARACTER_CAST,
  resolveGenerationSpec,
  validateSpeechPermissions,
} from "../../packages/core/src/bob-narrative.ts";
import {
  NARRATIVE_TONE_OPTIONS,
  NEW_NARRATIVE_DEFAULTS,
  ORIGINAL_NARRATIVE_PACK,
  newProjectNarrativeRequest,
} from "../../apps/desktop/src/narrative-request.ts";

test("legacy missing and explicit OFF never schedule additional narrative production", async () => {
  let calls = 0;
  const run = async () => {
    ++calls;
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  assert.equal((await ensureNarrativeVariants({}, run)).status, "disabled");
  assert.equal(
    (
      await ensureNarrativeVariants(
        { narrativeVariants: { enabled: false, mode: "classic" } },
        run,
      )
    ).status,
    "disabled",
  );
  assert.equal(calls, 0);
});

test("normal bridge authoring preserves legacy omission, accepts explicit new-project ON and persists an honest OFF path", async () => {
  const workspace = await mkdtemp(
    path.join(tmpdir(), "a2swe-narrative-request-"),
  );
  try {
    const speech = path.join(workspace, "library", "assets", "speech");
    await mkdir(speech, { recursive: true });
    await writeFile(
      path.join(speech, "voice-profiles.json"),
      JSON.stringify({
        defaultProfileId: "am_michael",
        profiles: [
          { id: "am_michael", name: "Michael", language: "en", speed: 1 },
        ],
      }),
    );
    const bridge = new DesktopBridge(workspace) as any;
    const legacy = await bridge.buildGenerationRequest({
      id: "legacy",
      brief: "Explain the documented product",
    });
    assert.equal("narrativeVariants" in legacy, false);
    // NewProject uses this same factory and these exact defaults, rather than a test-only copy.
    const defaultSettings = newProjectNarrativeRequest();
    const uiDefault = await bridge.buildGenerationRequest({
      id: "ui-default",
      brief: "Explain the documented product",
      narrativeVariants: defaultSettings,
    });
    assert.doesNotThrow(() => validate("GenerationRequest", uiDefault));
    const resolved = resolveGenerationSpec({
      narrativeVariants: uiDefault.narrativeVariants,
    });
    assert.equal(resolved.narrativeVariants.tone, NEW_NARRATIVE_DEFAULTS.tone);
    assert.equal(
      resolved.narrativeVariants.characterPackId,
      ORIGINAL_NARRATIVE_PACK,
    );
    assert.deepEqual(resolved.narrativeVariants.cast, ORIGINAL_CHARACTER_CAST);
    assert.doesNotThrow(() =>
      validateSpeechPermissions(
        resolved.narrativeVariants.speech!,
        resolved.narrativeVariants.cast!,
      ),
    );
    for (const tone of NARRATIVE_TONE_OPTIONS) {
      const request = await bridge.buildGenerationRequest({
        id: `tone-${tone.id}`,
        brief: "Explain the documented product",
        narrativeVariants: newProjectNarrativeRequest({ tone: tone.id }),
      });
      assert.doesNotThrow(() => validate("GenerationRequest", request));
      assert.doesNotThrow(() =>
        resolveGenerationSpec({ narrativeVariants: request.narrativeVariants }),
      );
    }
    assert.deepEqual(
      newProjectNarrativeRequest({ enabled: false, tone: "warm" }),
      { enabled: false, mode: "classic" },
    );
    const enabled = await bridge.buildGenerationRequest({
      id: "new",
      brief: "Explain the documented product",
      narrativeVariants: { enabled: true, mode: "all", tone: "dry" },
    });
    assert.equal(enabled.narrativeVariants.enabled, true);
    const enabledPrompt = bridge.generationPrompt(
      enabled,
      "request.json",
      [],
      {},
      resolveGenerationProfile(enabled),
    );
    assert.match(enabledPrompt, /Triple narrative production is enabled/);
    assert.match(enabledPrompt, /variants-verify/);
    const off = await bridge.buildGenerationRequest({
      id: "classic",
      brief: "Explain the documented product",
      narrativeVariants: { enabled: false, mode: "classic" },
    });
    assert.deepEqual(off.narrativeVariants, {
      enabled: false,
      mode: "classic",
    });
    assert.match(
      bridge.generationPrompt(
        off,
        "request.json",
        [],
        {},
        resolveGenerationProfile(off),
      ),
      /workflow is OFF/,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("enabled production verifies, produces an incomplete set, then independently verifies; complete sets resume without rendering", async () => {
  const commands: string[] = [];
  const progress: string[] = [];
  const result = await ensureNarrativeVariants(
    { narrativeVariants: { enabled: true, mode: "all" } },
    async (command) => {
      commands.push(command);
      return {
        exitCode: commands.length === 1 ? 1 : 0,
        stdout: "",
        stderr: "",
      };
    },
    (message) => progress.push(message),
  );
  assert.equal(result.status, "ready");
  assert.deepEqual(commands, [
    "variants-verify",
    "variant-produce",
    "variants-verify",
  ]);
  assert.match(progress.at(-1)!, /independent editorial review/);
  commands.length = 0;
  await ensureNarrativeVariants(
    { narrativeVariants: { enabled: true } },
    async (command) => {
      commands.push(command);
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  );
  assert.deepEqual(commands, ["variants-verify"]);
});

test("partial branch failure and cancelled production never report the triple set ready", async () => {
  const events: string[] = [];
  const partial = await ensureNarrativeVariants(
    { narrativeVariants: { mode: "all" } },
    async (command) => ({
      exitCode: 1,
      stdout: "",
      stderr:
        command === "variant-produce"
          ? "Character rendering failed"
          : "Missing variants",
    }),
    (_message, status) => events.push(status),
  );
  assert.equal(partial.status, "partial");
  assert.match(
    partial.message!,
    /Classic is preserved.*Character rendering failed/,
  );
  assert.deepEqual(events, ["running"]);
  await assert.rejects(
    ensureNarrativeVariants(
      { narrativeVariants: { enabled: true } },
      async () => {
        throw new Error("process_cancelled");
      },
    ),
    /process_cancelled/,
  );
});

test("shared playhead clamps each real media duration while caption comparison preserves timing boundaries", () => {
  const players = [
    { duration: 30, currentTime: 0 },
    { duration: 45, currentTime: 0 },
    { duration: 40, currentTime: 0 },
  ];
  seekNarrativePlayers(players, 12.5);
  assert.deepEqual(
    players.map((p) => p.currentTime),
    [12.5, 12.5, 12.5],
  );
  seekNarrativePlayers(players, 35);
  assert.deepEqual(
    players.map((p) => p.currentTime),
    [30, 35, 35],
  );
  const afterClassicEnd = advanceNarrativePlayhead(35, 2, 1, 45);
  assert.deepEqual(afterClassicEnd, { playhead: 37, ended: false });
  seekNarrativePlayers(players, afterClassicEnd.playhead);
  assert.deepEqual(
    players.map((p) => p.currentTime),
    [30, 37, 37],
  );
  assert.deepEqual(advanceNarrativePlayhead(43, 2, 2, 45), {
    playhead: 45,
    ended: true,
  });
  const classic = parseNarrativeCaptions(
    "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\n<v Narrator>Verified claim.</v>\n\n2\n00:00:03.000 --> 00:00:05.000\nNext evidence.",
  );
  const character = parseNarrativeCaptions(
    "1\n00:00:01,500 --> 00:00:04,000\nRae: What does the evidence show?",
  );
  assert.equal(captionAt(classic, 2), "Verified claim.");
  assert.equal(captionAt(character, 2), "Rae: What does the evidence show?");
  assert.equal(captionAt(classic, 3), "Next evidence.");
  assert.equal(captionAt(classic, 5), "");
  assert.deepEqual(
    parseNarrativeCaptions(
      "NOTE not a cue\n\n00:00:05.000 --> 00:00:01.000\nInvalid",
    ),
    [],
  );
});

test("independent variant approval cannot promote another variant or stale evidence; promotion always uses variant scope", () => {
  const decisions = [
    {
      variantId: "classic" as const,
      reviewer: "Reviewer",
      scope: "variant",
      decision: "approve",
      notes: "Checked",
      evidenceDigest: "current",
    },
  ];
  assert.equal(
    isNarrativeVariantApproved(decisions, "classic", "current"),
    true,
  );
  assert.equal(
    isNarrativeVariantApproved(decisions, "character", "current"),
    false,
  );
  assert.equal(
    isNarrativeVariantApproved(decisions, "classic", "changed"),
    false,
  );
  assert.equal(
    isNarrativeVariantApproved(
      [...decisions, { ...decisions[0], decision: "reject" }],
      "classic",
      "current",
    ),
    false,
  );
  const sceneRejected = [
    ...decisions,
    { ...decisions[0], scope: "scene:opening", decision: "reject" },
  ];
  assert.equal(
    isNarrativeVariantApproved(sceneRejected, "classic", "current"),
    false,
  );
  assert.equal(
    isNarrativeVariantApproved(
      [
        ...sceneRejected,
        { ...decisions[0], scope: "scene:opening", decision: "approve" },
      ],
      "classic",
      "current",
    ),
    true,
  );
  assert.equal(narrativeDecisionScope("approve", "scene:opening"), "variant");
  assert.equal(narrativeDecisionScope("promote", "scene:opening"), "variant");
  assert.equal(
    narrativeDecisionScope("annotate", "scene:opening"),
    "scene:opening",
  );
});

test("narrative artifact grants are exact, project-scoped and survive ordinary Library refresh", async () => {
  const workspace = await mkdtemp(
    path.join(tmpdir(), "a2swe-narrative-grants-"),
  );
  const project = path.join(workspace, "projects", "Customers", "A");
  try {
    for (const relative of [
      "canonical/domain-pack.json",
      "release/variants/character/mp4/story.mp4",
      "review/contact-sheets/story.png",
    ]) {
      await mkdir(path.dirname(path.join(project, relative)), {
        recursive: true,
      });
      await writeFile(
        path.join(project, relative),
        relative.endsWith(".json") ? "{}" : "artifact",
      );
    }
    const service = new ProjectLibraryService(workspace);
    const grant = await service.narrativeFile(
      "Customers/A",
      "review/contact-sheets/story.png",
      "http://localhost/view/token",
    );
    const id = new URL(grant.url).pathname.split("/").at(-2)!;
    assert.equal(
      (await service.resolve(id, "story.png")).absolute,
      await realpath(path.join(project, "review/contact-sheets/story.png")),
    );
    await service.list("Customers/A", "http://localhost/view/token");
    assert.equal(
      (await service.resolve(id, "story.png")).absolute,
      await realpath(path.join(project, "review/contact-sheets/story.png")),
    );
    await assert.rejects(
      service.narrativeFile(
        "Customers/A",
        "canonical/domain-pack.json",
        "http://localhost",
      ),
      /invalid_narrative_artifact/,
    );
    await assert.rejects(
      service.narrativeFile(
        "Customers/A",
        "../B/review/secret.png",
        "http://localhost",
      ),
      /invalid_narrative_artifact/,
    );
    await assert.rejects(
      service.resolve(id, "other.png"),
      /library_file_not_found|ENOENT/,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a malformed narrative index does not hide the preserved Classic Library outputs", async () => {
  const workspace = await mkdtemp(
    path.join(tmpdir(), "a2swe-narrative-partial-"),
  );
  const project = path.join(workspace, "projects", "test");
  try {
    await mkdir(path.join(project, "canonical"), { recursive: true });
    await mkdir(path.join(project, "release", "outputs"), { recursive: true });
    await writeFile(path.join(project, "canonical", "domain-pack.json"), "{}");
    await writeFile(
      path.join(project, "release", "outputs", "classic.html"),
      "<h1>Preserved Classic</h1>",
    );
    await writeFile(
      path.join(project, "release", "variant-parity.json"),
      JSON.stringify({ runId: "invalid" }),
    );
    const library = await new ProjectLibraryService(workspace).list(
      "test",
      "http://localhost/view/token",
    );
    assert.ok(
      library.items.some(
        (item) => item.path === "projects/test/release/outputs/classic.html",
      ),
    );
    assert.ok(
      library.items.some(
        (item) => item.path === "projects/test/release/variant-parity.json",
      ),
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
