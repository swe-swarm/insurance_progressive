import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import https from "node:https";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import sharp from "sharp";
import {
  intake,
  guardedFetch,
} from "../../library/integrations/copilot/helpers.ts";
import {
  intakeVideoReference,
  readProjectVideoContexts,
  parseVideoCaptions,
} from "../../library/integrations/copilot/video-context.ts";
import { MediaReviewService } from "../../library/integrations/copilot/media-review.ts";
import {
  saveDesignReview,
  readDesignReview,
} from "../../library/integrations/copilot/video-design-review.ts";

async function fixture() {
  const workspace = await mkdtemp(path.join(tmpdir(), "a2swe-video-context-"));
  for (const id of ["A", "B"]) {
    await mkdir(path.join(workspace, "projects", id, "canonical"), {
      recursive: true,
    });
    await writeFile(
      path.join(workspace, "projects", id, "canonical/domain-pack.json"),
      "{}",
    );
  }
  return { workspace, project: path.join(workspace, "projects/A") };
}

test("video references persist explicit scope and authored captions without inventing footage, actor identity or canonical facts", async () => {
  const { workspace, project } = await fixture();
  const service = new MediaReviewService(workspace);
  try {
    await writeFile(
      path.join(project, "authorized.vtt"),
      "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nAn agent reviews the draft.\n",
    );
    const context = await intakeVideoReference(
      workspace,
      "A",
      {
        title: "A reference <script>not executable</script>",
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        publisher: "Synthetic publisher",
        metadataUrl: "https://www.youtube.com/oembed",
      },
      { enabled: false, captionsPath: "projects/A/authorized.vtt" },
    );
    assert.equal(context.source.kind, "youtube-reference");
    assert.equal(context.frames.length, 0);
    assert.equal(context.coverage.status, "reference-only");
    assert.equal(context.coverage.captionCueCount, 1);
    assert.equal(context.interpretation.identityAndVoiceInference, false);
    assert.equal(context.observedRoleMentions[0].origin, "authored-caption");
    assert.match(
      context.artifacts.manifest,
      /^intake\/video-context\/[a-f0-9]{64}\/context.json$/,
    );
    assert.equal(
      await readFile(path.join(project, "canonical/domain-pack.json"), "utf8"),
      "{}",
    );
    assert.ok(
      !(
        await readFile(path.join(project, context.artifacts.card), "utf8")
      ).includes("<script>"),
    );
    const response = await service.videoContexts("A");
    assert.equal(response.contexts.length, 1);
    assert.ok(response.contexts[0].cardUrl?.startsWith("http://127.0.0.1:"));
    assert.equal((await service.videoContexts("B")).contexts.length, 0);
    const review = await saveDesignReview(workspace, "A", context.contextId, {
      reviewer: "Synthetic test reviewer",
      appearance: "Reference card only; no footage inspected.",
      tone: "",
      roles: "",
      frameSha256: null,
    });
    assert.equal(
      (await readDesignReview(project, context))?.manifestSha256,
      review.manifestSha256,
    );
    await assert.rejects(
      saveDesignReview(workspace, "B", context.contextId, {
        reviewer: "Test",
        appearance: "Wrong project",
        tone: "",
        roles: "",
      }),
      /no longer exists in this project/,
    );
    await assert.rejects(
      saveDesignReview(workspace, "A", context.contextId, {
        reviewer: "Test",
        appearance: "Unrelated frame",
        tone: "",
        roles: "",
        frameSha256: "a".repeat(64),
      }),
      /outside this video context/,
    );
    // A context refresh invalidates a review bound to its earlier manifest bytes.
    const manifestFile = path.join(project, context.artifacts.manifest);
    const originalManifest = await readFile(manifestFile, "utf8");
    await writeFile(manifestFile, originalManifest + "\n");
    assert.equal(await readDesignReview(project, context), undefined);
    await writeFile(manifestFile, originalManifest);
    assert.ok(
      (await service.projectLibrary("A")).items.some(
        (item) =>
          item.path.endsWith("/card.html") &&
          item.tags?.includes("Video context"),
      ),
    );
  } finally {
    await service.close();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("local permission gates, unsafe sources, cross-project files, output junctions and malformed optional metadata stay scoped", async () => {
  const { workspace, project } = await fixture();
  try {
    await writeFile(
      path.join(project, "local.mp4"),
      "Not decoded because permission is reference-only",
    );
    const receipt = await intake(workspace, {
      projectId: "A",
      input: "projects/A/local.mp4",
      rights: { basis: "user-provided", usage: "reference-only" },
    });
    assert.ok("coverage" in receipt.receipt);
    assert.equal(receipt.receipt.coverage.status, "reference-only");
    assert.equal(receipt.receipt.coverage.frameCount, 0);
    const referenceContext = (await readProjectVideoContexts(workspace, "A"))
      .contexts[0];
    await symlink(
      path.join(workspace, "projects/B"),
      path.join(project, "agent"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(
      saveDesignReview(workspace, "A", referenceContext.contextId, {
        reviewer: "Test",
        appearance: "Unsafe notes destination",
        tone: "",
        roles: "",
      }),
      /video_review_outside_project/,
    );
    assert.equal(
      existsSync(
        path.join(workspace, "projects/B/research/video-context-notes"),
      ),
      false,
    );
    await rm(path.join(project, "agent"), { force: true, recursive: true });
    await writeFile(
      path.join(workspace, "projects/B/other.mp4"),
      "Other project source",
    );
    await assert.rejects(
      intake(workspace, { projectId: "A", input: "projects/B/other.mp4" }),
      /outside_selected_project/,
    );
    await assert.rejects(
      intake(workspace, {
        projectId: "A",
        input: "projects/A/local.mp4",
        rights: { basis: "public-reference", usage: "reusable-owned" },
      }),
      /not_a_reuse_license/,
    );
    await assert.rejects(
      guardedFetch("https://127.0.0.1/private.mp4", 0, "video"),
      /private_or_unresolvable_host/,
    );
    await assert.rejects(
      guardedFetch("http://example.com/video.mp4", 0, "video"),
      /requires_https/,
    );
    await assert.rejects(
      guardedFetch("https://user:password@example.com/video.mp4", 0, "video"),
      /credentials/,
    );
    await assert.rejects(
      intakeVideoReference(
        workspace,
        "A",
        {
          title: "Reference",
          url: "https://www.youtube.com/watch?v=abcdefghijk",
        },
        { maxFrames: 1000 },
      ),
      /sample_limits/,
    );
    const empty = path.join(project, "intake/video-context", "f".repeat(64));
    await mkdir(empty, { recursive: true });
    assert.equal(
      (await readProjectVideoContexts(workspace, "A")).contexts.length,
      1,
    );
    await rm(path.join(project, "intake"), { recursive: true, force: true });
    await symlink(
      path.join(workspace, "projects/B"),
      path.join(project, "intake"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(
      intake(workspace, {
        projectId: "A",
        input: "projects/A/local.mp4",
        rights: { basis: "user-provided", usage: "reference-only" },
      }),
      /symlink_rejected/,
    );
    assert.equal(
      existsSync(path.join(workspace, "projects/B/video-context")),
      false,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

const localCli =
  process.env.A2SWE_YUMLOG_CLI ||
  path.join(
    process.env.LOCALAPPDATA || "",
    "DarbotLabs/Yumlog/0.5.0/Yumlog.Native.Cli/Yumlog.Native.Cli.exe",
  );
test(
  "real normal intake decodes an original synthetic film, verifies Yumlog receipts, reads WinRT OCR and exposes project context cards",
  {
    skip:
      process.env.A2SWE_TEST_YUMLOG !== "1" ||
      process.platform !== "win32" ||
      !existsSync(localCli),
  },
  async (t) => {
    const { workspace, project } = await fixture();
    const service = new MediaReviewService(workspace);
    try {
      const image = path.join(project, "original.png"),
        movie = path.join(project, "original.mp4");
      await sharp(
        Buffer.from(
          '<svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg"><rect width="1280" height="720" fill="white"/><rect width="1280" height="180" fill="#1468bc"/><text x="70" y="115" font-family="Arial" font-size="68" fill="white">NORTHSTAR CLAIMS</text><text x="70" y="330" font-family="Arial" font-size="58" fill="#142040">An agent reviews the draft.</text><text x="70" y="480" font-family="Arial" font-size="40">Original synthetic research fixture</text></svg>',
        ),
      )
        .png()
        .toFile(image);
      const created = spawnSync(
        process.env.FFMPEG_PATH || "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-loop",
          "1",
          "-i",
          image,
          "-t",
          "3",
          "-r",
          "30",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          movie,
        ],
        { windowsHide: true, encoding: "utf8", timeout: 30000 },
      );
      assert.equal(created.status, 0, created.stderr);
      const receipt = await intake(workspace, {
        projectId: "A",
        input: "projects/A/original.mp4",
        name: "Synthetic original reference",
        videoAnalysis: { maxFrames: 3, sampleEverySeconds: 2 },
        rights: {
          basis: "user-provided",
          usage: "analysis-only",
          note: "Original synthetic test video; no real actor or voice.",
        },
      });
      assert.ok("coverage" in receipt.receipt);
      assert.equal(receipt.receipt.type, "video-context");
      assert.equal(
        receipt.receipt.coverage.status,
        "analyzed",
        JSON.stringify(receipt.receipt.coverage),
      );
      const result = await service.videoContexts("A"),
        context = result.contexts[0];
      assert.equal(context.frames.length, 3);
      assert.equal(context.coverage.ocrFrameCount, 3);
      assert.ok(
        context.frames.every(
          (frame) => frame.yumlog.verified && frame.previewUrl,
        ),
      );
      assert.ok(
        context.frames.some((frame) => /NORTHSTAR/i.test(frame.ocr.text)),
      );
      assert.ok(context.frames.every((frame) => frame.palette.length > 0));
      assert.equal(
        context.interpretation.motion,
        "sampled-pixel-differences-only",
      );
      assert.equal(context.interpretation.actors, "review-required");
      assert.equal(context.rights.usage, "analysis-only");
      const media = await fetch(context.frames[0].previewUrl!);
      assert.equal(media.status, 200);
      assert.equal(media.headers.get("content-type"), "image/png");
      assert.equal((await service.videoContexts("B")).contexts.length, 0);
      // The transport fixture supplies original media bytes; actual probing,
      // decoding, Yumlog receipt generation, OCR and project serving still run.
      const filmBytes = await readFile(movie),
        imageBytes = await readFile(image),
        requests: string[] = [];
      t.mock.method(https, "request", ((
        url: URL,
        options: Record<string, unknown>,
        callback: (response: unknown) => void,
      ) => {
        requests.push(url.href);
        assert.equal(
          typeof options.lookup,
          "function",
          "production guarded DNS lookup must remain configured",
        );
        const request = new EventEmitter() as EventEmitter & {
          end: () => void;
          destroy: (error: Error) => void;
        };
        request.destroy = (error) => request.emit("error", error);
        request.end = () =>
          queueMicrotask(() => {
            const thumbnail = url.hostname === "i.ytimg.com";
            const response = Object.assign(new PassThrough(), {
              statusCode: 200,
              headers: {
                "content-type": thumbnail ? "image/png" : "video/mp4",
              },
            });
            callback(response);
            response.end(thumbnail ? imageBytes : filmBytes);
          });
        return request;
      }) as typeof https.request);
      const publicReceipt = await intake(workspace, {
        projectId: "A",
        input: "https://media.example.org/original.mp4",
        videoAnalysis: { maxFrames: 2, sampleEverySeconds: 2 },
      });
      assert.ok("coverage" in publicReceipt.receipt);
      assert.equal(publicReceipt.receipt.coverage.status, "analyzed");
      const publicContext = (
        await readProjectVideoContexts(workspace, "A")
      ).contexts.find((value) => value.source.kind === "public-video")!;
      assert.equal(
        publicContext.source.url,
        "https://media.example.org/original.mp4",
      );
      assert.equal(publicContext.rights.usage, "analysis-only");
      assert.ok(
        publicContext.frames.every(
          (frame) => frame.yumlog.verified && frame.ocr.available,
        ),
      );
      const thumbnail = await intakeVideoReference(workspace, "A", {
        title: "Original synthetic thumbnail",
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
      });
      assert.equal(thumbnail.coverage.status, "partial");
      assert.equal(thumbnail.frames.length, 0);
      assert.equal(thumbnail.thumbnail?.origin, "provider-thumbnail");
      assert.equal(thumbnail.thumbnail?.yumlog.verified, true);
      assert.match(thumbnail.thumbnail?.ocr.text || "", /NORTHSTAR/i);
      assert.equal(
        "timestampSeconds" in thumbnail.thumbnail!,
        false,
        "a provider thumbnail must not masquerade as video frame zero",
      );
      assert.deepEqual(requests, [
        "https://media.example.org/original.mp4",
        "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
      ]);
    } finally {
      await service.close();
      await rm(workspace, { recursive: true, force: true });
    }
  },
);

test("caption parser retains timed authored text and bounds input", () => {
  assert.deepEqual(
    parseVideoCaptions(
      "WEBVTT\n\n00:00:01.500 --> 00:00:02.250\nA supplied cue.\n",
    ),
    [{ startSeconds: 1.5, endSeconds: 2.25, text: "A supplied cue." }],
  );
  assert.throws(
    () => parseVideoCaptions("x".repeat(2 * 1024 * 1024 + 1)),
    /too_large/,
  );
});
