import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DesktopBridge } from "../../library/integrations/copilot/desktop.ts";
import { narrativeActionMatches } from "../../apps/desktop/src/narrative-review-model.ts";

async function setup() {
  const workspace = await mkdtemp(
    path.join(tmpdir(), "a2swe-narrative-actions-"),
  );
  for (const id of ["A", "B"]) {
    await mkdir(path.join(workspace, "projects", id, "canonical"), {
      recursive: true,
    });
    await writeFile(
      path.join(workspace, "projects", id, "canonical/domain-pack.json"),
      "{}",
    );
  }
  const spec = JSON.stringify({
    schemaVersion: "1.0.0",
    narrativeVariants: { enabled: false, mode: "classic" },
  });
  await writeFile(
    path.join(workspace, "projects/A/canonical/generation-spec.json"),
    spec,
  );
  const bridge = new DesktopBridge(workspace) as any;
  bridge.ensureMediaReview = async () => ({
    narrativeReview: async (projectId: string) => ({
      projectId,
      runId: null,
      status: "unproduced",
      variants: [],
      decisions: [],
    }),
  });
  return { workspace, bridge, spec };
}

test("explicit one-shot legacy opt-in routes mode=all without migration and exposes only the requested project production state", async () => {
  const { workspace, bridge, spec } = await setup();
  try {
    const calls: any[] = [];
    let finish!: () => void;
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
        started = resolve;
      }),
      completion = new Promise<void>((resolve) => {
        finish = resolve;
      });
    bridge.activeProjectId = "B";
    bridge.runLocalTool = async (...args: unknown[]) => {
      calls.push(args);
      started();
      await completion;
      return { exitCode: 0, stdout: '{"status":"ready"}', stderr: "" };
    };
    const pending = bridge.handle({
      id: "start-A",
      method: "narrative.produce",
      params: { projectId: "A", mode: "all" },
    });
    await running;
    assert.deepEqual(calls[0][2], {
      command: "variant-produce",
      options: { root: "projects/A", "narrative-variants": "all" },
    });
    assert.deepEqual(calls[0][3], { activeProjectId: "A" });
    const a = await bridge.handle({
      id: "read-A",
      method: "narrative.review",
      params: { projectId: "A" },
    });
    const b = await bridge.handle({
      id: "read-B",
      method: "narrative.review",
      params: { projectId: "B" },
    });
    assert.equal(a.production.state, "running");
    assert.equal(a.production.projectId, "A");
    assert.equal(b.production, undefined);
    await assert.rejects(
      bridge.handle({
        id: "duplicate",
        method: "narrative.produce",
        params: { projectId: "A", mode: "all" },
      }),
      /narrative_production_already_active/,
    );
    finish();
    await pending;
    assert.equal(
      (
        await bridge.handle({
          id: "done-A",
          method: "narrative.review",
          params: { projectId: "A" },
        })
      ).production.state,
      "ready",
    );
    assert.equal(
      await readFile(
        path.join(workspace, "projects/A/canonical/generation-spec.json"),
        "utf8",
      ),
      spec,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("branch retry validates inputs, reports partial errors and preserves the existing Classic files and saved defaults", async () => {
  const { workspace, bridge, spec } = await setup();
  try {
    const original = path.join(
      workspace,
      "projects/A/release/outputs/keep.html",
    );
    await mkdir(path.dirname(original), { recursive: true });
    await writeFile(original, "Existing Classic output");
    const calls: any[] = [];
    bridge.runLocalTool = async (...args: unknown[]) => {
      calls.push(args);
      return {
        exitCode: 1,
        stdout: JSON.stringify({
          status: "partial",
          variants: [
            { id: "classic", status: "ready" },
            {
              id: "character",
              status: "failed",
              issue: "Caption timing gate failed",
            },
          ],
        }),
        stderr: "",
      };
    };
    await assert.rejects(
      bridge.handle({
        id: "invalid-mode",
        method: "narrative.produce",
        params: { projectId: "A", mode: "invalid" },
      }),
      /invalid_enum: mode/,
    );
    await assert.rejects(
      bridge.handle({
        id: "invalid-option",
        method: "narrative.produce",
        params: { projectId: "A", force: true },
      }),
      /invalid_narrative_production_option/,
    );
    assert.equal(calls.length, 0);
    await assert.rejects(
      bridge.handle({
        id: "retry",
        method: "narrative.produce",
        params: { projectId: "A", mode: "all", variant: "character" },
      }),
      /character: Caption timing gate failed/,
    );
    assert.deepEqual(calls[0][2].options, {
      root: "projects/A",
      variant: "character",
      "narrative-variants": "all",
    });
    const failed = await bridge.handle({
      id: "read-failed",
      method: "narrative.review",
      params: { projectId: "A" },
    });
    assert.equal(failed.production.state, "failed");
    assert.match(failed.production.error, /Caption timing gate failed/);
    bridge.runLocalTool = async () => ({
      exitCode: 0,
      stdout: '{"status":"partial"}',
      stderr: "",
    });
    await bridge.handle({
      id: "retry-success",
      method: "narrative.produce",
      params: { projectId: "A", mode: "all", variant: "character" },
    });
    assert.equal(
      (
        await bridge.handle({
          id: "read-partial",
          method: "narrative.review",
          params: { projectId: "A" },
        })
      ).production.state,
      "partial",
    );
    assert.equal(await readFile(original, "utf8"), "Existing Classic output");
    assert.equal(
      await readFile(
        path.join(workspace, "projects/A/canonical/generation-spec.json"),
        "utf8",
      ),
      spec,
    );
    bridge.activeProjectId = "A";
    bridge.agentBusy = true;
    await assert.rejects(
      bridge.handle({
        id: "busy-agent",
        method: "narrative.produce",
        params: { projectId: "A", mode: "all" },
      }),
      /agent_turn_active/,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("an action response after switching projects or disposing the view cannot update the current review", async () => {
  let currentProject = "A",
    epoch = 1;
  const token = { projectId: "A", epoch };
  const updates: string[] = [];
  let finish!: (value: string) => void;
  const response = new Promise<string>((resolve) => {
    finish = resolve;
  }).then((value) => {
    if (narrativeActionMatches(token, currentProject, epoch))
      updates.push(value);
  });
  currentProject = "B";
  ++epoch;
  finish("Old project render finished");
  await response;
  assert.deepEqual(updates, []);
  assert.equal(
    narrativeActionMatches({ projectId: "B", epoch }, currentProject, epoch),
    true,
  );
  ++epoch;
  assert.equal(
    narrativeActionMatches(
      { projectId: "B", epoch: epoch - 1 },
      currentProject,
      epoch,
    ),
    false,
  );
});
