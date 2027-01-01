import { randomUUID } from "node:crypto";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { StudioError } from "./errors.js";
import {
  atomicWriteJson,
  assertOutsidePlugin,
  ensureSafeDirectory,
  findExistingAncestor,
  isPathInside,
  normalizeBaseUrl,
  pathsOverlap,
  quarantineInvalidFile,
} from "./fs-utils.js";
import {
  type ArtifactKind,
  RESPONSE_FORMATS,
  SAMPLE_RATES,
  type ArtifactMetadata,
  type AuthSnapshot,
  type PublicConfig,
  type ResolvedRegion,
  type ResponseFormat,
  type SampleRate,
  type StudioConfig,
} from "../shared/types.js";

const responseFormatSchema = z.enum(RESPONSE_FORMATS);
const sampleRateSchema = z.union([
  z.literal(8000),
  z.literal(16000),
  z.literal(22050),
  z.literal(24000),
  z.literal(48000),
]);

const artifactMetadataSchema = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  mimeType: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  model: z.enum(["stepaudio-3-tts", "stepaudio-3-gen", "stepaudio-3-music"]),
  kind: z.enum(["tts", "gen", "music"]).optional(),
  route: z.enum(["step_plan", "pay_as_you_go"]),
  authMode: z.enum(["host_login", "independent_api"]),
  region: z.enum(["domestic", "overseas"]).optional(),
  requestId: z.string().optional(),
  createdAt: z.string(),
  voice: z.string().optional(),
  voiceName: z.string().optional(),
  text: z.string().optional(),
  title: z.string().optional(),
  caption: z.string().optional(),
  lyrics: z.string().optional(),
  candidateIndex: z.number().int().nonnegative(),
  request: z.object({
    responseFormat: responseFormatSchema,
    sampleRate: z.number(),
    speed: z.number(),
    volume: z.number(),
    textCharacters: z.number().int().nonnegative(),
    instructionCharacters: z.number().int().nonnegative(),
  }).passthrough(),
}).passthrough();

const configSchema = z
  .object({
    authMode: z.enum(["host_login", "independent_api"]),
    route: z.enum(["step_plan", "pay_as_you_go"]),
    region: z.enum(["auto", "domestic", "overseas"]),
    baseUrl: z.string().min(1).optional(),
    outputDir: z.string().min(1),
    defaults: z
      .object({
        voice: z.string().trim().min(1).max(200),
        responseFormat: responseFormatSchema,
        sampleRate: sampleRateSchema,
      })
      .strict(),
  })
  .strict();

async function collectSidecarFiles(directory: string): Promise<string[]> {
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      try {
        files.push(...await collectSidecarFiles(fullPath));
      } catch {
        // Skip inaccessible or concurrently removed subdirectories.
      }
    }
    else if (entry.isFile() && entry.name.endsWith(".json")) files.push(fullPath);
  }
  return files;
}

export type ConfigPatch = Partial<StudioConfig>;

function defaultConfig(): StudioConfig {
  return {
    authMode: "host_login",
    route: "step_plan",
    region: "auto",
    outputDir: path.join(homedir(), ".stepaudio-studio", "artifacts"),
    defaults: {
      voice: "lively-girl",
      responseFormat: "mp3",
      sampleRate: 24000,
    },
  };
}

function configHome(): string {
  const explicit = process.env["STEPAUDIO_CONFIG_PATH"];
  if (explicit) return path.dirname(path.resolve(explicit));
  return path.resolve(process.env["STEPAUDIO_HOME"] ?? path.join(homedir(), ".stepaudio-studio"));
}

export class ConfigStore {
  readonly home: string;
  readonly configPath: string;
  readonly credentialsPath: string;
  #config: StudioConfig;

  constructor(home = configHome()) {
    this.home = path.resolve(home);
    assertOutsidePlugin(this.home);
    this.configPath = path.join(this.home, "config.json");
    this.credentialsPath = path.join(this.home, "credentials.json");
    this.#config = defaultConfig();
  }

  async load(): Promise<StudioConfig> {
    await ensureSafeDirectory(this.home);
    let raw: string;
    try {
      raw = await readFile(this.configPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return this.#config;
      throw new StudioError("INVALID_CONFIG", "无法读取配置文件。", { cause: error });
    }

    try {
      const parsed = configSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error("invalid config");
      const config = parsed.data;
      normalizeBaseUrl(config.baseUrl, config.route, config.region === "auto" ? "domestic" : config.region);
      assertOutsidePlugin(path.resolve(config.outputDir));
      this.#config = { ...config, outputDir: path.resolve(config.outputDir) };
      return this.get();
    } catch (error) {
      if (error instanceof StudioError) throw error;
      throw new StudioError("INVALID_CONFIG", "配置文件格式或渠道组合无效。", { cause: error });
    }
  }

  get(): StudioConfig {
    return structuredClone(this.#config);
  }

  async update(patch: ConfigPatch): Promise<StudioConfig> {
    const merged: StudioConfig = {
      ...this.#config,
      ...patch,
      defaults: { ...this.#config.defaults, ...(patch.defaults ?? {}) },
    };
    const parsed = configSchema.safeParse(merged);
    if (!parsed.success) {
      throw new StudioError("INVALID_CONFIG", "设置无效，请检查认证模式、渠道与参数。");
    }
    const normalizedConfig = { ...parsed.data, outputDir: path.resolve(parsed.data.outputDir) };
    normalizeBaseUrl(
      normalizedConfig.baseUrl,
      normalizedConfig.route,
      normalizedConfig.region === "auto" ? "domestic" : normalizedConfig.region,
    );
    assertOutsidePlugin(normalizedConfig.outputDir);
    await ensureSafeDirectory(this.home);
    await atomicWriteJson(this.configPath, normalizedConfig);
    this.#config = normalizedConfig;
    return this.get();
  }

  async publicConfig(credentialStored: boolean): Promise<PublicConfig> {
    const config = this.get();
    return { ...config, version: "0.4.1", credentialStored };
  }
}

export class CredentialStore {
  readonly filePath: string;
  #apiKey: string | undefined;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = z.object({ apiKey: z.string().min(1) }).strict().safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error("invalid credentials");
      this.#apiKey = parsed.data.apiKey;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.#apiKey = undefined;
        return;
      }
      await quarantineInvalidFile(this.filePath);
      this.#apiKey = undefined;
    }
  }

  get hasStoredKey(): boolean {
    return Boolean(this.#apiKey);
  }

  getKey(): string | undefined {
    return this.#apiKey;
  }

  unload(): void {
    this.#apiKey = undefined;
  }

  async setKey(apiKey: string): Promise<void> {
    const value = apiKey.trim();
    if (!value) throw new StudioError("INVALID_INPUT", "API Key 不能为空。");
    await atomicWriteJson(this.filePath, { apiKey: value }, 0o600);
    this.#apiKey = value;
  }

  async clear(): Promise<void> {
    try {
      await import("node:fs/promises").then(({ unlink }) => unlink(this.filePath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    this.#apiKey = undefined;
  }
}

function regionFromEndpoint(value: string | undefined): ResolvedRegion | undefined {
  if (!value?.trim()) return undefined;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
      return undefined;
    }
    if (parsed.hostname === "platform.stepfun.ai" || parsed.hostname === "api.stepfun.ai") return "overseas";
    if (parsed.hostname === "platform.stepfun.com" || parsed.hostname === "api.stepfun.com") return "domestic";
  } catch {
    return undefined;
  }
  return undefined;
}

export function resolveRegion(
  config: StudioConfig,
  env: NodeJS.ProcessEnv,
): { region: ResolvedRegion; source: "host" | "config" | "manual" | "fallback" } {
  if (config.region !== "auto") return { region: config.region, source: "manual" };

  const hostRegion =
    regionFromEndpoint(env["STEPFUN_API_BASE_URL"]) ??
    regionFromEndpoint(env["STEP_LOGIN_PROFILE_API_URL"]);
  if (hostRegion) return { region: hostRegion, source: "host" };

  const regionHint = env["STEPFUN_REGION"]?.trim().toLowerCase();
  if (regionHint && ["overseas", "oversea", "global", "ai"].includes(regionHint)) {
    return { region: "overseas", source: "host" };
  }
  if (regionHint && ["domestic", "china", "cn", "com"].includes(regionHint)) {
    return { region: "domestic", source: "host" };
  }

  const configuredRegion = regionFromEndpoint(config.baseUrl);
  if (configuredRegion) return { region: configuredRegion, source: "config" };
  return { region: "domestic", source: "fallback" };
}

export function resolveAuth(
  config: StudioConfig,
  env: NodeJS.ProcessEnv,
  storedKey?: string,
): AuthSnapshot {
  const resolvedRegion = resolveRegion(config, env);
  const baseUrl = normalizeBaseUrl(config.baseUrl, config.route, resolvedRegion.region);
  const key =
    config.authMode === "host_login"
      ? env["STEPFUN_API_KEY"]
      : storedKey || env["STEPAUDIO_API_KEY"] || env["STEPFUN_API_KEY"];
  return {
    configured: Boolean(key && key.trim()),
    authMode: config.authMode,
    route: config.route,
    configuredRegion: config.region,
    region: resolvedRegion.region,
    regionSource: resolvedRegion.source,
    baseUrl,
    source: key ? (config.authMode === "host_login" ? "host" : "independent") : "none",
  };
}

export function requireApiKey(
  config: StudioConfig,
  env: NodeJS.ProcessEnv,
  storedKey?: string,
): { apiKey: string; snapshot: AuthSnapshot } {
  const snapshot = resolveAuth(config, env, storedKey);
  if (!snapshot.configured) {
    const message =
      config.authMode === "host_login"
        ? "未检测到 Step Code 登录态。请先在 Step Code 登录 Step 账户，然后重载会话或重启 Step Code。"
        : "独立 API 模式尚未配置密钥。请配置 STEPAUDIO_API_KEY 或受保护凭据文件。";
    throw new StudioError("AUTH_REQUIRED", message);
  }
  const apiKey =
    config.authMode === "host_login"
      ? env["STEPFUN_API_KEY"]
      : storedKey || env["STEPAUDIO_API_KEY"] || env["STEPFUN_API_KEY"];
  if (!apiKey) throw new StudioError("AUTH_REQUIRED", "未配置 API 凭据。");
  return { apiKey: apiKey.trim(), snapshot };
}

export class ArtifactStore {
  readonly outputDir: string;
  readonly category: ArtifactKind;

  constructor(outputDir: string, category: ArtifactKind = "tts") {
    this.outputDir = path.resolve(outputDir);
    this.category = category;
  }

  async resolveTarget(requestedPath: string | undefined, extension: ResponseFormat): Promise<string> {
    const category = path.join(this.outputDir, this.category);
    await ensureSafeDirectory(category);
    const canonicalOutputDir = await realpath(this.outputDir);
    const canonicalCategory = await realpath(category);
    assertOutsidePlugin(canonicalCategory);
    const target = requestedPath
      ? path.resolve(canonicalCategory, requestedPath)
      : path.join(canonicalCategory, `${Date.now()}-${randomUUID()}.${extension}`);
    if (!isPathInside(canonicalCategory, target) || !isPathInside(canonicalOutputDir, target)) {
      throw new StudioError("PATH_NOT_ALLOWED", "输出路径必须位于配置的输出目录内。");
    }
    assertOutsidePlugin(target);
    if (path.extname(target).slice(1).toLowerCase() !== extension) {
      throw new StudioError("PATH_NOT_ALLOWED", `输出文件扩展名必须与音频格式 .${extension} 一致。`);
    }
    try {
      await access(target);
      throw new StudioError("PATH_NOT_ALLOWED", "输出文件已存在，请更换 output_path。");
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    try {
      await access(`${target}.json`);
      throw new StudioError("PATH_NOT_ALLOWED", "输出元数据文件已存在，请更换 output_path。");
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const parent = path.dirname(target);
    const existingAncestor = await findExistingAncestor(parent);
    const canonicalAncestor = await realpath(existingAncestor);
    if (!isPathInside(canonicalCategory, canonicalAncestor)) {
      throw new StudioError("PATH_NOT_ALLOWED", "输出目录不能通过符号链接逃逸。");
    }
    assertOutsidePlugin(canonicalAncestor);
    await import("node:fs/promises").then(({ mkdir }) => mkdir(parent, { recursive: true }));
    const canonicalParent = await realpath(parent);
    if (!isPathInside(canonicalCategory, canonicalParent)) {
      throw new StudioError("PATH_NOT_ALLOWED", "输出目录不能通过符号链接逃逸。");
    }
    assertOutsidePlugin(canonicalParent);
    return path.join(canonicalParent, path.basename(target));
  }

  async list(limit?: number): Promise<ArtifactMetadata[]> {
    const category = path.join(this.outputDir, this.category);
    const canonicalOutputDir = await realpath(this.outputDir).catch(() => this.outputDir);
    const canonicalCategory = await realpath(category).catch(() => category);
    let sidecars: string[];
    try {
      sidecars = await collectSidecarFiles(canonicalCategory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const artifacts: ArtifactMetadata[] = [];
    for (const sidecarPath of sidecars) {
      try {
        const canonicalSidecar = await realpath(sidecarPath);
        if (!isPathInside(canonicalCategory, canonicalSidecar)) continue;
        const raw = await readFile(canonicalSidecar, "utf8");
        const parsed = artifactMetadataSchema.safeParse(JSON.parse(raw));
        if (!parsed.success || !path.isAbsolute(parsed.data.path)) continue;
        const canonicalFile = await realpath(parsed.data.path);
        if (!isPathInside(canonicalOutputDir, canonicalFile)) continue;
        const info = await stat(canonicalFile);
        if (!info.isFile()) continue;
        artifacts.push({
          ...parsed.data as ArtifactMetadata,
          path: canonicalFile,
          kind: parsed.data.kind ?? this.category,
        });
      } catch {
        // Ignore incomplete or externally modified sidecars.
      }
    }
    artifacts.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    return typeof limit === "number" ? artifacts.slice(0, limit) : artifacts;
  }

  async get(id: string): Promise<ArtifactMetadata> {
    const artifacts = await this.list();
    const artifact = artifacts.find((item) => item.id === id);
    if (!artifact) throw new StudioError("ARTIFACT_NOT_FOUND", "未找到音频资产。");
    return artifact;
  }

  async remove(id: string): Promise<void> {
    const artifact = await this.get(id);
    const canonicalOutputDir = await realpath(this.outputDir).catch(() => this.outputDir);
    const canonicalFile = await realpath(artifact.path).catch(() => artifact.path);
    if (!isPathInside(canonicalOutputDir, canonicalFile)) {
      throw new StudioError("PATH_NOT_ALLOWED", "音频路径无效。");
    }
    const { unlink } = await import("node:fs/promises");
    await unlink(canonicalFile).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await unlink(`${canonicalFile}.json`).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}
