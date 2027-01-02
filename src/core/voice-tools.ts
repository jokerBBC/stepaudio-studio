import { randomUUID } from "node:crypto";
import { StudioError, retryAfterSeconds, safeRequestId } from "./errors.js";
import { errorType, mapHttpError, upstreamUnavailable } from "./client.js";
import { requireApiKey, type ConfigStore, type CredentialStore } from "./config.js";
import {
  accountFingerprint,
  recordMatchesScope,
  type CustomVoiceStore,
  type VoiceScope,
} from "./custom-voices.js";
import type { VoicePreviewStore } from "./previews.js";
import { GEN_MODEL, TTS_MODEL, type AuthSnapshot, type CustomVoiceRecord } from "../shared/types.js";

interface VoiceToolsOptions {
  config: ConfigStore;
  credentials: CredentialStore;
  customVoices: CustomVoiceStore;
  customPreviews: VoicePreviewStore;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

async function readJsonRecord(response: Response): Promise<Record<string, unknown> | undefined> {
  try {
    return asRecord(await response.json());
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function publicFilesBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/step_plan\/v1$/, "/v1");
}

export class VoiceTools {
  readonly #config: ConfigStore;
  readonly #credentials: CredentialStore;
  readonly #customVoices: CustomVoiceStore;
  readonly #customPreviews: VoicePreviewStore;
  readonly #env: NodeJS.ProcessEnv;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: VoiceToolsOptions) {
    this.#config = options.config;
    this.#credentials = options.credentials;
    this.#customVoices = options.customVoices;
    this.#customPreviews = options.customPreviews;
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
    signal?: AbortSignal;
  }): Promise<{ voice: CustomVoiceRecord; fileId: string }> {
    const extension = input.filename.split(".").pop()?.toLowerCase();
    if (extension !== "mp3" && extension !== "wav") {
      throw new StudioError("UNSUPPORTED_MEDIA_TYPE", "音色克隆仅支持 mp3、wav 参考音频。");
    }
    if (input.bytes.byteLength === 0 || input.bytes.byteLength > 128 * 1024 * 1024) {
      throw new StudioError("FILE_TOO_LARGE", "参考音频必须非空且小于 128 MB。");
    }
    const { apiKey, snapshot } = this.#auth(input.confirmPaidApi);
    const scope = this.#scope(apiKey, snapshot);
    const fileId = await this.#upload(apiKey, publicFilesBaseUrl(snapshot.baseUrl), input.bytes, input.filename, extension, snapshot.authMode, input.signal);
    const body: Record<string, unknown> = {
      model: TTS_MODEL,
      file_id: fileId,
      sample_text: input.sampleText,
      response_format: "wav",
    };
    if (input.text !== undefined) body["text"] = input.text;
    const payload = await this.#json(`${snapshot.baseUrl}/audio/voices/preview`, apiKey, body, snapshot.authMode, input.signal);
    const audio = payload["sample_audio"];
    if (typeof audio !== "string" || !audio) {
      throw new StudioError("UPSTREAM_INVALID_RESPONSE", "克隆试听响应缺少音频。");
    }
    const bytes = Buffer.from(audio, "base64");
    if (!bytes.byteLength || bytes.byteLength > 100 * 1024 * 1024) {
      throw new StudioError("RESULT_TOO_LARGE", "克隆试听音频为空或超过 100 MB。");
    }
    const voiceId = `voice-${randomUUID()}`;
    await this.#customPreviews.save(voiceId, "wav", bytes);
    const voice = await this.#customVoices.add({
      id: voiceId,
      name: input.name,
      description: input.description,
      sampleText: input.sampleText,
      source: "cloned",
      usableForTts: false,
      language: input.language,
      createdAt: new Date().toISOString(),
      region: scope.region,
      accountFingerprint: scope.accountFingerprint,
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
    signal?: AbortSignal;
  }): Promise<CustomVoiceRecord> {
    if (!input.confirmCreate) {
      throw new StudioError(
        "PAID_API_CONFIRMATION_REQUIRED",
        "创建正式克隆音色可能收费；请显式设置 confirm_create=true。",
      );
    }
    const { apiKey, snapshot } = this.#auth(input.confirmPaidApi);
    const scope = this.#scope(apiKey, snapshot);
    const preview = input.previewVoiceId ? this.#scopedCustomVoice(input.previewVoiceId, scope) : undefined;
    if (preview && (preview.source !== "cloned" || preview.usableForTts || preview.upstreamId)) {
      throw new StudioError("INVALID_INPUT", "preview_voice_id 必须是尚未绑定的克隆试听音色。");
    }
    const body: Record<string, unknown> = { model: TTS_MODEL, file_id: input.fileId };
    if (input.text !== undefined) body["text"] = input.text;
    const payload = await this.#json(`${snapshot.baseUrl}/audio/voices`, apiKey, body, snapshot.authMode, input.signal);
    const upstreamId = payload["id"];
    if (typeof upstreamId !== "string" || !upstreamId) {
      throw new StudioError("UPSTREAM_INVALID_RESPONSE", "克隆创建响应缺少音色 ID。");
    }
    if (input.previewVoiceId) {
      try {
        return await this.#customVoices.update(input.previewVoiceId, {
          upstreamId,
          usableForTts: true,
          name: input.name,
          description: input.description,
          language: input.language,
        });
      } catch (error) {
        if (this.#customVoices.find(input.previewVoiceId)) {
          throw new StudioError(
            "INTERNAL",
            `音色已创建但本地保存失败；请记录 upstream_voice_id=${upstreamId} 后重试。`,
            { cause: error },
          );
        }
        try {
          return await this.#customVoices.add({
            id: `voice-${randomUUID()}`,
            upstreamId,
            name: input.name,
            description: input.description,
            sampleText: preview?.sampleText ?? "",
            source: "cloned",
            usableForTts: true,
            language: input.language,
            createdAt: new Date().toISOString(),
            region: scope.region,
            accountFingerprint: scope.accountFingerprint,
          });
        } catch (fallbackError) {
          throw new StudioError(
            "INTERNAL",
            `音色已创建但本地保存失败；请记录 upstream_voice_id=${upstreamId} 后重试。`,
            { cause: fallbackError },
          );
        }
      }
    }
    try {
      return await this.#customVoices.add({
        id: `voice-${randomUUID()}`,
        upstreamId,
        name: input.name,
        description: input.description,
        sampleText: "",
        source: "cloned",
        usableForTts: true,
        language: input.language,
        createdAt: new Date().toISOString(),
        region: scope.region,
        accountFingerprint: scope.accountFingerprint,
      });
    } catch (error) {
      throw new StudioError(
        "INTERNAL",
        `音色已创建但本地保存失败；请记录 upstream_voice_id=${upstreamId} 后重试。`,
        { cause: error },
      );
    }
  }

  async designPreview(input: {
    name: string;
    description: string;
    sampleText: string;
    language: string;
    officialVoiceId?: string;
    confirmPaidApi: boolean;
    signal?: AbortSignal;
  }): Promise<CustomVoiceRecord> {
    const { apiKey, snapshot } = this.#auth(input.confirmPaidApi);
    const scope = this.#scope(apiKey, snapshot);
    let bytes: Uint8Array;
    if (input.officialVoiceId) {
      bytes = await this.#request(`${snapshot.baseUrl}/audio/speech`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "audio/*" },
        body: JSON.stringify({
          model: TTS_MODEL,
          voice: input.officialVoiceId,
          input: input.sampleText,
          instruction: input.description,
          response_format: "wav",
        }),
      }, input.signal, async (response) => {
        const requestId = safeRequestId(response.headers.get("x-request-id"));
        if (!response.ok) {
          throw mapHttpError(response.status, errorType(await response.text()), snapshot.authMode, {
            requestId,
            retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
          });
        }
        return new Uint8Array(await response.arrayBuffer());
      });
    } else {
      const roleName = "音色";
      bytes = await this.#request(`${snapshot.baseUrl}/audio/generate`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "audio/*" },
        body: JSON.stringify({
          model: GEN_MODEL,
          task: "text_to_audio",
          roles: [{ name: roleName, description: input.description }],
          scripts: [{ speaker: roleName, text: input.sampleText }],
          response_format: "wav",
        }),
      }, input.signal, async (response) => {
        const requestId = safeRequestId(response.headers.get("x-request-id"));
        if (!response.ok) {
          throw mapHttpError(response.status, errorType(await response.text()), snapshot.authMode, {
            requestId,
            retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
          });
        }
        return new Uint8Array(await response.arrayBuffer());
      });
    }
    if (!bytes.byteLength || bytes.byteLength > 100 * 1024 * 1024) {
      throw new StudioError("RESULT_TOO_LARGE", "设计试听音频为空或超过 100 MB。");
    }
    const existing = input.officialVoiceId ? this.#customVoices.findByUpstream(input.officialVoiceId, scope) : undefined;
    const voiceId = existing?.id ?? `voice-${randomUUID()}`;
    await this.#customPreviews.save(voiceId, "wav", bytes);
    if (existing) {
      return this.#customVoices.update(voiceId, {
        name: input.name,
        description: input.description,
        sampleText: input.sampleText,
        language: input.language,
        usableForTts: true,
      });
    }
    const record = await this.#customVoices.add({
      id: voiceId,
      name: input.name,
      description: input.description,
      sampleText: input.sampleText,
      source: "designed",
      usableForTts: Boolean(input.officialVoiceId),
      language: input.language,
      createdAt: new Date().toISOString(),
      region: scope.region,
      accountFingerprint: scope.accountFingerprint,
      ...(input.officialVoiceId ? { upstreamId: input.officialVoiceId } : {}),
    });
    if (record.id !== voiceId) await this.#customPreviews.remove(voiceId).catch(() => undefined);
    return record;
  }

  async testVoice(input: {
    voiceId: string;
    sampleText: string;
    confirmPaidApi: boolean;
    signal?: AbortSignal;
  }): Promise<CustomVoiceRecord> {
    const { apiKey, snapshot } = this.#auth(input.confirmPaidApi);
    const scope = this.#scope(apiKey, snapshot);
    const voice = this.#scopedCustomVoice(input.voiceId, scope);
    if (!voice.usableForTts || !voice.upstreamId) {
      throw new StudioError("INVALID_INPUT", "该音色尚未绑定可用的官方音色 ID。");
    }
    const bytes = await this.#request(`${snapshot.baseUrl}/audio/speech`, {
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
    }, input.signal, async (response) => {
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        throw mapHttpError(response.status, errorType(await response.text()), snapshot.authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      return new Uint8Array(await response.arrayBuffer());
    });
    if (!bytes.byteLength || bytes.byteLength > 100 * 1024 * 1024) {
      throw new StudioError("RESULT_TOO_LARGE", "音色测试音频为空或超过 100 MB。");
    }
    await this.#customPreviews.save(voice.id, "wav", bytes);
    return voice;
  }

  async #request<T>(
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    signal: AbortSignal | undefined,
    consume: (response: Response) => Promise<T>,
  ): Promise<T> {
    if (signal?.aborted) {
      throw new StudioError("CANCELLED", "请求已取消；取消本地等待不保证上游不计费。");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), this.#timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await this.#fetch(input, { ...init, signal: controller.signal });
      return await consume(response);
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if (signal?.aborted) {
        throw new StudioError("CANCELLED", "请求已取消；取消本地等待不保证上游不计费。");
      }
      if (controller.signal.aborted || (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))) {
        throw new StudioError("UPSTREAM_UNAVAILABLE", "StepAudio 请求超时，请稍后重试。", {
          retryable: true,
          reason: "request timeout",
          cause: error,
        });
      }
      throw upstreamUnavailable("无法连接 StepAudio 服务，请检查网络后重试。", error);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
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

  #scope(apiKey: string, snapshot: AuthSnapshot): VoiceScope {
    return { region: snapshot.region, accountFingerprint: accountFingerprint(apiKey) };
  }

  #scopedCustomVoice(id: string, scope: VoiceScope): CustomVoiceRecord {
    const voice = this.#customVoices.find(id);
    if (!voice || !recordMatchesScope(voice, scope)) {
      throw new StudioError("ARTIFACT_NOT_FOUND", "未找到自定义音色。");
    }
    return voice;
  }

  async #upload(apiKey: string, baseUrl: string, bytes: Uint8Array, filename: string, extension: string, authMode: string, signal?: AbortSignal): Promise<string> {
    const form = new FormData();
    form.append("purpose", "storage");
    form.append("file", new Blob([Buffer.from(bytes)], { type: extension === "mp3" ? "audio/mpeg" : "audio/wav" }), filename);
    return this.#request(`${baseUrl}/files`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}` },
      body: form,
    }, signal, async (response) => {
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        throw mapHttpError(response.status, errorType(await response.text()), authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      const payload = await readJsonRecord(response);
      const id = payload?.["id"];
      if (typeof id !== "string" || !id) throw new StudioError("UPSTREAM_INVALID_RESPONSE", "文件上传响应缺少 file_id。", { requestId });
      return id;
    });
  }

  async #json(url: string, apiKey: string, body: unknown, authMode: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    return this.#request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }, signal, async (response) => {
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        throw mapHttpError(response.status, errorType(await response.text()), authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      const payload = await readJsonRecord(response);
      if (!payload) throw new StudioError("UPSTREAM_INVALID_RESPONSE", "上游响应格式无效。", { requestId });
      return payload;
    });
  }
}
