import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { digest, sha256File } from "../../packages/core/src/canonical.ts";
import { readNativeProductionRuns } from "../../library/integrations/copilot/native-production-library.ts";
import { MediaReviewService } from "../../library/integrations/copilot/media-review.ts";

test("Library and scoped Media/Studio discover only complete hash-bound native primaries, captions and receipts", async () => {
  const workspace = await mkdtemp(
    path.join(tmpdir(), "a2swe-native-inventory-"),
  );
  const id = "Clients/A",
    root = path.join(workspace, "projects", id),
    run = "a".repeat(64),
    prefix = `qc/native-production/${run.slice(0, 20)}/`;
  const service = new MediaReviewService(workspace);
  const put = async (relative: string, body: string | Buffer) => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
    return file;
  };
  try {
    const domain = { company: { name: "Synthetic inventory fixture" } },
      domainDigest = digest(domain),
      content = {
        title: "Scoped native review",
        domainDigest,
        sections: [{ title: "Original source", body: "Synthetic test only" }],
      };
    await put("canonical/domain-pack.json", JSON.stringify(domain));
    await put("canonical/content-ir.json", JSON.stringify(content));
    const records = [];
    const outputs: Record<string, string> = {
      "presentation.pptx": "Synthetic package receipt fixture",
      "document.docx": "Synthetic editable document receipt fixture",
      "document.pdf": "%PDF synthetic receipt fixture",
      "index.html": "<!doctype html><title>Native review</title>",
      "deck.json": JSON.stringify({
        type: "AdaptiveDeck",
        slides: [{ title: "Original source", body: [] }],
      }),
      "poster.png": "Synthetic poster PNG receipt fixture",
      "poster.jpg": "Synthetic poster JPEG receipt fixture",
      "movie.mp4": "Synthetic movie inventory receipt fixture",
      "captions.vtt":
        "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nMeasured fixture cue\n",
      "caption-cues.json": "[]",
      "video-acceptance.json": JSON.stringify({
        passed: true,
        fullDecode: true,
        cueCount: 1,
      }),
      "audio/raw.wav.json": JSON.stringify({
        engine: "synthetic-fixture-only",
      }),
      "audio/normalization-receipt.json": "{}",
      "pages/001.png": "Synthetic page preview receipt fixture",
      "source/content-ir.json": JSON.stringify(content),
      "source/domain-pack.json": JSON.stringify(domain),
    };
    for (const [relative, body] of Object.entries(outputs)) {
      const file = await put(prefix + relative, body);
      records.push({
        path: relative,
        sha256: await sha256File(file),
        bytes: Buffer.byteLength(body),
      });
    }
    const manifest = {
      schemaVersion: "1.0.0",
      engine: "a2swe-native-windows-1",
      projectId: id,
      runId: run,
      contentDigest: digest(content),
      domainDigest,
      certifiedRelease: false,
      promoted: false,
      files: records,
    };
    await put(prefix + "manifest.json", JSON.stringify(manifest));
    await put("qc/native-production/.stage/movie.mp4", "Hidden partial");
    await put(prefix + "frames/private-debug.mp4", "Internal sample");
    await put(
      "qc/native-production/" + "b".repeat(20) + "/movie.mp4",
      "Incomplete output",
    );
    await put(
      "qc/native-production/" + "c".repeat(20) + "/manifest.json",
      JSON.stringify({
        ...manifest,
        projectId: "Clients/B",
        runId: "c".repeat(64),
      }),
    );
    await mkdir(path.join(workspace, "projects/Clients/B/canonical"), {
      recursive: true,
    });
    await writeFile(
      path.join(workspace, "projects/Clients/B/canonical/domain-pack.json"),
      "{}",
    );
    (service as any).walkFiles = async () => {
      throw new Error("broad native walk forbidden");
    };
    const runs = await readNativeProductionRuns(workspace, id);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].current, true);
    const library = await service.projectLibrary(id),
      native = library.items.filter((item) =>
        item.tags?.includes("Native production"),
      );
    assert.equal(native.length, 14);
    assert.equal(
      native.find((item) => item.format === "adaptiveDeck")?.slides?.length,
      1,
    );
    const presentation = native.find((item) => item.format === "pptx")!;
    assert.equal(presentation.previewPages?.length, 1);
    assert.equal((await fetch(presentation.previewUrl!)).status, 200);
    const media = (await service.list(id)).items;
    assert.equal(media.filter((item) => item.kind === "video").length, 1);
    assert.ok(
      media.some(
        (item) =>
          item.kind === "video" &&
          item.hasSubtitles &&
          item.title.includes("Native"),
      ),
    );
    assert.ok(
      media.every(
        (item) =>
          item.path.startsWith("projects/" + id + "/") &&
          !/\.stage|frames|private-debug/.test(item.path),
      ),
    );
    assert.equal((await service.list("Clients/B")).items.length, 0);
    const movie = native.find((item) => item.format === "video")!;
    const opened = await service.open({ projectId: id, path: movie.path });
    assert.ok(opened.state.tracks.subtitleCues!.length > 0);
    assert.ok(
      opened.state.qc.receipts.some((item) => item.kind === "video-acceptance"),
    );
    const original = await readFile(path.join(root, prefix + "movie.mp4"));
    await put(prefix + "movie.mp4", "Changed bytes");
    assert.equal((await readNativeProductionRuns(workspace, id)).length, 0);
    await put(prefix + "movie.mp4", original);
    await rm(path.join(root, prefix + "movie.mp4"));
    await symlink(
      path.join(workspace, "projects/Clients/B/canonical/domain-pack.json"),
      path.join(root, prefix + "movie.mp4"),
      process.platform === "win32" ? "file" : "file",
    );
    assert.equal((await readNativeProductionRuns(workspace, id)).length, 0);
  } finally {
    await service.close();
    await rm(workspace, { recursive: true, force: true });
  }
});
