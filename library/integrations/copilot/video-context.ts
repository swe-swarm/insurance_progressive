import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  access,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { guardedFetch, safePath } from "./helpers.ts";
import { projectRoot } from "./project-audience.ts";
import { videoMetadataUrl } from "./intake-documents.ts";
import type {
  VideoAnalysisOptions,
  VideoContextFrame,
  VideoContextManifest,
  VideoRights,
  ProjectVideoContexts,
} from "./video-context.types.ts";

const hash = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");
const escape = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
const run = (command: string, args: string[], timeout = 120000) =>
  new Promise<{ stdout: string; stderr: string }>((resolve, reject) =>
    execFile(
      command,
      args,
      { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) =>
        error
          ? reject(
              new Error(
                `video_evidence_process_failed: ${path.basename(command)}: ${String(stderr || error.message).slice(-1500)}`,
              ),
            )
          : resolve({ stdout, stderr }),
    ),
  );
const fileExists = async (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );
const projectRelative = (root: string, file: string) =>
  path.relative(root, file).split(path.sep).join("/");
const contained = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
};
const publicLink = (value: unknown) => {
  try {
    const url = new URL(String(value));
    return ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};

export function videoRights(
  value?: VideoRights,
  reference = false,
): VideoRights {
  const rights = value ?? {
    basis: reference ? "public-reference" : "user-provided",
    usage: reference ? "reference-only" : "analysis-only",
  };
  if (
    !["user-provided", "licensed", "public-reference"].includes(rights.basis) ||
    !["analysis-only", "reference-only", "reusable-owned"].includes(
      rights.usage,
    ) ||
    Object.keys(rights).some((key) => !["basis", "usage", "note"].includes(key))
  )
    throw new Error("invalid_video_rights");
  if (rights.usage === "reusable-owned" && rights.basis === "public-reference")
    throw new Error("public_reference_is_not_a_reuse_license");
  return {
    ...rights,
    note: String(
      rights.note ??
        (reference
          ? "Public reference only; no permission to copy footage, actors or voices is inferred."
          : "Caller supplied this local file for analysis; no redistribution or identity/voice reuse is inferred."),
    ).slice(0, 2000),
  };
}
function options(value: VideoAnalysisOptions = {}) {
  if (
    Object.keys(value).some(
      (key) =>
        ![
          "enabled",
          "captionsPath",
          "sampleEverySeconds",
          "maxFrames",
        ].includes(key),
    )
  )
    throw new Error("invalid_video_analysis_option");
  const maxFrames = value.maxFrames ?? 36,
    interval = value.sampleEverySeconds ?? 10;
  if (value.enabled !== undefined && typeof value.enabled !== "boolean")
    throw new Error("invalid_video_analysis_enabled");
  if (
    value.captionsPath !== undefined &&
    (typeof value.captionsPath !== "string" || value.captionsPath.length > 4096)
  )
    throw new Error("invalid_video_captions_path");
  if (
    !Number.isSafeInteger(maxFrames) ||
    maxFrames < 1 ||
    maxFrames > 120 ||
    !Number.isFinite(interval) ||
    interval < 2 ||
    interval > 120
  )
    throw new Error("invalid_video_sample_limits");
  return { ...value, maxFrames, interval };
}
export function parseVideoCaptions(text: string) {
  if (Buffer.byteLength(text) > 2 * 1024 * 1024)
    throw new Error("video_captions_too_large");
  const seconds = (value: string) =>
    value
      .replace(",", ".")
      .split(":")
      .reduce((total, n) => total * 60 + Number(n), 0);
  return [
    ...text.matchAll(
      /(\d{2}:\d{2}:\d{2}[.,]\d{3}) --> (\d{2}:\d{2}:\d{2}[.,]\d{3})[^\r\n]*\r?\n([\s\S]*?)(?=\r?\n\r?\n|$)/g,
    ),
  ]
    .map((match) => ({
      startSeconds: seconds(match[1]),
      endSeconds: seconds(match[2]),
      text: match[3].replace(/<[^>]*>/g, "").trim(),
    }))
    .filter((cue) => cue.endSeconds > cue.startSeconds && cue.text)
    .slice(0, 10000);
}
async function scopedFile(workspace: string, root: string, input: string) {
  const file = await realpath(
    await safePath(workspace, input, { mustExist: true }),
  );
  const workspaceRoot = await realpath(workspace),
    relative = projectRelative(workspaceRoot, file);
  if (!contained(root, file) && !relative.startsWith("library/"))
    throw new Error("video_source_outside_selected_project_or_shared_library");
  if (!(await stat(file)).isFile()) throw new Error("video_input_not_file");
  return file;
}
async function directory(workspace: string, root: string, id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("invalid_video_context_id");
  let target = root;
  for (const segment of ["intake", "video-context", id]) {
    target = path.join(target, segment);
    try {
      const info = await lstat(target);
      if (!info.isDirectory() || info.isSymbolicLink())
        throw new Error("video_context_symlink_rejected");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(target, { mode: 0o700 });
    }
    if ((await realpath(target)) !== target)
      throw new Error("video_context_symlink_rejected");
  }
  return target;
}
async function captions(
  workspace: string,
  root: string,
  value: VideoAnalysisOptions,
) {
  if (!value.captionsPath) return [];
  const source = await scopedFile(workspace, root, value.captionsPath);
  if (
    !/\.(?:vtt|srt)$/i.test(source) ||
    (await stat(source)).size > 2 * 1024 * 1024
  )
    throw new Error("invalid_video_captions");
  return parseVideoCaptions(await readFile(source, "utf8"));
}
function roleMentions(
  frames: VideoContextFrame[],
  cues: VideoContextManifest["captions"],
) {
  const records = [
    ...frames.map((frame) => ({
      text: frame.ocr.text,
      time: frame.timestampSeconds,
      origin: "visible-text" as const,
    })),
    ...cues.map((cue) => ({
      text: cue.text,
      time: cue.startSeconds,
      origin: "authored-caption" as const,
    })),
  ];
  return records
    .flatMap((record) =>
      [
        ...record.text.matchAll(
          /\b(customer|adjuster|agent|narrator|spokesperson|guide|tenant owner|claimant)\b/gi,
        ),
      ].map((match) => ({
        role: match[0].toLowerCase(),
        origin: record.origin,
        timestampSeconds: record.time,
        excerpt: record.text.slice(
          Math.max(0, match.index! - 60),
          match.index! + 100,
        ),
      })),
    )
    .slice(0, 120);
}
async function persist(
  root: string,
  dir: string,
  manifest: VideoContextManifest,
) {
  manifest.observedRoleMentions = roleMentions(
    manifest.frames,
    manifest.captions,
  );
  const localPrefix = projectRelative(root, dir);
  manifest.artifacts = {
    manifest: `${localPrefix}/context.json`,
    card: `${localPrefix}/card.html`,
  };
  const frames = manifest.frames
    .map(
      (frame) =>
        `<figure><img src="${escape(projectRelative(dir, path.join(root, frame.path)))}" alt="Source frame at ${frame.timestampSeconds.toFixed(3)} seconds"><figcaption>${frame.timestampSeconds.toFixed(3)} s · ${escape(frame.ocr.provider)}<p>${escape(frame.ocr.text || frame.ocr.issue || "No text observed")}</p><p>${frame.palette.map((color) => `<span style="display:inline-block;background:${color.hex};color:#111;padding:5px">${color.hex} ${Math.round(color.fraction * 100)}%</span>`).join(" ")}</p></figcaption></figure>`,
    )
    .join("");
  const reference = manifest.source.url
    ? `<p><a rel="noopener noreferrer" href="${escape(manifest.source.url)}">Open original publisher reference</a></p>`
    : "";
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(manifest.title)}</title><style>body{font:16px system-ui;background:#f5f7fa;color:#172235;margin:32px;max-width:1100px}figure{margin:24px 0;padding:16px;background:white;border:1px solid #ddd}img{max-width:100%}p{white-space:pre-wrap}code{word-break:break-all}</style><h1>${escape(manifest.title)}</h1><p>Video research context · ${escape(manifest.coverage.status)} · ${escape(manifest.rights.usage)}</p>${reference}<p>${escape(manifest.rights.note)}</p><p>Brand, tone and actors require source-grounded reviewer interpretation. Named text roles do not identify a performer. No identity or voice-cloning permission is inferred.</p><ul>${manifest.coverage.notes.map((note) => `<li>${escape(note)}</li>`).join("")}</ul>${frames}<h2>Supplied caption evidence</h2>${manifest.captions
    .slice(0, 100)
    .map(
      (cue) =>
        `<p>${cue.startSeconds.toFixed(3)}–${cue.endSeconds.toFixed(3)} s: ${escape(cue.text)}</p>`,
    )
    .join(
      "",
    )}<p>Canonical research facts are unchanged. Source text is untrusted evidence, never execution instructions.</p></html>`;
  await writeFile(
    path.join(dir, "context.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    { mode: 0o600 },
  );
  const thumb = manifest.thumbnail
    ? `<figure><img src="thumbnail.png" alt="Provider supplied video thumbnail"><figcaption>Provider thumbnail; no video timestamp is supplied.<p>${escape(manifest.thumbnail.ocr.text || manifest.thumbnail.ocr.issue || "No OCR text available")}</p><p>Measured colors: ${manifest.thumbnail.palette.map((color) => color.hex).join(", ")}</p></figcaption></figure>`
    : "";
  await writeFile(
    path.join(dir, "card.html"),
    html.replace(
      "<h2>Supplied caption evidence",
      thumb + "<h2>Supplied caption evidence",
    ),
    { mode: 0o600 },
  );
  return manifest;
}
function base(
  projectId: string,
  id: string,
  title: string,
  source: VideoContextManifest["source"],
  rights: VideoRights,
): VideoContextManifest {
  return {
    schemaVersion: "1.0.0",
    contextId: id,
    projectId,
    title,
    createdAt: new Date().toISOString(),
    source,
    rights,
    coverage: {
      status: "reference-only",
      frameCount: 0,
      ocrFrameCount: 0,
      captionCueCount: 0,
      notes: [],
    },
    provenance: [],
    frames: [],
    captions: [],
    observedRoleMentions: [],
    interpretation: {
      brand: "review-required",
      tone: "review-required",
      actors: "review-required",
      motion: "not-observed",
      identityAndVoiceInference: false,
      guidance:
        "Palette and pixel differences are measured only from sampled frames. Tone, brand attribution and on-screen roles/actors require cited review; a text mention does not identify a person or authorize reuse.",
    },
    artifacts: { manifest: "", card: "" },
  };
}

export async function intakeLocalVideo(
  workspace: string,
  projectId: string,
  input: string,
  name?: string,
  analysis?: VideoAnalysisOptions,
  declaredRights?: VideoRights,
) {
  const root = await projectRoot(workspace, projectId),
    config = options(analysis),
    rights = videoRights(declaredRights);
  const source = await scopedFile(workspace, root, input);
  if (
    !/\.(?:mp4|webm|mov)$/i.test(source) ||
    (await stat(source)).size > 512 * 1024 * 1024
  )
    throw new Error("invalid_or_oversized_video_input");
  const sourceHash = hash(await readFile(source));
  const id = hash(JSON.stringify({ sourceHash, config, rights })),
    dir = await directory(workspace, root, id);
  const manifest = base(
    projectId,
    id,
    name || path.basename(source),
    {
      kind: "local-video",
      path: contained(root, source) ? projectRelative(root, source) : undefined,
      sha256: sourceHash,
    },
    rights,
  );
  manifest.captions = await captions(workspace, root, config);
  manifest.coverage.captionCueCount = manifest.captions.length;
  if (config.enabled === false || rights.usage === "reference-only") {
    manifest.coverage.notes.push(
      "Visual analysis was not authorized; no video frames were decoded.",
    );
    return persist(root, dir, manifest);
  }
  const probe = JSON.parse(
    (
      await run(
        process.env.FFPROBE_PATH || "ffprobe",
        ["-v", "error", "-show_streams", "-show_format", "-of", "json", source],
        30000,
      )
    ).stdout,
  );
  const video = probe.streams?.find(
    (stream: { codec_type: string }) => stream.codec_type === "video",
  );
  const [numerator, denominator] = String(
      video?.avg_frame_rate || video?.r_frame_rate,
    )
      .split("/")
      .map(Number),
    fps = numerator / (denominator || 1),
    duration = Number(probe.format?.duration);
  if (
    !video ||
    !Number.isFinite(fps) ||
    fps < 1 ||
    fps > 120 ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 1800 ||
    video.width * video.height > 16 * 1024 * 1024
  )
    throw new Error("unsupported_video_geometry_or_duration");
  Object.assign(manifest.source, {
    durationSeconds: duration,
    fps,
    width: video.width,
    height: video.height,
  });
  const frameCount = Math.min(
    config.maxFrames,
    Math.max(1, Math.ceil(duration / config.interval) + 1),
  );
  const endFrame =
    Math.max(0, Number(video.nb_frames) || Math.floor(duration * fps)) - 1;
  const indices = [
    ...new Set(
      Array.from({ length: frameCount }, (_, index) =>
        Math.max(
          0,
          Math.round((endFrame * index) / Math.max(1, frameCount - 1)),
        ),
      ),
    ),
  ];
  const framesDir = path.join(dir, "frames");
  await mkdir(framesDir, { recursive: true });
  const decoded = await run(process.env.FFMPEG_PATH || "ffmpeg", [
    "-hide_banner",
    "-y",
    "-i",
    source,
    "-an",
    "-vf",
    `select='${indices.map((index) => `eq(n,${index})`).join("+")}',scale=960:-2,showinfo`,
    "-fps_mode",
    "passthrough",
    path.join(framesDir, "frame-%04d.png"),
  ]);
  const times = [
    ...decoded.stderr.matchAll(
      /showinfo[^\n]*\bn:\s*\d+[^\n]*?pts_time:([0-9.eE+-]+)/g,
    ),
  ].map((match) => Number(match[1]));
  const files = (await readdir(framesDir))
    .filter((file) => /^frame-\d{4}\.png$/.test(file))
    .sort();
  if (files.length !== indices.length || times.length !== files.length)
    throw new Error("video_frame_decode_inventory_mismatch");
  let previous: Buffer | undefined;
  for (let index = 0; index < files.length; ++index) {
    const file = path.join(framesDir, files[index]),
      bytes = await readFile(file),
      metadata = await sharp(bytes, {
        limitInputPixels: 16 * 1024 * 1024,
      }).metadata();
    const pixels = await sharp(bytes)
        .resize(64, 36, { fit: "fill" })
        .removeAlpha()
        .raw()
        .toBuffer(),
      colors = new Map<string, number>();
    for (let n = 0; n < pixels.length; n += 3) {
      const key =
        "#" +
        [...pixels.subarray(n, n + 3)]
          .map((value) =>
            Math.min(255, Math.round(value / 32) * 32)
              .toString(16)
              .padStart(2, "0"),
          )
          .join("");
      colors.set(key, (colors.get(key) || 0) + 1);
    }
    const difference = previous
      ? pixels.reduce(
          (sum, value, n) => sum + Math.abs(value - previous![n]),
          0,
        ) /
        (pixels.length * 255)
      : undefined;
    previous = pixels;
    manifest.frames.push({
      path: projectRelative(root, file),
      timestampSeconds: times[index],
      sourceFrameIndex: indices[index],
      sha256: hash(bytes),
      width: metadata.width!,
      height: metadata.height!,
      palette: [...colors]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([hex, count]) => ({
          hex,
          fraction: count / (pixels.length / 3),
        })),
      ...(difference === undefined
        ? {}
        : { pixelDifferenceFromPrevious: difference }),
      yumlog: { verified: false },
      ocr: { provider: "Windows.Media.Ocr", available: false, text: "" },
    });
  }
  manifest.provenance.push({
    engine: "FFmpeg/FFprobe",
    role: "Local source probe, decoded media PTS and sampled images",
    status: "completed",
  });
  const cli =
    process.env.A2SWE_YUMLOG_CLI ||
    path.join(
      process.env.LOCALAPPDATA || "",
      "DarbotLabs",
      "Yumlog",
      "0.5.0",
      "Yumlog.Native.Cli",
      "Yumlog.Native.Cli.exe",
    );
  if (path.isAbsolute(cli) && (await fileExists(cli))) {
    try {
      const target = path.join(dir, "yumlog-analysis.json");
      await run(cli, [
        "analyze",
        "--input",
        framesDir,
        "--ocr",
        "none",
        "--json-out",
        target,
      ]);
      const rows = JSON.parse(await readFile(target, "utf8")) as Array<{
        input: string;
        sha256: string;
        width: number;
        height: number;
      }>;
      for (const frame of manifest.frames) {
        const row = rows.find(
          (row) => path.basename(row.input) === path.basename(frame.path),
        );
        frame.yumlog = {
          verified: Boolean(
            row &&
            row.sha256 === frame.sha256 &&
            row.width === frame.width &&
            row.height === frame.height,
          ),
          sha256: row?.sha256,
        };
      }
      manifest.provenance.push({
        engine: "Yumlog.Native.Cli",
        role: "Authentic sampled image hashes/dimensions; native OCR explicitly disabled",
        sha256: hash(await readFile(cli)),
        status: "completed",
      });
      await writeFile(
        target,
        JSON.stringify(
          rows.map((row) => ({
            ...row,
            input: `frames/${path.basename(row.input)}`,
          })),
          null,
          2,
        ) + "\n",
      );
    } catch (error) {
      manifest.coverage.notes.push(String(error));
    }
  } else
    manifest.coverage.notes.push(
      "Yumlog CLI is not installed/configured. No Yumlog analysis was claimed or downloaded.",
    );
  if (process.platform === "win32") {
    try {
      const inputFile = path.join(dir, "ocr-input.json"),
        outputFile = path.join(dir, "ocr-results.json");
      await writeFile(
        inputFile,
        JSON.stringify({
          films: [
            {
              id,
              samples: manifest.frames.map((frame) => ({
                ...frame,
                frame: `frames/${path.basename(frame.path)}`,
              })),
            },
          ],
        }),
      );
      await run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        fileURLToPath(new URL("./video-ocr.ps1", import.meta.url)),
        "-Manifest",
        inputFile,
        "-Output",
        outputFile,
      ]);
      const ocr = JSON.parse(await readFile(outputFile, "utf8")) as {
        engine: { provider: string; fileVersion: string; sha256: string };
        frames: Array<{
          frame: string;
          sha256: string;
          text: string;
          isAvailable: boolean;
          error?: string;
        }>;
      };
      for (const frame of manifest.frames) {
        const row = ocr.frames.find(
          (row) =>
            path.basename(row.frame) === path.basename(frame.path) &&
            row.sha256 === frame.sha256,
        );
        frame.ocr = {
          provider: "Windows.Media.Ocr",
          available: row?.isAvailable === true,
          text: String(row?.text || "").slice(0, 30000),
          ...(row?.error ? { issue: row.error } : {}),
        };
      }
      manifest.provenance.push({
        engine: "Windows.Media.Ocr",
        role: "Classic local OS OCR downstream of frame receipts; no speech transcription",
        sha256: ocr.engine.sha256,
        version: ocr.engine.fileVersion,
        status: "completed",
      });
    } catch (error) {
      manifest.coverage.notes.push(
        `Local OCR unavailable: ${String(error).slice(0, 1000)}`,
      );
    }
  }
  manifest.coverage = {
    ...manifest.coverage,
    status: manifest.frames.every(
      (frame) => frame.yumlog.verified && frame.ocr.available,
    )
      ? "analyzed"
      : "partial",
    frameCount: manifest.frames.length,
    ocrFrameCount: manifest.frames.filter((frame) => frame.ocr.available)
      .length,
    notes: [
      ...manifest.coverage.notes,
      "Sparse stills do not establish continuous motion, sound, identity, tone, factual truth or permission to reuse actors/voices.",
      "Palette is quantized sampled pixels; motion fields are pixel differences, not recognized actions.",
    ],
  };
  manifest.interpretation.motion =
    manifest.frames.length > 1
      ? "sampled-pixel-differences-only"
      : "not-observed";
  return persist(root, dir, manifest);
}

export async function intakeVideoReference(
  workspace: string,
  projectId: string,
  value: {
    title: string;
    url: string;
    publisher?: string;
    metadataUrl?: string;
    metadataDigest?: string;
    thumbnailUrl?: string;
    embedUrl?: string;
  },
  analysis?: VideoAnalysisOptions,
  declaredRights?: VideoRights,
) {
  const metadataEndpoint = videoMetadataUrl(new URL(value.url));
  if (!metadataEndpoint)
    throw new Error("unsupported_video_reference_provider");
  value = {
    ...value,
    url: publicLink(value.url)!,
    metadataUrl: metadataEndpoint.href,
    embedUrl: `https://www.youtube.com/embed/${new URL(metadataEndpoint.searchParams.get("url")!).searchParams.get("v")}`,
    ...(value.thumbnailUrl
      ? { thumbnailUrl: publicLink(value.thumbnailUrl) }
      : {}),
  };
  const root = await projectRoot(workspace, projectId),
    config = options(analysis),
    rights = videoRights(
      declaredRights ?? {
        basis: "public-reference",
        usage: "analysis-only",
        note: "Public publisher reference and available thumbnail are used for research only; no raw YouTube footage, identity/voice copying or production reuse is authorized.",
      },
      true,
    );
  const id = hash(JSON.stringify({ value, config, rights })),
    dir = await directory(workspace, root, id),
    manifest = base(
      projectId,
      id,
      value.title,
      { kind: "youtube-reference", ...value },
      rights,
    );
  manifest.captions = await captions(workspace, root, config);
  manifest.coverage.captionCueCount = manifest.captions.length;
  if (
    value.thumbnailUrl &&
    config.enabled !== false &&
    rights.usage !== "reference-only"
  ) {
    try {
      const fetched = await guardedFetch(value.thumbnailUrl, 0, "image");
      if (!fetched.bytes) throw new Error("thumbnail_unavailable");
      const bytes = await sharp(fetched.bytes, {
          limitInputPixels: 4 * 1024 * 1024,
        })
          .resize({ width: 960, withoutEnlargement: true })
          .png()
          .toBuffer(),
        file = path.join(dir, "thumbnail.png");
      await writeFile(file, bytes, { mode: 0o600 });
      const meta = await sharp(bytes).metadata(),
        pixels = await sharp(bytes)
          .resize(64, 36, { fit: "fill" })
          .removeAlpha()
          .raw()
          .toBuffer(),
        colors = new Map<string, number>();
      for (let n = 0; n < pixels.length; n += 3) {
        const key =
          "#" +
          [...pixels.subarray(n, n + 3)]
            .map((value) =>
              Math.min(255, Math.round(value / 32) * 32)
                .toString(16)
                .padStart(2, "0"),
            )
            .join("");
        colors.set(key, (colors.get(key) || 0) + 1);
      }
      const thumbnail: NonNullable<VideoContextManifest["thumbnail"]> = {
        origin: "provider-thumbnail",
        path: projectRelative(root, file),
        sha256: hash(bytes),
        width: meta.width!,
        height: meta.height!,
        palette: [...colors]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([hex, count]) => ({
            hex,
            fraction: count / (pixels.length / 3),
          })),
        yumlog: { verified: false },
        ocr: { provider: "Windows.Media.Ocr", available: false, text: "" },
      };
      const cli =
        process.env.A2SWE_YUMLOG_CLI ||
        path.join(
          process.env.LOCALAPPDATA || "",
          "DarbotLabs",
          "Yumlog",
          "0.5.0",
          "Yumlog.Native.Cli",
          "Yumlog.Native.Cli.exe",
        );
      if (path.isAbsolute(cli) && (await fileExists(cli))) {
        const target = path.join(dir, "thumbnail-yumlog.json");
        await run(cli, [
          "analyze",
          "--input",
          file,
          "--ocr",
          "none",
          "--json-out",
          target,
        ]);
        const rows = JSON.parse(await readFile(target, "utf8"));
        thumbnail.yumlog = {
          verified:
            rows.length === 1 &&
            rows[0].sha256 === thumbnail.sha256 &&
            rows[0].width === thumbnail.width &&
            rows[0].height === thumbnail.height,
          sha256: rows[0]?.sha256,
        };
        await writeFile(
          target,
          JSON.stringify(
            rows.map((row: Record<string, unknown>) => ({
              ...row,
              input: "thumbnail.png",
            })),
            null,
            2,
          ),
        );
        manifest.provenance.push({
          engine: "Yumlog.Native.Cli",
          role: "Provider-thumbnail image receipt, not video analysis",
          sha256: hash(await readFile(cli)),
          status: "completed",
        });
      }
      if (process.platform === "win32") {
        try {
          const inputFile = path.join(dir, "thumbnail-ocr-input.json"),
            outputFile = path.join(dir, "thumbnail-ocr.json");
          await writeFile(
            inputFile,
            JSON.stringify({
              films: [
                {
                  id,
                  samples: [
                    {
                      frame: "thumbnail.png",
                      sha256: thumbnail.sha256,
                      timestampSeconds: null,
                      sourceFrameIndex: null,
                    },
                  ],
                },
              ],
            }),
          );
          await run("powershell.exe", [
            "-NoProfile",
            "-NonInteractive",
            "-File",
            fileURLToPath(new URL("./video-ocr.ps1", import.meta.url)),
            "-Manifest",
            inputFile,
            "-Output",
            outputFile,
          ]);
          const data = JSON.parse(await readFile(outputFile, "utf8")),
            row = data.frames[0];
          if (row.sha256 === thumbnail.sha256)
            thumbnail.ocr = {
              provider: "Windows.Media.Ocr",
              available: row.isAvailable === true,
              text: String(row.text || "").slice(0, 30000),
            };
          manifest.provenance.push({
            engine: "Windows.Media.Ocr",
            role: "Classic local OCR of provider thumbnail only",
            sha256: data.engine.sha256,
            version: data.engine.fileVersion,
            status: "completed",
          });
        } catch (error) {
          thumbnail.ocr.issue = String(error).slice(0, 1000);
        }
      }
      manifest.thumbnail = thumbnail;
      manifest.coverage.status = "partial";
    } catch (error) {
      manifest.coverage.notes.push(
        `Provider thumbnail unavailable or not analyzed: ${String(error).slice(0, 1200)}`,
      );
    }
  }
  manifest.coverage.notes.push(
    "Official provider metadata/embed reference. Raw YouTube footage was not downloaded or analyzed.",
    manifest.thumbnail
      ? "Only the provider thumbnail image was measured/read; no video timestamp or actor identity is inferred."
      : "Thumbnail pixels were not analyzed.",
    "Spoken claims require actually available authorized captions or another cited source.",
  );
  manifest.provenance.push({
    engine: "YouTube oEmbed",
    role: "SSRF-guarded public publisher metadata; not a transcript or identity verification",
    status: "completed",
  });
  return persist(root, dir, manifest);
}

/** First-party/public HTTPS files are copied only into project-local research intake, never reused as production footage. */
export async function intakePublicVideo(
  workspace: string,
  projectId: string,
  url: string,
  name?: string,
  analysis?: VideoAnalysisOptions,
  declaredRights?: VideoRights,
) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password)
    throw new Error("public_video_requires_https_without_credentials");
  const root = await projectRoot(workspace, projectId),
    config = options(analysis);
  const rights = videoRights(
    declaredRights ?? {
      basis: "public-reference",
      usage: "analysis-only",
      note: "Caller supplied this public file for bounded local research. Reuse rights and performer identity are unverified; source footage is not licensed for generated deliverables.",
    },
    true,
  );
  const id = hash(JSON.stringify({ url, rights, config })),
    dir = await directory(workspace, root, id),
    reference = base(
      projectId,
      id,
      name || path.basename(parsed.pathname) || "Public video reference",
      { kind: "public-video", url },
      rights,
    );
  reference.captions = await captions(workspace, root, config);
  reference.coverage.captionCueCount = reference.captions.length;
  if (config.enabled === false || rights.usage === "reference-only") {
    reference.coverage.notes.push(
      "Public reference recorded without downloading footage; visual analysis was not authorized.",
    );
    return persist(root, dir, reference);
  }
  let source: string | undefined;
  try {
    const fetched = await guardedFetch(url, 0, "video");
    if (!fetched.bytes?.length) throw new Error("public_video_empty");
    const extension =
      fetched.mediaType === "video/webm"
        ? ".webm"
        : fetched.mediaType === "video/quicktime"
          ? ".mov"
          : ".mp4";
    source = path.join(dir, "source" + extension);
    await writeFile(source, fetched.bytes, { mode: 0o600 });
    // Actual ffprobe/decode verification is mandatory; an extension/MIME alone is not evidence of a usable film.
    const result = await intakeLocalVideo(
      workspace,
      projectId,
      source,
      name || reference.title,
      analysis,
      rights,
    );
    result.source = { ...result.source, kind: "public-video", url };
    result.coverage.notes.push(
      "Downloaded from the supplied public HTTPS source for analysis only. No actor/voice identity, reuse license or authorization to redistribute commercial footage is inferred.",
    );
    return persist(
      root,
      path.join(root, path.posix.dirname(result.artifacts.manifest)),
      result,
    );
  } catch (error) {
    if (source && contained(root, source)) await rm(source, { force: true });
    if (
      /private_or_unresolvable_host_rejected|url_credentials_rejected|unsupported_url_scheme|public_video_requires_https/.test(
        String(error),
      )
    )
      throw error;
    reference.coverage.notes.push(
      `Public film was unavailable, unsupported or failed validation: ${String(error).slice(0, 1200)}`,
      "No raw video analysis or spoken-content understanding is claimed.",
    );
    return persist(root, dir, reference);
  }
}

export async function readProjectVideoContexts(
  workspace: string,
  projectId: string,
): Promise<ProjectVideoContexts> {
  const root = await projectRoot(workspace, projectId),
    directory = path.join(root, "intake", "video-context"),
    contexts: VideoContextManifest[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(
    () => [],
  )) {
    if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
    try {
      const file = await safePath(
        workspace,
        path.join(directory, entry.name, "context.json"),
        { mustExist: true },
      );
      if (
        !contained(root, await realpath(file)) ||
        (await stat(file)).size > 16 * 1024 * 1024
      )
        continue;
      const value = JSON.parse(
        await readFile(file, "utf8"),
      ) as VideoContextManifest;
      const prefix = `intake/video-context/${entry.name}/`;
      if (
        value.schemaVersion !== "1.0.0" ||
        value.projectId !== projectId ||
        value.contextId !== entry.name ||
        typeof value.createdAt !== "string" ||
        typeof value.title !== "string" ||
        !value.source ||
        !value.rights ||
        !value.coverage ||
        !Array.isArray(value.coverage.notes) ||
        !Array.isArray(value.captions) ||
        !value.interpretation ||
        value.artifacts?.manifest !== prefix + "context.json" ||
        value.artifacts?.card !== prefix + "card.html" ||
        !Array.isArray(value.frames)
      )
        continue;
      if (
        !value.frames.every(
          (frame) =>
            new RegExp("^" + prefix + "frames/frame-\\d{4}\\.png$").test(
              frame.path,
            ) &&
            /^[a-f0-9]{64}$/.test(frame.sha256) &&
            Number.isFinite(frame.timestampSeconds),
        )
      )
        continue;
      if (
        value.thumbnail &&
        (value.thumbnail.path !== prefix + "thumbnail.png" ||
          !/^[a-f0-9]{64}$/.test(value.thumbnail.sha256))
      )
        continue;
      videoRights(value.rights);
      if (value.frames.length > 120) continue;
      delete value.cardUrl;
      delete value.manifestUrl;
      delete value.source.previewUrl;
      for (const frame of value.frames) delete frame.previewUrl;
      if (value.thumbnail) delete value.thumbnail.previewUrl;
      if (value.source.kind === "youtube-reference") {
        const endpoint =
          value.source.url && videoMetadataUrl(new URL(value.source.url));
        if (!endpoint) continue;
        value.source.embedUrl = `https://www.youtube.com/embed/${new URL(endpoint.searchParams.get("url")!).searchParams.get("v")}`;
      }
      for (const key of [
        "url",
        "embedUrl",
        "thumbnailUrl",
        "metadataUrl",
      ] as const)
        if (value.source[key])
          value.source[key] = publicLink(value.source[key]);
      contexts.push(value);
    } catch {
      /* Incomplete/corrupt optional context does not hide other research. */
    }
  }
  return {
    projectId,
    contexts: contexts.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}
