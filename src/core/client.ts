import {
  StudioError,
  networkReason,
  retryAfterSeconds,
  safeRequestId,
  type StudioErrorCode,
} from "./errors.js";
import { requireApiKey, type ArtifactStore, type ConfigStore, type CredentialStore } from "./config.js";
import { candidatePath, saveAudioArtifact, saveTtsArtifact } from "./artifacts.js";
import { GEN_MODEL, type ArtifactKind, type ArtifactResult, type GenInput, type TtsInput } from "../shared/types.js";
import {
  readTtsSse,
  readTtsWebSocket,
  ttsWebSocketUrl,
  type TtsStreamCallbacks,
  type TtsWebSocketFactory,
} from "./tts-stream.js";

interface ClientOptions {
  config: ConfigStore;
  credentials: CredentialStore;
  artifacts: (outputDir: string, kind?: ArtifactKind) => ArtifactStore;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  webSocketFactory?: TtsWebSocketFactory;
  timeoutMs?: number;
}

const SAFE_ERROR_TYPES = new Set([
  "invalid_request_error",
  "invalid_api_key",
  "authentication_error",
  "insufficient_quota",
  "rate_limit_exceeded",
  "content_policy_violation",
  "model_not_found",
  "internal_error",
  "server_error",
]);

export function errorType(message: string): string | undefined {
  try {
    const parsed = JSON.parse(message) as { error?: { type?: unknown }; type?: unknown };
    const value = parsed.error?.type ?? parsed.type;
    return typeof value === "string" && SAFE_ERROR_TYPES.has(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function mapHttpError(
  status: number,
  type: string | undefined,
  authMode: string,
  options: { requestId?: string | undefined; retryAfterSeconds?: number | undefined } = {},
): StudioError {
  const suffix = type ? `（${type}）` : "";
  const reason = `upstream HTTP ${status}${type ? ` (${type})` : ""}`;
  const requestId = safeRequestId(options.requestId);
  const retryAfter = retryAfterSeconds(options.retryAfterSeconds);
  if (status === 401) {
    return new StudioError(
      "AUTH_EXPIRED",
      authMode === "host_login"
        ? "Step Code 登录态已过期。请重载会话或重启 Step Code 后重试。"
        : `独立 API 鉴权失败，请检查密钥。${suffix}`,
      {
        status,
        retryable: false,
        reason,
        upstreamCode: type,
        requestId,
      },
    );
  }
  if (status === 403) {
    return new StudioError("UPSTREAM_AUTH", `账户没有访问该接口或模型的权限。${suffix}`, {
      status,
      reason,
      upstreamCode: type,
      requestId,
    });
  }
  if (status === 429 && type === "insufficient_quota") {
    return new StudioError("UPSTREAM_QUOTA", `账户额度不足。${suffix}`, {
      status,
      retryable: false,
      reason,
      upstreamCode: type,
      requestId,
      retryAfterSeconds: retryAfter,
      solutions: ["检查账户余额或配额", "补充额度后再重试"],
    });
  }
  if (status === 429) {
    return new StudioError("UPSTREAM_RATE_LIMIT", `请求被限流，请稍后重试。${suffix}`, {
      status,
      retryable: true,
      reason,
      upstreamCode: type,
      requestId,
      retryAfterSeconds: retryAfter,
      solutions: retryAfter !== undefined
        ? [`等待 ${retryAfter} 秒后重试`, "降低并发或请求频率"]
        : ["稍后重试", "降低并发或请求频率"],
    });
  }
  if (status === 402) {
    return new StudioError("UPSTREAM_QUOTA", `账户额度不足。${suffix}`, {
      status,
      reason,
      upstreamCode: type,
      requestId,
    });
  }
  if (status === 451) {
    return new StudioError("UPSTREAM_REJECTED", `内容未通过审核。${suffix}`, {
      status,
      reason,
      upstreamCode: type,
      requestId,
    });
  }
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return new StudioError("UPSTREAM_UNAVAILABLE", `StepAudio 服务暂时不可用，请稍后重试。${suffix}`, {
      status,
      retryable: true,
      reason,
      upstreamCode: type,
      requestId,
    });
  }
  return new StudioError("UPSTREAM_BAD_REQUEST", `StepAudio 请求失败（HTTP ${status}）。${suffix}`, {
    status,
    reason,
    upstreamCode: type,
    requestId,
  });
}

export function upstreamUnavailable(message: string, error: unknown): StudioError {
  return new StudioError("UPSTREAM_UNAVAILABLE", message, {
    retryable: true,
    reason: networkReason(error),
    cause: error,
  });
}

export class StepAudioClient {
  readonly #config: ConfigStore;
  readonly #credentials: CredentialStore;
  readonly #artifacts: (outputDir: string, kind?: ArtifactKind) => ArtifactStore;
  readonly #env: NodeJS.ProcessEnv;
  readonly #fetch: typeof fetch;
  readonly #webSocketFactory: TtsWebSocketFactory | undefined;
  readonly #timeoutMs: number;

  constructor(options: ClientOptions) {
    this.#config = options.config;
    this.#credentials = options.credentials;
    this.#artifacts = options.artifacts;
    this.#env = options.env ?? process.env;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#webSocketFactory = options.webSocketFactory;
    this.#timeoutMs = options.timeoutMs ?? 120_000;
  }

  authSnapshot() {
    const config = this.#config.get();
    return requireApiKey(config, this.#env, this.#credentials.getKey()).snapshot;
  }

  async synthesize(
    input: TtsInput,
    signal?: AbortSignal,
    stream: TtsStreamCallbacks = {},
  ): Promise<ArtifactResult[]> {
    const config = this.#config.get();
    const { apiKey, snapshot } = requireApiKey(config, this.#env, this.#credentials.getKey());
    if (snapshot.route === "pay_as_you_go" && !input.confirmPaidApi) {
      throw new StudioError(
        "PAID_API_CONFIRMATION_REQUIRED",
        "按量付费 API 可能产生真实费用；请显式设置 confirm_paid_api=true 后重试。",
      );
    }
    if (input.returnUrl || (input.streamFormat === "audio" && input.timestamp)) {
      throw new StudioError(
        "UNSUPPORTED_OPTION",
        "当前版本不支持 return_url；timestamp 需要同时使用 stream_format=sse。",
      );
    }

    const body: Record<string, unknown> = {
      model: "stepaudio-3-tts",
      input: input.text,
      voice: input.voice,
      response_format: input.responseFormat,
      speed: input.speed,
      volume: input.volume,
      sample_rate: input.sampleRate,
      text_normalization: input.textNormalization,
      stream_format: input.streamFormat,
      return_url: false,
    };
    if (input.streamFormat === "sse") body["timestamp"] = input.timestamp;
    if (input.instruction !== undefined) body["instruction"] = input.instruction;
    if (input.pronunciationMap !== undefined) body["pronunciation_map"] = input.pronunciationMap;
    if (input.markdownFilter !== undefined) body["markdown_filter"] = input.markdownFilter;

    const store = this.#artifacts(config.outputDir);
    for (let index = 0; index < input.candidateCount; index += 1) {
      await store.resolveTarget(
        candidatePath(input.outputPath, input.responseFormat, index),
        input.responseFormat,
      );
    }
    const results: ArtifactResult[] = [];
    const failures: StudioError[] = [];
    const warnings: string[] = [];
    const callbacks: TtsStreamCallbacks = {
      onAudio: async (chunk, candidateIndex, sequence) => {
        try {
          await stream.onAudio?.(chunk, candidateIndex, sequence);
        } catch (error) {
          throw new StudioError("INTERNAL", "音频流式转发失败，请稍后重试。", { cause: error });
        }
      },
      onSubtitle: async (subtitle, candidateIndex) => {
        try {
          await stream.onSubtitle?.(subtitle, candidateIndex);
        } catch (error) {
          throw new StudioError("INTERNAL", "字幕流式转发失败，请稍后重试。", { cause: error });
        }
      },
    };
    if (input.candidateCount > 1) {
      warnings.push("多个候选由独立请求生成，可能分别计费；取消本地等待不保证上游不计费。");
    }

    for (let index = 0; index < input.candidateCount; index += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("timeout")), this.#timeoutMs);
      const onAbort = () => controller.abort(signal?.reason);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
      try {
        let bytes: Uint8Array;
        let requestId: string | undefined;
        if (input.streamFormat === "sse" && input.streamTransport === "websocket") {
          const result = await readTtsWebSocket({
            url: ttsWebSocketUrl(snapshot.baseUrl),
            apiKey,
            input,
            auth: snapshot,
            signal: controller.signal,
            callbacks,
            candidateIndex: index,
            mapError: mapHttpError,
            ...(this.#webSocketFactory ? { factory: this.#webSocketFactory } : {}),
          });
          bytes = result.bytes;
          requestId = result.requestId;
        } else {
          const response = await this.#fetch(`${snapshot.baseUrl}/audio/speech`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${apiKey}`,
              "content-type": "application/json",
              accept: input.streamFormat === "sse" ? "text/event-stream" : "audio/*",
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          requestId = safeRequestId(response.headers.get("x-request-id"));
          if (!response.ok) {
            const text = await response.text().catch(() => "");
            throw mapHttpError(response.status, errorType(text), snapshot.authMode, {
              requestId,
              retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
            });
          }
          if (input.streamFormat === "sse") {
            const result = await readTtsSse({
              response,
              auth: snapshot,
              callbacks,
              candidateIndex: index,
              mapError: mapHttpError,
              signal: controller.signal,
              ...(requestId ? { requestId } : {}),
            });
            bytes = result.bytes;
            requestId = result.requestId;
          } else {
            const contentType = response.headers.get("content-type") ?? "";
            if (contentType.includes("application/json")) {
              throw new StudioError("UPSTREAM_INVALID_RESPONSE", "上游未返回二进制音频。");
            }
            bytes = new Uint8Array(await response.arrayBuffer());
          }
        }
        let artifact;
        try {
          artifact = await saveTtsArtifact({
            store,
            bytes,
            input,
            auth: snapshot,
            candidateIndex: index,
            ...(requestId ? { requestId } : {}),
          });
        } catch (error) {
          if (error instanceof StudioError) throw error;
          throw new StudioError("INTERNAL", "音频保存失败，未继续提交其他候选。", { cause: error });
        }
        results.push({ artifact, warnings: [] });
      } catch (error) {
        const normalized =
          error instanceof StudioError
            ? error
            : controller.signal.aborted
              ? new StudioError(
                  signal?.aborted ? "CANCELLED" : "UPSTREAM_UNAVAILABLE",
                  signal?.aborted ? "请求已取消；取消本地等待不保证上游不计费。" : "StepAudio 请求超时。",
                    { retryable: !signal?.aborted },
                )
              : upstreamUnavailable("无法连接 StepAudio 服务，请检查网络后重试。", error);
        failures.push(normalized);
        break;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        controller.abort();
      }
    }

    if (results.length === 0) throw failures[0] ?? new StudioError("INTERNAL", "生成失败。");
    if (failures.length > 0) {
      warnings.push(`成功保存 ${results.length} 个候选，${failures.length} 个候选失败；失败请求可能已计费。`);
      if (results.length + failures.length < input.candidateCount) {
        warnings.push("剩余候选未继续提交，以避免进一步费用。");
      }
    }
    return results.map((result) => ({ artifact: result.artifact, warnings: [...warnings] }));
  }

  async generateGen(input: GenInput, signal?: AbortSignal): Promise<ArtifactResult> {
    const config = this.#config.get();
    const { apiKey, snapshot } = requireApiKey(config, this.#env, this.#credentials.getKey());
    if (snapshot.route === "pay_as_you_go" && !input.confirmPaidApi) {
      throw new StudioError(
        "PAID_API_CONFIRMATION_REQUIRED",
        "按量付费 API 可能产生真实费用；请显式设置 confirm_paid_api=true 后重试。",
      );
    }
    if (input.streamFormat !== "audio" || input.returnUrl) {
      throw new StudioError(
        "UNSUPPORTED_OPTION",
        "当前版本仅支持 Gen 非流式二进制音频。请关闭 return_url，并保持 stream_format=audio。",
      );
    }

    const body: Record<string, unknown> = {
      model: GEN_MODEL,
      task: "text_to_audio",
      response_format: input.responseFormat,
      speed: input.speed,
      volume: input.volume,
      sample_rate: input.sampleRate,
      text_normalization: input.textNormalization,
      stream_format: "audio",
      return_url: false,
    };
    if (input.instruction !== undefined) body["instruction"] = input.instruction;
    if (input.roles.length) body["roles"] = input.roles;
    if (input.scripts.length) body["scripts"] = input.scripts;
    if (input.pronunciationMap !== undefined) body["pronunciation_map"] = input.pronunciationMap;

    const store = this.#artifacts(config.outputDir, "gen");
    await store.resolveTarget(input.outputPath, input.responseFormat);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), this.#timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await this.#fetch(`${snapshot.baseUrl}/audio/generate`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          accept: "audio/*",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw mapHttpError(response.status, errorType(text), snapshot.authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      if ((response.headers.get("content-type") ?? "").includes("application/json")) {
        throw new StudioError("UPSTREAM_INVALID_RESPONSE", "上游未返回二进制音频。");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const text = input.scripts.length
        ? input.scripts.map((script) => (script.speaker ? `${script.speaker}：${script.text}` : script.text)).join("\n")
        : input.instruction ?? "";
      let artifact;
      try {
        artifact = await saveAudioArtifact({
          store,
          bytes,
          responseFormat: input.responseFormat,
          sampleRate: input.sampleRate,
          speed: input.speed,
          volume: input.volume,
          text,
          ...(input.instruction !== undefined ? { instruction: input.instruction } : {}),
          ...(input.outputPath !== undefined ? { outputPath: input.outputPath } : {}),
          model: GEN_MODEL,
          kind: "gen",
          auth: snapshot,
          ...(requestId ? { requestId } : {}),
        });
      } catch (error) {
        if (error instanceof StudioError) throw error;
        throw new StudioError("INTERNAL", "场景音频已生成但本地保存失败；请不要盲目重试。", { cause: error });
      }
      return { artifact, warnings: [] };
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if (controller.signal.aborted) {
        throw new StudioError(
          signal?.aborted ? "CANCELLED" : "UPSTREAM_UNAVAILABLE",
          signal?.aborted ? "请求已取消；取消本地等待不保证上游不计费。" : "StepAudio Gen 请求超时。",
          { retryable: !signal?.aborted },
        );
      }
      throw upstreamUnavailable("无法连接 StepAudio Gen 服务，请检查网络后重试。", error);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
