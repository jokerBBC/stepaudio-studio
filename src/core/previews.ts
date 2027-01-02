import { lstat, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { StudioError } from "./errors.js";
import {
  atomicWriteFile,
  atomicWriteJson,
  assertOutsidePlugin,
  ensureSafeDirectory,
  isPathInside,
  quarantineInvalidFile,
} from "./fs-utils.js";

const previewSchema = z
  .object({
    file: z.string().min(1).max(255),
    mimeType: z.enum(["audio/mpeg", "audio/wav", "audio/flac", "audio/ogg", "audio/pcm"]),
  })
  .strict();

const manifestSchema = z.record(z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/), previewSchema);

export type PreviewExtension = "mp3" | "wav" | "flac" | "ogg" | "pcm";

type PreviewMimeType = "audio/mpeg" | "audio/wav" | "audio/flac" | "audio/ogg" | "audio/pcm";

const MIME_BY_EXTENSION: Record<PreviewExtension, PreviewMimeType> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  pcm: "audio/pcm",
};

export function previewExtensionForMime(mimeType: string): PreviewExtension | undefined {
  return (Object.keys(MIME_BY_EXTENSION) as PreviewExtension[]).find((extension) => MIME_BY_EXTENSION[extension] === mimeType);
}

export interface VoicePreview {
  path: string;
  mimeType: string;
}

export class VoicePreviewStore {
  readonly #home: string;
  readonly #directory: string;
  readonly #manifestPath: string;
  #entries = new Map<string, z.infer<typeof previewSchema>>();
  readonly #available = new Set<string>();

  constructor(home: string, directory = "previews") {
    this.#home = path.resolve(home);
    this.#directory = path.join(this.#home, directory);
    this.#manifestPath = path.join(this.#directory, "manifest.json");
  }

  async load(): Promise<void> {
    this.#entries = new Map();
    this.#available.clear();
    const canonicalDirectory = await this.#readableDirectory();
    if (!canonicalDirectory) return;
    let canonicalManifest: string;
    try {
      const info = await lstat(this.#manifestPath);
      if (!info.isFile()) return;
      canonicalManifest = await realpath(this.#manifestPath);
      if (!isPathInside(canonicalDirectory, canonicalManifest)) return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") await quarantineInvalidFile(this.#manifestPath);
      return;
    }
    let raw: string;
    try {
      raw = await readFile(canonicalManifest, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") await quarantineInvalidFile(this.#manifestPath);
      return;
    }
    let parsed: Record<string, z.infer<typeof previewSchema>>;
    try {
      const result = manifestSchema.safeParse(JSON.parse(raw));
      if (!result.success) throw new Error("invalid preview manifest");
      parsed = result.data;
    } catch {
      await quarantineInvalidFile(this.#manifestPath);
      return;
    }
    const entries = new Map<string, z.infer<typeof previewSchema>>();
    for (const [voiceId, entry] of Object.entries(parsed)) {
      entries.set(voiceId, entry);
      if (await this.#entryFile(canonicalDirectory, entry.file)) this.#available.add(voiceId);
    }
    this.#entries = entries;
  }

  has(voiceId: string): boolean {
    return this.#entries.has(voiceId);
  }

  available(voiceId: string): boolean {
    return this.#available.has(voiceId);
  }

  keys(): string[] {
    return [...this.#entries.keys()];
  }

  async save(
    voiceId: string,
    extension: PreviewExtension,
    bytes: Uint8Array,
  ): Promise<void> {
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(voiceId)) {
      throw new StudioError("INVALID_INPUT", "音色 ID 无效。");
    }
    const canonicalDirectory = await ensureSafeDirectory(this.#directory);
    const canonicalHome = await realpath(this.#home);
    if (!isPathInside(canonicalHome, canonicalDirectory)) {
      throw new StudioError("PATH_NOT_ALLOWED", "试听目录不能通过符号链接逃逸。");
    }
    const filename = `${voiceId}.${extension}`;
    const target = path.join(canonicalDirectory, filename);
    await atomicWriteFile(target, bytes, 0o600);
    const mimeType = MIME_BY_EXTENSION[extension];
    this.#entries.set(voiceId, { file: filename, mimeType });
    this.#available.add(voiceId);
    await atomicWriteJson(path.join(canonicalDirectory, "manifest.json"), Object.fromEntries(this.#entries), 0o600);
  }

  async remove(voiceId: string): Promise<void> {
    const entry = this.#entries.get(voiceId);
    if (!entry) return;
    if (path.basename(entry.file) !== entry.file || entry.file.includes("\\")) {
      throw new StudioError("PATH_NOT_ALLOWED", "试听文件路径无效。");
    }
    const [canonicalHome, canonicalDirectory] = await Promise.all([
      realpath(this.#home),
      realpath(this.#directory),
    ]);
    assertOutsidePlugin(canonicalDirectory);
    if (!isPathInside(canonicalHome, canonicalDirectory)) {
      throw new StudioError("PATH_NOT_ALLOWED", "试听目录不能通过符号链接逃逸。");
    }
    const target = path.join(this.#directory, entry.file);
    const resolved = path.resolve(canonicalDirectory, entry.file);
    if (!isPathInside(canonicalDirectory, resolved)) {
      throw new StudioError("PATH_NOT_ALLOWED", "试听文件路径无效。");
    }
    const canonicalFile = await realpath(resolved).catch(() => resolved);
    if (!isPathInside(canonicalDirectory, canonicalFile)) {
      throw new StudioError("PATH_NOT_ALLOWED", "试听文件路径无效。");
    }
    await import("node:fs/promises").then(({ unlink }) => unlink(canonicalFile).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    }));
    this.#entries.delete(voiceId);
    this.#available.delete(voiceId);
    await atomicWriteJson(this.#manifestPath, Object.fromEntries(this.#entries), 0o600);
  }

  async get(voiceId: string): Promise<VoicePreview> {
    const entry = this.#entries.get(voiceId);
    if (!entry) throw new StudioError("ARTIFACT_NOT_FOUND", "该音色暂无试听音频。");
    if (path.basename(entry.file) !== entry.file || entry.file.includes("\\")) {
      throw new StudioError("PATH_NOT_ALLOWED", "试听文件路径无效。");
    }
    let canonicalDirectory: string;
    try {
      const canonicalHome = await realpath(this.#home);
      canonicalDirectory = await realpath(this.#directory);
      assertOutsidePlugin(canonicalDirectory);
      if (!isPathInside(canonicalHome, canonicalDirectory)) {
        throw new StudioError("PATH_NOT_ALLOWED", "试听目录不能通过符号链接逃逸。");
      }
    } catch (error) {
      if (error instanceof StudioError) throw error;
      this.#available.delete(voiceId);
      throw new StudioError("ARTIFACT_NOT_FOUND", "试听目录不存在。", { cause: error });
    }
    const target = path.resolve(canonicalDirectory, entry.file);
    if (!isPathInside(canonicalDirectory, target)) {
      throw new StudioError("PATH_NOT_ALLOWED", "试听文件路径无效。");
    }
    try {
      const canonicalFile = await realpath(target);
      const info = await stat(canonicalFile);
      if (!info.isFile() || !isPathInside(canonicalDirectory, canonicalFile)) {
        throw new StudioError("ARTIFACT_NOT_FOUND", "试听文件不存在。");
      }
      return { path: canonicalFile, mimeType: entry.mimeType };
    } catch (error) {
      if (error instanceof StudioError) {
        if (error.code === "ARTIFACT_NOT_FOUND") this.#available.delete(voiceId);
        throw error;
      }
      this.#available.delete(voiceId);
      throw new StudioError("ARTIFACT_NOT_FOUND", "试听文件不存在。", { cause: error });
    }
  }

  async #readableDirectory(): Promise<string | undefined> {
    let canonicalHome: string;
    try {
      canonicalHome = await realpath(this.#home);
    } catch {
      return undefined;
    }
    try {
      const canonicalDirectory = await realpath(this.#directory);
      assertOutsidePlugin(canonicalDirectory);
      if (!isPathInside(canonicalHome, canonicalDirectory)) return undefined;
      const info = await stat(canonicalDirectory);
      return info.isDirectory() ? canonicalDirectory : undefined;
    } catch {
      return undefined;
    }
  }

  async #entryFile(canonicalDirectory: string, file: string): Promise<string | undefined> {
    if (path.basename(file) !== file || file.includes("\\")) return undefined;
    const resolved = path.resolve(canonicalDirectory, file);
    if (!isPathInside(canonicalDirectory, resolved)) return undefined;
    try {
      const canonicalFile = await realpath(resolved);
      if (!isPathInside(canonicalDirectory, canonicalFile)) return undefined;
      const info = await stat(canonicalFile);
      return info.isFile() ? canonicalFile : undefined;
    } catch {
      return undefined;
    }
  }
}
