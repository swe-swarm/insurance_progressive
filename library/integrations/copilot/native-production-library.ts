import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  digest,
  sha256File,
  safeRelativePath,
} from "../../../packages/core/src/canonical.ts";
import { safePath } from "./helpers.ts";

const primary = [
  "presentation.pptx",
  "document.docx",
  "document.pdf",
  "index.html",
  "deck.json",
  "poster.png",
  "poster.jpg",
  "movie.mp4",
] as const;
const supplemental = new Set([
  "captions.vtt",
  "caption-cues.json",
  "video-acceptance.json",
  "scene-notes.json",
  "audio/raw.wav.json",
  "audio/normalization-receipt.json",
]);
type FileRecord = { path: string; sha256: string; bytes: number };
export interface NativeProductionArtifact {
  relative: string;
  absolute: string;
  sha256: string;
  bytes: number;
}
export interface NativeProductionRun {
  runId: string;
  prefix: string;
  title: string;
  current: boolean;
  files: NativeProductionArtifact[];
  pages: NativeProductionArtifact[];
  captions?: string;
}

/** Only receipt-bound completed native runs are inventoried; no recursive production/cache walk. */
export async function readNativeProductionRuns(
  workspace: string,
  projectId: string,
): Promise<NativeProductionRun[]> {
  if (!safeRelativePath(projectId))
    throw new Error("invalid_native_library_project");
  const physicalWorkspace = await realpath(workspace),
    requested = path.join(physicalWorkspace, "projects", projectId);
  const root = await realpath(
    await safePath(workspace, requested, { mustExist: true }),
  );
  if (path.relative(requested, root))
    throw new Error("native_library_project_alias");
  const checked = async (relative: string) => {
    if (!safeRelativePath(relative))
      throw new Error("invalid_native_library_path");
    const logical = path.join(root, relative),
      file = await safePath(workspace, logical, { mustExist: true });
    if (
      path.relative(logical, await realpath(file)) ||
      !(await stat(file)).isFile()
    )
      throw new Error("native_library_file_alias");
    return file;
  };
  const json = async (relative: string) => {
    const file = await checked(relative);
    if ((await stat(file)).size > 8 * 1024 * 1024)
      throw new Error("native_library_manifest_bound");
    return JSON.parse(await readFile(file, "utf8"));
  };
  let currentDigest: string | undefined;
  let currentDomainDigest: string | undefined;
  try {
    currentDigest = digest(await json("canonical/content-ir.json"));
    currentDomainDigest = digest(await json("canonical/domain-pack.json"));
  } catch {
    /* Historical native review remains visible. */
  }
  const runs: NativeProductionRun[] = [];
  const directory = path.join(root, "qc/native-production");
  if (
    await realpath(directory).then(
      (physical) => path.relative(directory, physical) !== "",
      () => false,
    )
  )
    return runs;
  for (const entry of (
    await readdir(directory, { withFileTypes: true }).catch(() => [])
  ).slice(0, 500)) {
    if (!entry.isDirectory() || !/^[a-f0-9]{20}$/.test(entry.name)) continue;
    try {
      const prefix = `qc/native-production/${entry.name}/`,
        manifest = await json(prefix + "manifest.json");
      if (
        manifest.schemaVersion !== "1.0.0" ||
        manifest.engine !== "a2swe-native-windows-1" ||
        manifest.projectId !== projectId ||
        !/^[a-f0-9]{64}$/.test(manifest.runId) ||
        manifest.runId.slice(0, 20) !== entry.name ||
        manifest.certifiedRelease !== false ||
        manifest.promoted !== false ||
        !Array.isArray(manifest.files) ||
        manifest.files.length > 10000
      )
        continue;
      const records = new Map<string, FileRecord>();
      for (const file of manifest.files) {
        if (
          !file ||
          typeof file.path !== "string" ||
          !safeRelativePath(file.path) ||
          !/^[a-f0-9]{64}$/.test(file.sha256) ||
          !Number.isSafeInteger(file.bytes) ||
          file.bytes <= 0 ||
          records.has(file.path)
        )
          throw new Error("invalid_native_file_receipt");
        records.set(file.path, file);
      }
      if (
        primary.some((name) => !records.has(name)) ||
        !records.has("captions.vtt") ||
        !records.has("video-acceptance.json") ||
        !records.has("audio/raw.wav.json")
      )
        continue;
      const verify = async (
        name: string,
      ): Promise<NativeProductionArtifact> => {
        const record = records.get(name);
        if (!record) throw new Error("native_file_receipt_missing");
        const absolute = await checked(prefix + name),
          info = await stat(absolute);
        if (
          info.size !== record.bytes ||
          (await sha256File(absolute)) !== record.sha256
        )
          throw new Error("native_file_receipt_changed");
        return {
          relative: prefix + name,
          absolute,
          sha256: record.sha256,
          bytes: info.size,
        };
      };
      for (const name of ["source/content-ir.json", "source/domain-pack.json"])
        await verify(name);
      const content = await json(prefix + "source/content-ir.json"),
        domain = await json(prefix + "source/domain-pack.json");
      if (
        digest(content) !== manifest.contentDigest ||
        digest(domain) !== manifest.domainDigest ||
        content.domainDigest !== manifest.domainDigest
      )
        continue;
      const files: NativeProductionArtifact[] = [];
      for (const name of [...primary, ...supplemental])
        if (records.has(name)) files.push(await verify(name));
      const acceptance = await json(prefix + "video-acceptance.json");
      if (
        acceptance.passed !== true ||
        acceptance.fullDecode !== true ||
        !Number.isSafeInteger(acceptance.cueCount) ||
        acceptance.cueCount < 1
      )
        continue;
      const captions = await checked(prefix + "captions.vtt");
      const captionText = await readFile(captions, "utf8");
      if (!captionText.startsWith("WEBVTT") || !captionText.includes("-->"))
        continue;
      const deck = await json(prefix + "deck.json"),
        pageNames = [...records.keys()]
          .filter((name) => /^pages\/\d{3,6}\.png$/.test(name))
          .sort();
      const pages: NativeProductionArtifact[] = [];
      if (
        Array.isArray(deck.slides) &&
        pageNames.length === deck.slides.length &&
        pageNames.length <= 250 &&
        pageNames.every(
          (name, index) =>
            Number(path.posix.basename(name, ".png")) === index + 1,
        )
      )
        for (const name of pageNames) pages.push(await verify(name));
      const manifestFile = await checked(prefix + "manifest.json");
      files.push({
        relative: prefix + "manifest.json",
        absolute: manifestFile,
        sha256: await sha256File(manifestFile),
        bytes: (await stat(manifestFile)).size,
      });
      runs.push({
        runId: manifest.runId,
        prefix,
        title:
          typeof content.title === "string"
            ? content.title
            : "Native canonical production",
        current:
          manifest.contentDigest === currentDigest &&
          manifest.domainDigest === currentDomainDigest,
        files,
        pages,
        captions,
      });
    } catch {
      /* Invalid, partial, changed or cross-project runs never receive file grants. */
    }
  }
  return runs.sort(
    (a, b) =>
      Number(b.current) - Number(a.current) || b.runId.localeCompare(a.runId),
  );
}
