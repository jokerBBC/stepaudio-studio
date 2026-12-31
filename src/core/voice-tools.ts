import { randomUUID } from "node:crypto";
import { StudioError, retryAfterSeconds, safeRequestId } from "./errors.js";
import { errorType, mapHttpError, upstreamUnavailable } from "./client.js";
import { requireApiKey, type ConfigStore, type CredentialStore } from "./config.js";
import type { CustomVoiceStore } from "./custom-voices.js";
import type { VoicePreviewStore } from "./previews.js";
import { GEN_MODEL, TTS_MODEL, type CustomVoiceRecord } from "../shared/types.js";

interface VoiceToolsOptions {
  config: ConfigStore;
  credentials: CredentialStore;
  customVoices: CustomVoiceStore;
  previews: VoicePreviewStore;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export class VoiceTools {
  readonly #config: ConfigStore;
  readonly #credentials: CredentialStore;
  readonly #customVoices: CustomVoiceStore;
  readonly #previews: VoicePreviewStore;
  readonly #env: NodeJS.ProcessEnv;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: VoiceToolsOptions) {
    this.#config = options.config;
    this.#credentials = options.credentials;
    this.#customVoices = options.customVoices;
    this.#previews = options.previews;
    this.#env = options.env ?? process.env;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? 120_000;
  }

  async clonePreview(input: {
    bytes: Uint8Array;
    filename: string;
    text?: string;
    sampleText: string;
    name: string;
    description: string;
    language: string;
    confirmPaidApi: boolean;
  }): Promise<{ voice: CustomVoiceRecord; fileId: string }> {
    const extension = input.filename.split(".").pop()?.toLowerCase();
    if (extension !== "mp3" && extension !== "wav") {
      throw new StudioError("UNSUPPORTED_MEDIA_TYPE", "音色克隆仅支持 mp3、wav 参考音频。");
    }
    if (input.bytes.byteLength === 0 || input.bytes.byteLength > 128 * 1024 * 1024) {
      throw new StudioError("FILE_TOO_LARGE", "参考音频必须非空且小于 128 MB。");
    }
    const { apiKey, snapshot } = this.#auth(input.confirmPaidApi);
    const fileId = await this.#upload(apiKey, snapshot.baseUrl, input.bytes, input.filename, extension);
    const body: Record<string, unknown> = {
      model: TTS_MODEL,
      file_id: fileId,
      sample_text: input.sampleText,
      response_format: "wav",
    };
    if (input.text !== undefined) body["text"] = input.text;
    const payload = await this.#json(`${snapshot.baseUrl}/audio/voices/preview`, apiKey, body);
    const audio = payload["sample_audio"];
    if (typeof audio !== "string" || !audio) {
      throw new StudioError("UPSTREAM_INVALID_RESPONSE", "克隆试听响应缺少音频。");
    }
    const bytes = Buffer.from(audio, "base64");
    if (!bytes.byteLength || bytes.byteLength > 100 * 1024 * 1024) {
      throw new StudioError("RESULT_TOO_LARGE", "克隆试听音频为空或超过 100 MB。");
    }
    const voiceId = `voice-${randomUUID()}`;
    await this.#previews.save(voiceId, "wav", bytes);
    const voice = await this.#customVoices.add({
      id: voiceId,
      name: input.name,
      description: input.description,
      sampleText: input.sampleText,
      source: "cloned",
      usableForTts: false,
      language: input.language,
      createdAt: new Date().toISOString(),
    });
    return { voice, fileId };
  }

  async cloneCreate(input: {
    fileId: string;
    text?: string;
    name: string;
    description: string;
    language: string;
    previewVoiceId?: string;
    confirmCreate: boolean;
    confirmPaidApi: boolean;
  }): Promise<CustomVoiceRecord> {
    if (!input.confirmCreate) {
      throw new StudioError(
        "PAID_API_CONFIRMATION_REQUIRED",
        "创建正式克隆音色可能收费；请显式设置 confirm_create=true。",
      );
    }
    const { apiKey, snapshot } = this.#auth(input.confirmPaidApi);
    const body: Record<string, unknown> = { model: TTS_MODEL, file_id: input.fileId };
    if (input.text !== undefined) body["text"] = input.text;
    const payload = await this.#json(`${snapshot.baseUrl}/audio/voices`, apiKey, body);
    const upstreamId = payload["id"];
    if (typeof upstreamId !== "string" || !upstreamId) {
      throw new StudioError("UPSTREAM_INVALID_RESPONSE", "克隆创建响应缺少音色 ID。");
    }
    if (input.previewVoiceId) {
      return this.#customVoices.update(input.previewVoiceId, {
        upstreamId,
        usableForTts: true,
        name: input.name,
        description: input.description,
        language: input.language,
      });
    }
    return this.#customVoices.add({
      id: `voice-${randomUUID()}`,
      upstreamId,
      name: input.name,
      description: input.description,
      sampleText: "",
      source: "cloned",
      usableForTts: true,
      language: input.language,
      createdAt: new Date().toISOString(),
    });
  }

  async designPreview(input: {
    name: string;
    description: string;
    sampleText: string;
    language: string;
    officialVoiceId?: string;
    confirmPaidApi: boolean;
  }): Promise<CustomVoiceRecord> {
    const { apiKey, snapshot } = this.#auth(input.confirmPaidApi);
    let bytes: Uint8Array;
    if (input.officialVoiceId) {
      const response = await this.#request(`${snapshot.baseUrl}/audio/speech`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "audio/*" },
        body: JSON.stringify({
          model: TTS_MODEL,
          voice: input.officialVoiceId,
          input: input.sampleText,
          instruction: input.description,
          response_format: "wav",
        }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        throw mapHttpError(response.status, errorType(await response.text().catch(() => "")), snapshot.authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      bytes = new Uint8Array(await response.arrayBuffer());
    } else {
      const roleName = "音色";
      const response = await this.#request(`${snapshot.baseUrl}/audio/generate`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "audio/*" },
        body: JSON.stringify({
          model: GEN_MODEL,
          task: "text_to_audio",
          roles: [{ name: roleName, description: input.description }],
          scripts: [{ speaker: roleName, text: input.sampleText }],
          response_format: "wav",
        }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        throw mapHttpError(response.status, errorType(await response.text().catch(() => "")), snapshot.authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (!bytes.byteLength || bytes.byteLength > 100 * 1024 * 1024) {
      throw new StudioError("RESULT_TOO_LARGE", "设计试听音频为空或超过 100 MB。");
    }
    const voiceId = `voice-${randomUUID()}`;
    await this.#previews.save(voiceId, "wav", bytes);
    return this.#customVoices.add({
      id: voiceId,
      name: input.name,
      description: input.description,
      sampleText: input.sampleText,
      source: "designed",
      usableForTts: Boolean(input.officialVoiceId),
      language: input.language,
      createdAt: new Date().toISOString(),
      ...(input.officialVoiceId ? { upstreamId: input.officialVoiceId } : {}),
    });
  }

  async testVoice(input: {
    voiceId: string;
    sampleText: string;
    confirmPaidApi: boolean;
  }): Promise<CustomVoiceRecord> {
    const voice = this.#customVoices.get(input.voiceId);
    if (!voice.usableForTts || !voice.upstreamId) {
      throw new StudioError("INVALID_INPUT", "该音色尚未绑定可用的官方音色 ID。");
    }
    const { apiKey, snapshot } = this.#auth(input.confirmPaidApi);
    const response = await this.#request(`${snapshot.baseUrl}/audio/speech`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        accept: "audio/*",
      },
      body: JSON.stringify({
        model: TTS_MODEL,
        voice: voice.upstreamId,
        input: input.sampleText,
        response_format: "wav",
      }),
      signal: AbortSignal.timeout(this.#timeoutMs),
    });
    const requestId = safeRequestId(response.headers.get("x-request-id"));
    if (!response.ok) {
      throw mapHttpError(response.status, errorType(await response.text().catch(() => "")), snapshot.authMode, {
        requestId,
        retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
      });
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > 100 * 1024 * 1024) {
      throw new StudioError("RESULT_TOO_LARGE", "音色测试音频为空或超过 100 MB。");
    }
    await this.#previews.save(voice.id, "wav", bytes);
    return voice;
  }

  async #request(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    try {
      return await this.#fetch(input, init);
    } catch (error) {
      throw upstreamUnavailable("无法连接 StepAudio 服务，请检查网络后重试。", error);
    }
  }

  #auth(confirmPaidApi: boolean) {
    const config = this.#config.get();
    const { apiKey, snapshot } = requireApiKey(config, this.#env, this.#credentials.getKey());
    if (snapshot.route === "pay_as_you_go" && !confirmPaidApi) {
      throw new StudioError(
        "PAID_API_CONFIRMATION_REQUIRED",
        "按量付费 API 可能产生真实费用；请显式设置 confirm_paid_api=true 后重试。",
      );
    }
    return { apiKey, snapshot };
  }

  async #upload(apiKey: string, baseUrl: string, bytes: Uint8Array, filename: string, extension: string): Promise<string> {
    const form = new FormData();
    form.append("purpose", "storage");
    form.append("file", new Blob([Buffer.from(bytes)], { type: extension === "mp3" ? "audio/mpeg" : "audio/wav" }), filename);
    const response = await this.#request(`${baseUrl}/files`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(this.#timeoutMs),
    });
    const requestId = safeRequestId(response.headers.get("x-request-id"));
    if (!response.ok) {
      throw mapHttpError(response.status, errorType(await response.text().catch(() => "")), "host_login", {
        requestId,
        retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
      });
    }
    const payload = asRecord(await response.json().catch(() => undefined));
    const id = payload?.["id"];
    if (typeof id !== "string" || !id) throw new StudioError("UPSTREAM_INVALID_RESPONSE", "文件上传响应缺少 file_id。", { requestId });
    return id;
  }

  async #json(url: string, apiKey: string, body: unknown): Promise<Record<string, unknown>> {
    const response = await this.#request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.#timeoutMs),
    });
    const requestId = safeRequestId(response.headers.get("x-request-id"));
    if (!response.ok) {
      throw mapHttpError(response.status, errorType(await response.text().catch(() => "")), "host_login", {
        requestId,
        retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
      });
    }
    const payload = asRecord(await response.json().catch(() => undefined));
    if (!payload) throw new StudioError("UPSTREAM_INVALID_RESPONSE", "上游响应格式无效。", { requestId });
    return payload;
  }
}
