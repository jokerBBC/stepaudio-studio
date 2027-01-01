import { readFile, realpath, stat } from "node:fs/promises";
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

export interface VoicePreview {
  path: string;
  mimeType: string;
}

export class VoicePreviewStore {
  readonly #home: string;
  readonly #directory: string;
  readonly #manifestPath: string;
  #entries = new Map<string, z.infer<typeof previewSchema>>();

  constructor(home: string) {
    this.#home = path.resolve(home);
    this.#directory = path.join(this.#home, "previews");
    this.#manifestPath = path.join(this.#directory, "manifest.json");
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.#manifestPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") await quarantineInvalidFile(this.#manifestPath);
      this.#entries = new Map();
      return;
    }
    try {
      const parsed = manifestSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error("invalid preview manifest");
      this.#entries = new Map(Object.entries(parsed.data));
    } catch (error) {
      await quarantineInvalidFile(this.#manifestPath);
      this.#entries = new Map();
    }
  }

  has(voiceId: string): boolean {
    return this.#entries.has(voiceId);
  }

  async save(
    voiceId: string,
    extension: "mp3" | "wav" | "flac" | "ogg" | "pcm",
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
    const mimeType =
      extension === "mp3"
        ? "audio/mpeg"
        : extension === "wav"
          ? "audio/wav"
          : extension === "flac"
            ? "audio/flac"
            : extension === "ogg"
              ? "audio/ogg"
              : "audio/pcm";
    this.#entries.set(voiceId, { file: filename, mimeType });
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
      if (error instanceof StudioError) throw error;
      throw new StudioError("ARTIFACT_NOT_FOUND", "试听文件不存在。", { cause: error });
    }
  }
}
