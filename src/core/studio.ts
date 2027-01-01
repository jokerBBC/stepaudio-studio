import { ZodError } from "zod";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { ArtifactStore, ConfigStore, CredentialStore, resolveAuth } from "./config.js";
import { StepAudioClient } from "./client.js";
import { StudioError } from "./errors.js";
import { VoiceCatalog } from "./voices.js";
import { VoicePreviewStore } from "./previews.js";
import { JobStore } from "./jobs.js";
import { TranscriptStore } from "./transcripts.js";
import { MusicClient } from "./music.js";
import { AsrClient, type AsrOptions } from "./asr.js";
import { CustomVoiceStore } from "./custom-voices.js";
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
  readonly jobs: JobStore;
  readonly transcripts: TranscriptStore;
  readonly client: StepAudioClient;
  readonly music: MusicClient;
  readonly asr: AsrClient;
  readonly customVoices: CustomVoiceStore;
  readonly voiceTools: VoiceTools;
  readonly #env: NodeJS.ProcessEnv;

  constructor(options: {
    home?: string;
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    webSocketFactory?: TtsWebSocketFactory;
  } = {}) {
    this.#env = options.env ?? process.env;
    this.config = new ConfigStore(options.home);
    this.credentials = new CredentialStore(this.config.credentialsPath);
    this.previews = new VoicePreviewStore(this.config.home);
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
      previews: this.previews,
      ...(options.env ? { env: options.env } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
  }

  async initialize(): Promise<void> {
    await this.config.load();
    if (this.config.get().authMode === "independent_api") await this.credentials.load();
    else this.credentials.unload();
    await this.previews.load();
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
    return this.client.synthesize(this.toTtsInput(parsed.data), signal, stream);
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

  async deleteCustomVoice(id: string): Promise<void> {
    await this.customVoices.remove(id);
    await this.previews.remove(id);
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
    const builtins = this.voices.list(parsed.data.query).map((voice) => ({
      ...voice,
      usableForTts: true,
      previewAvailable: this.previews.has(voice.id),
    }));
    const custom = this.customVoices.list()
      .filter((voice) => {
        const query = parsed.data.query?.toLocaleLowerCase();
        return !query || [voice.id, voice.upstreamId, voice.name, voice.description, voice.source]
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
        tags: [voice.source === "designed" ? "声音设计" : "声音克隆"],
        sampleText: voice.sampleText,
        source: voice.source,
        usableForTts: voice.usableForTts,
        previewAvailable: this.previews.has(voice.id),
      }));
    return [...builtins, ...custom];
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
