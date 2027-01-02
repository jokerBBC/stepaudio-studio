import { ZodError } from "zod";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { ArtifactStore, ConfigStore, CredentialStore, requireApiKey, resolveAuth } from "./config.js";
import { StepAudioClient } from "./client.js";
import { StudioError } from "./errors.js";
import { VoiceCatalog } from "./voices.js";
import { previewExtensionForMime, VoicePreviewStore, type VoicePreview } from "./previews.js";
import { JobStore } from "./jobs.js";
import { TranscriptStore } from "./transcripts.js";
import { MusicClient } from "./music.js";
import { AsrClient, type AsrOptions } from "./asr.js";
import {
  accountFingerprint,
  CustomVoiceStore,
  recordMatchesScope,
  type VoiceScope,
} from "./custom-voices.js";
import { VoiceTools } from "./voice-tools.js";
import type { TtsWebSocketFactory } from "./tts-stream.js";
import {
  asrFileSchema,
  asrWebSchema,
  genInputSchema,
  musicQuerySchema,
  musicSubmitSchema,
  settingsInputSchema,
  ttsInputSchema,
  voicesQuerySchema,
  voiceCloneCreateSchema,
  voiceCloneFileSchema,
  voiceCloneWebSchema,
  voiceDesignSchema,
  voiceTestSchema,
  type TtsInputDto,
  type MusicSubmitDto,
  type AsrFileDto,
  type AsrWebDto,
} from "../shared/schemas.js";
import type {
  ArtifactKind,
  ArtifactMetadata,
  AuthSnapshot,
  CustomVoiceRecord,
  PublicConfig,
  GenInput,
  MusicJob,
  MusicInput,
  PublicMusicJob,
  TtsInput,
  Voice,
} from "../shared/types.js";

export class Studio {
  readonly config: ConfigStore;
  readonly credentials: CredentialStore;
  readonly voices = new VoiceCatalog();
  readonly previews: VoicePreviewStore;
  readonly customPreviews: VoicePreviewStore;
  readonly jobs: JobStore;
  readonly transcripts: TranscriptStore;
  readonly client: StepAudioClient;
  readonly music: MusicClient;
  readonly asr: AsrClient;
  readonly customVoices: CustomVoiceStore;
  readonly voiceTools: VoiceTools;
  readonly #env: NodeJS.ProcessEnv;
  readonly #fetchImpl: typeof fetch;
  readonly #officialPreviewCache = new Map<string, { bytes: Buffer; mimeType: string; expiresAt: number }>();
  #officialPreviewCacheBytes = 0;

  constructor(options: {
    home?: string;
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    webSocketFactory?: TtsWebSocketFactory;
  } = {}) {
    this.#env = options.env ?? process.env;
    this.#fetchImpl = options.fetchImpl ?? fetch;
    this.config = new ConfigStore(options.home);
    this.credentials = new CredentialStore(this.config.credentialsPath);
    this.previews = new VoicePreviewStore(this.config.home);
    this.customPreviews = new VoicePreviewStore(this.config.home, "voice-previews");
    this.jobs = new JobStore(this.config.home);
    this.transcripts = new TranscriptStore(this.config.home);
    this.customVoices = new CustomVoiceStore(this.config.home);
    this.client = new StepAudioClient({
      config: this.config,
      credentials: this.credentials,
      artifacts: (outputDir, kind) => new ArtifactStore(outputDir, kind),
      ...(options.env ? { env: options.env } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.webSocketFactory ? { webSocketFactory: options.webSocketFactory } : {}),
    });
    this.music = new MusicClient({
      config: this.config,
      credentials: this.credentials,
      jobs: this.jobs,
      artifacts: (outputDir, kind) => new ArtifactStore(outputDir, kind),
      ...(options.env ? { env: options.env } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
    this.asr = new AsrClient({
      config: this.config,
      credentials: this.credentials,
      transcripts: this.transcripts,
      ...(options.env ? { env: options.env } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
    this.voiceTools = new VoiceTools({
      config: this.config,
      credentials: this.credentials,
      customVoices: this.customVoices,
      customPreviews: this.customPreviews,
      ...(options.env ? { env: options.env } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
  }

  async initialize(): Promise<void> {
    await this.config.load();
    if (this.config.get().authMode === "independent_api") await this.credentials.load();
    else this.credentials.unload();
    await this.previews.load();
    await this.customPreviews.load();
    await this.migrateLegacyCustomPreviews();
    await this.jobs.load();
    await this.transcripts.load();
    await this.customVoices.load();
  }

  artifactStore(kind: ArtifactKind = "tts"): ArtifactStore {
    return new ArtifactStore(this.config.get().outputDir, kind);
  }

  authSnapshot(): AuthSnapshot {
    const config = this.config.get();
    return resolveAuth(config, this.#env, this.credentials.getKey());
  }

  async publicConfig(): Promise<PublicConfig> {
    return this.config.publicConfig(this.credentials.hasStoredKey);
  }

  private toTtsInput(dto: TtsInputDto): TtsInput {
    const defaults = this.config.get().defaults;
    return {
      text: dto.text,
      voice: dto.voice ?? defaults.voice,
      responseFormat: dto.response_format ?? defaults.responseFormat,
      sampleRate: dto.sample_rate ?? defaults.sampleRate,
      speed: dto.speed,
      volume: dto.volume,
      textNormalization: dto.text_normalization,
      streamFormat: dto.stream_format,
      streamTransport: dto.stream_transport,
      returnUrl: dto.return_url,
      timestamp: dto.timestamp,
      candidateCount: dto.candidate_count,
      confirmPaidApi: dto.confirm_paid_api,
      ...(dto.instruction !== undefined ? { instruction: dto.instruction } : {}),
      ...(dto.pronunciation_map !== undefined
        ? { pronunciationMap: dto.pronunciation_map }
        : {}),
      ...(dto.markdown_filter !== undefined ? { markdownFilter: dto.markdown_filter } : {}),
      ...(dto.output_path !== undefined ? { outputPath: dto.output_path } : {}),
    };
  }

  async synthesize(
    input: unknown,
    signal?: AbortSignal,
    stream?: {
      onAudio?: (chunk: Uint8Array, candidateIndex: number, sequence: number) => void | Promise<void>;
      onSubtitle?: (subtitle: import("../shared/types.js").TtsSubtitle, candidateIndex: number) => void | Promise<void>;
    },
  ) {
    const parsed = ttsInputSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    const ttsInput = this.toTtsInput(parsed.data);
    const region = this.authSnapshot().region;
    if (this.voices.contains(ttsInput.voice) && !this.voices.get(ttsInput.voice, region)) {
      throw new StudioError("INVALID_INPUT", "该官方音色 ID 在当前区域不可用，请手动选择其他音色。");
    }
    return this.client.synthesize(ttsInput, signal, stream);
  }

  async generateGen(input: unknown, signal?: AbortSignal) {
    const parsed = genInputSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    const value = parsed.data;
    const genInput: GenInput = {
      roles: value.roles,
      scripts: value.scripts.map((script) =>
        script.speaker ? { speaker: script.speaker, text: script.text } : { text: script.text },
      ),
      responseFormat: value.response_format,
      speed: value.speed,
      volume: value.volume,
      sampleRate: value.sample_rate,
      textNormalization: value.text_normalization,
      streamFormat: value.stream_format,
      returnUrl: value.return_url,
      confirmPaidApi: value.confirm_paid_api,
      ...(value.instruction !== undefined ? { instruction: value.instruction } : {}),
      ...(value.pronunciation_map !== undefined
        ? { pronunciationMap: value.pronunciation_map }
        : {}),
      ...(value.output_path !== undefined ? { outputPath: value.output_path } : {}),
    };
    return this.client.generateGen(genInput, signal);
  }

  async submitMusic(input: unknown, signal?: AbortSignal) {
    const parsed = musicSubmitSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    return this.music.submit(this.toMusicInput(parsed.data), signal);
  }

  async queryMusic(input: unknown, signal?: AbortSignal) {
    const parsed = musicQuerySchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    return this.music.query(parsed.data.job_id, signal);
  }

  toPublicMusicJob(job: MusicJob): PublicMusicJob {
    const { accountId: _accountId, fingerprint: _fingerprint, ...publicJob } = job;
    return publicJob;
  }

  listMusicJobs(): PublicMusicJob[] {
    return this.jobs.list().map((job) => this.toPublicMusicJob(job));
  }

  async transcribeFile(input: unknown, signal?: AbortSignal) {
    const parsed = asrFileSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    return this.asr.transcribeFile(parsed.data.file_path, this.toAsrOptions(parsed.data), signal);
  }

  async transcribeWeb(input: unknown) {
    const parsed = asrWebSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    return this.asr.transcribeBase64(
      parsed.data.audio_base64,
      parsed.data.filename,
      this.toAsrOptions(parsed.data),
    );
  }

  listTranscripts() {
    return this.transcripts.list();
  }

  async cloneVoicePreviewFile(input: unknown, signal?: AbortSignal) {
    const parsed = voiceCloneFileSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    const value = parsed.data;
    const filePath = path.resolve(value.file_path);
    let info;
    try {
      info = await stat(filePath);
    } catch (error) {
      throw new StudioError("INVALID_INPUT", "无法读取参考音频路径。", { cause: error });
    }
    if (!info.isFile()) throw new StudioError("INVALID_INPUT", "参考音频路径不是文件。");
    if (info.size > 128 * 1024 * 1024) {
      throw new StudioError("FILE_TOO_LARGE", "参考音频必须小于 128 MB。");
    }
    const bytes = await readFile(filePath);
    return this.voiceTools.clonePreview({
      bytes,
      filename: path.basename(filePath),
      sampleText: value.sample_text,
      name: value.name,
      description: value.description,
      language: value.language,
      confirmPaidApi: value.confirm_paid_api,
      ...(signal ? { signal } : {}),
      ...(value.text !== undefined ? { text: value.text } : {}),
    });
  }

  async cloneVoicePreviewWeb(input: unknown, signal?: AbortSignal) {
    const parsed = voiceCloneWebSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    const value = parsed.data;
    const normalized = value.audio_base64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
      throw new StudioError("INVALID_INPUT", "参考音频 Base64 无效。");
    }
    return this.voiceTools.clonePreview({
      bytes: Buffer.from(normalized, "base64"),
      filename: value.filename,
      sampleText: value.sample_text,
      name: value.name,
      description: value.description,
      language: value.language,
      confirmPaidApi: value.confirm_paid_api,
      ...(signal ? { signal } : {}),
      ...(value.text !== undefined ? { text: value.text } : {}),
    });
  }

  async cloneVoiceCreate(input: unknown, signal?: AbortSignal) {
    const parsed = voiceCloneCreateSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    const value = parsed.data;
    return this.voiceTools.cloneCreate({
      fileId: value.file_id,
      name: value.name,
      description: value.description,
      language: value.language,
      confirmCreate: value.confirm_create,
      confirmPaidApi: value.confirm_paid_api,
      ...(signal ? { signal } : {}),
      ...(value.text !== undefined ? { text: value.text } : {}),
      ...(value.preview_voice_id !== undefined ? { previewVoiceId: value.preview_voice_id } : {}),
    });
  }

  async designVoicePreview(input: unknown, signal?: AbortSignal) {
    const parsed = voiceDesignSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    const value = parsed.data;
    return this.voiceTools.designPreview({
      name: value.name,
      description: value.description,
      sampleText: value.sample_text,
      language: value.language,
      confirmPaidApi: value.confirm_paid_api,
      ...(signal ? { signal } : {}),
      ...(value.official_voice_id !== undefined ? { officialVoiceId: value.official_voice_id } : {}),
    });
  }

  async testCustomVoice(input: unknown, signal?: AbortSignal) {
    const parsed = voiceTestSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    return this.voiceTools.testVoice({
      voiceId: parsed.data.voice_id,
      sampleText: parsed.data.sample_text,
      confirmPaidApi: parsed.data.confirm_paid_api,
      ...(signal ? { signal } : {}),
    });
  }

  async deleteCustomVoice(id: string, options: { draftOnly?: boolean } = {}): Promise<void> {
    this.scopedCustomVoice(id);
    await this.customVoices.remove(id, options);
    try {
      await this.customPreviews.remove(id);
    } catch {
      // The record is already gone; a leftover preview file cannot be served.
    }
  }

  async voicePreview(voiceId: string): Promise<VoicePreview> {
    const custom = this.customVoices.find(voiceId);
    if (custom) {
      const scope = this.voiceScope();
      if (!scope || !recordMatchesScope(custom, scope)) {
        throw new StudioError("ARTIFACT_NOT_FOUND", "该音色暂无试听音频。");
      }
      return this.customPreviews.get(voiceId);
    }
    if (!this.voices.contains(voiceId)) throw new StudioError("ARTIFACT_NOT_FOUND", "该音色暂无试听音频。");
    const regionalKey = `${voiceId}__${this.authSnapshot().region}`;
    if (this.previews.available(regionalKey)) {
      try {
        return await this.previews.get(regionalKey);
      } catch (error) {
        if (!(error instanceof StudioError) || error.code !== "ARTIFACT_NOT_FOUND") throw error;
      }
    }
    return this.previews.get(voiceId);
  }

  toPublicCustomVoice(record: CustomVoiceRecord): Omit<CustomVoiceRecord, "accountFingerprint"> {
    const { accountFingerprint: _accountFingerprint, ...publicRecord } = record;
    return publicRecord;
  }

  private async migrateLegacyCustomPreviews(): Promise<void> {
    for (const id of this.previews.keys()) {
      if (!/^voice-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) continue;
      try {
        const preview = await this.previews.get(id);
        const extension = previewExtensionForMime(preview.mimeType);
        if (!extension) continue;
        await this.customPreviews.save(id, extension, await readFile(preview.path));
        await this.previews.remove(id);
      } catch {
        // Leave legacy entries in place; voicePreview no longer serves them.
      }
    }
  }

  private voiceScope(): VoiceScope | undefined {
    try {
      const { apiKey, snapshot } = requireApiKey(this.config.get(), this.#env, this.credentials.getKey());
      return { region: snapshot.region, accountFingerprint: accountFingerprint(apiKey) };
    } catch {
      return undefined;
    }
  }

  private scopedCustomVoice(id: string) {
    const voice = this.customVoices.find(id);
    const scope = this.voiceScope();
    if (!voice || !scope || !recordMatchesScope(voice, scope)) {
      throw new StudioError("ARTIFACT_NOT_FOUND", "未找到自定义音色。");
    }
    return voice;
  }

  private toAsrOptions(dto: AsrFileDto | AsrWebDto): AsrOptions {
    return {
      model: dto.model,
      language: dto.language,
      hotwords: dto.hotwords,
      enableItn: dto.enable_itn,
      enableTimestamp: dto.enable_timestamp,
      disableVad: dto.disable_vad,
      pcmRate: dto.pcm_rate,
      pcmBits: dto.pcm_bits,
      pcmChannel: dto.pcm_channel,
      confirmPaidApi: dto.confirm_paid_api,
      ...(dto.format_type !== undefined ? { formatType: dto.format_type } : {}),
    };
  }

  private toMusicInput(dto: MusicSubmitDto): MusicInput {
    return {
      caption: dto.caption,
      instrumental: dto.instrumental,
      responseFormat: dto.response_format,
      sampleRate: dto.sample_rate,
      lyricsRewrite: dto.lyrics_rewrite,
      disableCaptionRewrite: dto.disable_caption_rewrite,
      maxTokens: dto.max_tokens,
      temperature: dto.temperature,
      topK: dto.top_k,
      topP: dto.top_p,
      repetitionPenalty: dto.repetition_penalty,
      confirmPaidApi: dto.confirm_paid_api,
      ...(dto.lyrics !== undefined ? { lyrics: dto.lyrics } : {}),
      ...(dto.title !== undefined ? { title: dto.title } : {}),
      ...(dto.bit_rate !== undefined ? { bitRate: dto.bit_rate } : {}),
    };
  }

  listVoices(input: unknown = {}): Voice[] {
    const parsed = voicesQuerySchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    const region = this.authSnapshot().region;
    const scope = this.voiceScope();
    const builtins = this.voices.list(parsed.data.query, region).map((voice) => {
      const regionalPreview = this.previews.available(`${voice.id}__${region}`);
      const { previewUrl, ...rest } = voice;
      return {
        ...rest,
        ...(regionalPreview || !previewUrl ? {} : { previewUrl }),
        usableForTts: true,
        previewAvailable: regionalPreview || this.previews.available(voice.id),
      };
    });
    const custom = (scope ? this.customVoices.list().filter((voice) => recordMatchesScope(voice, scope)) : [])
      .filter((voice) => {
        const query = parsed.data.query?.toLocaleLowerCase();
        const sourceTags = voice.source === "designed"
          ? ["voice-design", "声音设计", "voice design"]
          : ["voice-clone", "声音克隆", "voice clone"];
        return !query || [voice.id, voice.upstreamId, voice.name, voice.description, voice.source, voice.language, ...sourceTags]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(query);
      })
      .map((voice) => ({
        id: voice.id,
        ...(voice.upstreamId ? { upstreamId: voice.upstreamId } : {}),
        name: voice.name,
        description: voice.description,
        languages: [voice.language],
        tags: [voice.source === "designed" ? "voice-design" : "voice-clone"],
        sampleText: voice.sampleText,
        source: voice.source,
        usableForTts: voice.usableForTts,
        createdAt: voice.createdAt,
        previewAvailable: this.customPreviews.available(voice.id),
      }));
    return [...builtins, ...custom];
  }

  async officialVoicePreview(id: string, signal?: AbortSignal): Promise<{ bytes: Buffer; mimeType: string }> {
    const region = this.authSnapshot().region;
    const cacheKey = `${region}:${id}`;
    const cached = this.#officialPreviewCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { bytes: cached.bytes, mimeType: cached.mimeType };
    if (cached) {
      this.#officialPreviewCache.delete(cacheKey);
      this.#officialPreviewCacheBytes -= cached.bytes.length;
    }
    const previewUrl = this.voices.officialPreviewUrl(id, region);
    if (!previewUrl) throw new StudioError("ARTIFACT_NOT_FOUND", "该音色没有可用的官方试听。");
    let url: URL;
    try {
      url = new URL(previewUrl);
    } catch (error) {
      throw new StudioError("INVALID_CONFIG", "官方试听地址无效。", { cause: error });
    }
    const allowedHosts = new Set([
      "static-openapi.stepfun.com",
      "static-openapi.stepfun.ai",
      "platform.stepfun.com",
      "platform.stepfun.ai",
    ]);
    if (url.protocol !== "https:" || !allowedHosts.has(url.hostname) || url.port || url.username || url.password) {
      throw new StudioError("INVALID_CONFIG", "官方试听地址不在允许列表内。");
    }
    try {
      const response = await this.#fetchImpl(url, {
        redirect: "error",
        signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]),
      });
      const cancelBody = async () => {
        await response.body?.cancel().catch(() => undefined);
      };
      if (!response.ok) {
        await cancelBody();
        throw new Error(`official preview HTTP ${response.status}`);
      }
      const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
      if (!["audio/mpeg", "audio/wav", "audio/flac", "audio/ogg", "audio/mp4", "audio/aac", "audio/webm", "audio/opus"].includes(mimeType)) {
        await cancelBody();
        throw new Error("official preview content type is not allowed audio");
      }
      const length = Number(response.headers.get("content-length") ?? "0");
      if (Number.isFinite(length) && length > 10 * 1024 * 1024) {
        await cancelBody();
        throw new StudioError("RESULT_TOO_LARGE", "官方试听音频超过 10 MB。");
      }
      if (!response.body) throw new Error("official preview response body is empty");
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > 10 * 1024 * 1024) {
            await reader.cancel();
            throw new StudioError("RESULT_TOO_LARGE", "官方试听音频超过 10 MB。");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const bytes = Buffer.concat(chunks, total);
      this.#officialPreviewCache.set(cacheKey, { bytes, mimeType, expiresAt: Date.now() + 300_000 });
      this.#officialPreviewCacheBytes += bytes.length;
      while (this.#officialPreviewCache.size > 32 || this.#officialPreviewCacheBytes > 64 * 1024 * 1024) {
        const oldest = this.#officialPreviewCache.keys().next().value as string | undefined;
        if (!oldest) break;
        const entry = this.#officialPreviewCache.get(oldest)!;
        this.#officialPreviewCache.delete(oldest);
        this.#officialPreviewCacheBytes -= entry.bytes.length;
      }
      return { bytes, mimeType };
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if (signal?.aborted) throw new StudioError("CANCELLED", "官方试听请求已取消。", { cause: error });
      throw new StudioError("UPSTREAM_UNAVAILABLE", "官方试听暂时不可用。", { cause: error });
    }
  }

  async listArtifacts(): Promise<ArtifactMetadata[]> {
    const kinds: ArtifactKind[] = ["tts", "gen", "music"];
    const groups = await Promise.all(kinds.map((kind) => this.artifactStore(kind).list(100)));
    return groups.flat().sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, 200);
  }

  async getArtifact(id: string): Promise<ArtifactMetadata> {
    for (const kind of ["tts", "gen", "music"] as const) {
      try {
        return await this.artifactStore(kind).get(id);
      } catch (error) {
        if ((error as { code?: string }).code !== "ARTIFACT_NOT_FOUND") throw error;
      }
    }
    throw new StudioError("ARTIFACT_NOT_FOUND", "未找到音频资产。");
  }

  async deleteArtifact(id: string): Promise<void> {
    for (const kind of ["tts", "gen", "music"] as const) {
      const store = this.artifactStore(kind);
      try {
        await store.get(id);
      } catch (error) {
        if ((error as { code?: string }).code !== "ARTIFACT_NOT_FOUND") throw error;
        continue;
      }
      await store.remove(id);
      return;
    }
    throw new StudioError("ARTIFACT_NOT_FOUND", "未找到音频资产。");
  }

  async updateSettings(input: unknown): Promise<PublicConfig> {
    const parsed = settingsInputSchema.safeParse(input);
    if (!parsed.success) throw this.validationError(parsed.error);
    const value = parsed.data;
    if (value.clear_api_key && value.api_key) {
      throw new StudioError("INVALID_INPUT", "不能同时设置和清除 API Key。");
    }
    if (value.api_key) await this.credentials.setKey(value.api_key);
    if (value.clear_api_key) await this.credentials.clear();
    await this.config.update({
      ...(value.auth_mode ? { authMode: value.auth_mode } : {}),
      ...(value.route ? { route: value.route } : {}),
      ...(value.region ? { region: value.region } : {}),
      ...(value.base_url !== undefined ? { baseUrl: value.base_url ?? undefined } : {}),
      ...(value.output_dir ? { outputDir: value.output_dir } : {}),
      ...(value.defaults
        ? {
            defaults: {
              ...this.config.get().defaults,
              ...(value.defaults.voice ? { voice: value.defaults.voice } : {}),
              ...(value.defaults.response_format
                ? { responseFormat: value.defaults.response_format }
                : {}),
              ...(value.defaults.sample_rate
                ? { sampleRate: value.defaults.sample_rate }
                : {}),
            },
          }
        : {}),
    });
    return this.publicConfig();
  }

  private validationError(error: ZodError): StudioError {
    const issue = error.issues[0];
    const location = issue?.path.join(".") || "input";
    return new StudioError(
      "INVALID_INPUT",
      `参数无效：${location} ${issue?.message ?? "无法校验"}`,
      {
        reason: issue?.code ? `schema validation failed (${issue.code})` : "schema validation failed",
        details: { issues: error.issues.slice(0, 5).map((item) => ({ path: item.path, message: item.message })) },
      },
    );
  }
}
