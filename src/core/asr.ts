import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { StudioError } from "./errors.js";
import { errorType, mapHttpError, upstreamUnavailable } from "./client.js";
import { retryAfterSeconds, safeRequestId, safeUpstreamCode } from "./errors.js";
import { requireApiKey, type ConfigStore, type CredentialStore } from "./config.js";
import type { TranscriptStore } from "./transcripts.js";
import type { AsrModel, AsrSegment, TranscriptRecord } from "../shared/types.js";

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const AUDIO_FORMATS = new Set(["ogg", "mp3", "wav", "pcm", "m4a"]);

export interface AsrOptions {
  model: AsrModel;
  language: string;
  hotwords: string[];
  enableItn: boolean;
  enableTimestamp: boolean;
  disableVad: boolean;
  formatType?: "ogg" | "mp3" | "wav" | "pcm" | "m4a";
  pcmRate: 8000 | 16000 | 22050 | 24000 | 48000;
  pcmBits: 8 | 16 | 24 | 32;
  pcmChannel: 1 | 2;
  confirmPaidApi: boolean;
}

interface AsrClientOptions {
  config: ConfigStore;
  credentials: CredentialStore;
  transcripts: TranscriptStore;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseSegments(value: unknown): AsrSegment[] {
  if (!Array.isArray(value)) return [];
  const segments: AsrSegment[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record || typeof record["text"] !== "string") continue;
    const start = record["start_time"] ?? record["startTime"] ?? record["start"];
    const end = record["end_time"] ?? record["endTime"] ?? record["end"];
    segments.push({
      text: record["text"],
      ...(typeof start === "number" ? { startTime: start } : {}),
      ...(typeof end === "number" ? { endTime: end } : {}),
    });
  }
  return segments;
}

function parseSseBlock(block: string): string | undefined {
  const data = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  return data || undefined;
}

async function* sseData(response: Response): AsyncGenerator<string> {
  if (!response.body) throw new StudioError("UPSTREAM_INVALID_RESPONSE", "ASR 返回了空 SSE 流。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const data = parseSseBlock(block);
        if (data !== undefined) yield data;
      }
    }
    const trailing = parseSseBlock(buffer);
    if (trailing !== undefined) yield trailing;
  } finally {
    reader.releaseLock();
  }
}

function pcmCodec(bits: number): string {
  if (bits === 8) return "pcm_u8";
  if (bits === 24) return "pcm_s24le";
  if (bits === 32) return "pcm_s32le";
  return "pcm_s16le";
}

export class AsrClient {
  readonly #config: ConfigStore;
  readonly #credentials: CredentialStore;
  readonly #transcripts: TranscriptStore;
  readonly #env: NodeJS.ProcessEnv;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: AsrClientOptions) {
    this.#config = options.config;
    this.#credentials = options.credentials;
    this.#transcripts = options.transcripts;
    this.#env = options.env ?? process.env;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? 600_000;
  }

  async transcribeBytes(
    bytes: Uint8Array,
    filename: string,
    options: AsrOptions,
    signal?: AbortSignal,
  ): Promise<TranscriptRecord> {
    if (bytes.byteLength === 0) throw new StudioError("INVALID_INPUT", "音频文件为空。");
    if (bytes.byteLength > MAX_AUDIO_BYTES) throw new StudioError("FILE_TOO_LARGE", "音频文件必须小于 100 MB。");
    const extension = path.extname(filename).toLowerCase().slice(1);
    const formatType = options.formatType ?? extension;
    if (!AUDIO_FORMATS.has(formatType)) {
      throw new StudioError("UNSUPPORTED_MEDIA_TYPE", "仅支持 ogg、mp3、wav、pcm、m4a 音频。");
    }
    const config = this.#config.get();
    const { apiKey, snapshot } = requireApiKey(config, this.#env, this.#credentials.getKey());
    if (snapshot.route === "pay_as_you_go" && !options.confirmPaidApi) {
      throw new StudioError(
        "PAID_API_CONFIRMATION_REQUIRED",
        "按量付费 API 可能产生真实费用；请显式设置 confirm_paid_api=true 后重试。",
      );
    }
    const format: Record<string, unknown> =
      formatType === "pcm"
        ? {
            type: "pcm",
            codec: pcmCodec(options.pcmBits),
            rate: options.pcmRate,
            bits: options.pcmBits,
            channel: options.pcmChannel,
          }
        : { type: formatType };
    const body = {
      audio: {
        data: Buffer.from(bytes).toString("base64"),
        input: {
          transcription: {
            model: options.model,
            language: options.language,
            hotwords: options.hotwords,
            enable_itn: options.enableItn,
            enable_timestamp: options.enableTimestamp,
            disable_vad: options.disableVad,
          },
          format,
        },
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), this.#timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await this.#fetch(`${snapshot.baseUrl}/audio/asr/sse`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        throw mapHttpError(response.status, errorType(await response.text().catch(() => "")), snapshot.authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      if (!(response.headers.get("content-type") ?? "").includes("text/event-stream")) {
        throw new StudioError("UPSTREAM_INVALID_RESPONSE", "ASR 未返回 SSE 流。", { requestId });
      }
      let finalText = "";
      let segments: AsrSegment[] = [];
      let usage: Record<string, unknown> | undefined;
      let sawDone = false;
      for await (const data of sseData(response)) {
        if (data === "[DONE]") break;
        let event: Record<string, unknown>;
        try {
          const parsed = asRecord(JSON.parse(data));
          if (!parsed) continue;
          event = parsed;
        } catch {
          continue;
        }
        const type = event["type"];
        if (type === "error") {
          const error = asRecord(event["error"]);
          const rawType = error?.["type"] ?? event["error_type"];
          const safeType = safeUpstreamCode(rawType);
          const eventRequestId = safeRequestId(event["request_id"] ?? event["requestId"] ?? requestId);
          const code = safeType === "rate_limit_exceeded"
            ? "UPSTREAM_RATE_LIMIT"
            : safeType === "insufficient_quota"
              ? "UPSTREAM_QUOTA"
              : "UPSTREAM_BAD_REQUEST";
          throw new StudioError(code, safeType === "rate_limit_exceeded" ? "语音识别请求被限流，请稍后重试。" : "语音识别失败。", {
            retryable: code === "UPSTREAM_RATE_LIMIT",
            reason: safeType ? `ASR stream error (${safeType})` : "ASR stream error",
            upstreamCode: safeType,
            requestId: eventRequestId,
          });
        }
        if (type === "transcript.text.delta") {
          continue;
        }
        if (type === "transcript.text.done") {
          if (typeof event["text"] !== "string") {
            throw new StudioError(
              "UPSTREAM_INVALID_RESPONSE",
              "ASR 完成事件缺少最终文本；未保存转写。",
              { requestId },
            );
          }
          sawDone = true;
          finalText = event["text"];
          segments = parseSegments(event["segments"] ?? event["utterances"]);
          const parsedUsage = asRecord(event["usage"]);
          if (parsedUsage) usage = parsedUsage;
        }
      }
      if (!sawDone) {
        throw new StudioError(
          "UPSTREAM_INVALID_RESPONSE",
          "ASR 流缺少 transcript.text.done，结果不完整；未保存转写。",
          { requestId },
        );
      }
      try {
        return await this.#transcripts.add({
          text: finalText,
          segments,
          model: options.model,
          language: options.language,
          sourceName: path.basename(filename),
          bytes: bytes.byteLength,
          route: snapshot.route,
          authMode: snapshot.authMode,
          region: snapshot.region,
          ...(usage ? { usage } : {}),
        });
      } catch (error) {
        if (error instanceof StudioError) throw error;
        throw new StudioError("INTERNAL", "转写已完成但本地记录保存失败；请不要盲目重试。", { cause: error });
      }
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if (controller.signal.aborted) {
        throw new StudioError(
          signal?.aborted ? "CANCELLED" : "UPSTREAM_UNAVAILABLE",
          signal?.aborted ? "转写已取消；取消本地等待不保证上游不计费。" : "语音识别超时。",
          { retryable: !signal?.aborted },
        );
      }
      throw upstreamUnavailable("无法连接 StepAudio ASR 服务，请检查网络后重试。", error);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async transcribeFile(filePath: string, options: AsrOptions, signal?: AbortSignal): Promise<TranscriptRecord> {
    const resolved = path.resolve(filePath);
    let info;
    try {
      info = await stat(resolved);
    } catch (error) {
      throw new StudioError("INVALID_INPUT", "无法读取音频路径。", { cause: error });
    }
    if (!info.isFile()) throw new StudioError("INVALID_INPUT", "音频路径不是文件。");
    if (info.size > MAX_AUDIO_BYTES) throw new StudioError("FILE_TOO_LARGE", "音频文件必须小于 100 MB。");
    const bytes = await readFile(resolved);
    return this.transcribeBytes(bytes, path.basename(resolved), options, signal);
  }

  async transcribeBase64(
    audioBase64: string,
    filename: string,
    options: AsrOptions,
    signal?: AbortSignal,
  ): Promise<TranscriptRecord> {
    const normalized = audioBase64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
      throw new StudioError("INVALID_INPUT", "音频 Base64 无效。");
    }
    const bytes = Buffer.from(normalized, "base64");
    return this.transcribeBytes(bytes, filename, options, signal);
  }
}
