import WebSocket from "ws";
import { StudioError, retryAfterSeconds, safeRequestId } from "./errors.js";
import { TTS_MODEL, type AuthSnapshot, type TtsInput, type TtsSubtitle, type TtsSubtitleItem } from "../shared/types.js";

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const MAX_BASE64_LENGTH = 140_000_000;
const SAFE_STREAM_ERROR_TYPES = new Set([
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

export interface TtsStreamCallbacks {
  onAudio?: (chunk: Uint8Array, candidateIndex: number, sequence: number) => void | Promise<void>;
  onSubtitle?: (subtitle: TtsSubtitle, candidateIndex: number) => void | Promise<void>;
}

export interface TtsStreamResult {
  bytes: Uint8Array;
  requestId?: string;
}

export type TtsStreamErrorMapper = (
  status: number,
  type: string | undefined,
  authMode: AuthSnapshot["authMode"],
  options?: { requestId?: string | undefined; retryAfterSeconds?: number | undefined },
) => StudioError;

export interface TtsWebSocketLike {
  on(event: "open" | "message" | "error" | "close" | "unexpected-response", listener: (...args: any[]) => void): void;
  send(data: string): void;
  close(): void;
  readonly readyState: number;
}

export type TtsWebSocketFactory = (
  url: string,
  options: { headers: Record<string, string>; maxPayload: number },
) => TtsWebSocketLike;

export const defaultTtsWebSocketFactory: TtsWebSocketFactory = (url, options) =>
  new WebSocket(url, { headers: options.headers, maxPayload: options.maxPayload }) as TtsWebSocketLike;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function firstSafeRequestId(...values: unknown[]): string | undefined {
  for (const value of values) {
    const requestId = safeRequestId(value);
    if (requestId) return requestId;
  }
  return undefined;
}

function safeStreamErrorType(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_STREAM_ERROR_TYPES.has(value) ? value : undefined;
}

function decodeAudio(value: unknown, totalBytes: number): Uint8Array {
  if (typeof value !== "string" || !value) {
    throw new StudioError("UPSTREAM_INVALID_RESPONSE", "流式音频事件缺少有效的 Base64 音频。");
  }
  if (value.length > MAX_BASE64_LENGTH) {
    throw new StudioError("RESULT_TOO_LARGE", "流式音频超过 100 MB，未保存。");
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new StudioError("UPSTREAM_INVALID_RESPONSE", "流式音频事件包含无效的 Base64 数据。");
  }
  const bytes = Buffer.from(value, "base64");
  if (!bytes.byteLength || totalBytes + bytes.byteLength > MAX_AUDIO_BYTES) {
    throw new StudioError("RESULT_TOO_LARGE", "流式音频为空或超过 100 MB，未保存。");
  }
  return bytes;
}

function parseSubtitle(value: unknown): TtsSubtitle | undefined {
  const record = asRecord(value);
  if (!record || typeof record["text"] !== "string" || typeof record["request_id"] !== "string") return undefined;
  const requestId = safeRequestId(record["request_id"]);
  if (!requestId || record["text"].length > 4000) return undefined;
  const items: TtsSubtitleItem[] = [];
  if (Array.isArray(record["items"])) {
    for (const rawItem of record["items"].slice(0, 2000)) {
      const item = asRecord(rawItem);
      if (!item || typeof item["text"] !== "string" || item["text"].length > 200) continue;
      const startTime = item["start_time"];
      const endTime = item["end_time"];
      if (typeof startTime !== "number" || typeof endTime !== "number") continue;
      items.push({ text: item["text"], startTime, endTime });
    }
  }
  return {
    requestId,
    text: record["text"],
    items,
    ...(typeof record["timestamp"] === "number" ? { timestamp: record["timestamp"] } : {}),
  };
}

function streamError(
  event: Record<string, unknown>,
  authMode: AuthSnapshot["authMode"],
  fallbackRequestId?: string,
  mapError?: TtsStreamErrorMapper,
): StudioError {
  const data = asRecord(event["data"]);
  const error = asRecord(event["error"]) ?? data ?? event;
  const rawCode = error["code"];
  const numericCode = typeof rawCode === "number" || (typeof rawCode === "string" && /^\d{3}$/.test(rawCode));
  const upstreamCode = safeStreamErrorType(
    error["type"] ?? (typeof rawCode === "string" && !numericCode ? rawCode : undefined) ?? event["error_type"],
  );
  const requestId = firstSafeRequestId(
    event["event_id"],
    event["request_id"],
    error["request_id"],
    fallbackRequestId,
  );
  const rawStatus = error["status"] ?? error["status_code"] ?? (numericCode ? rawCode : undefined);
  const status = typeof rawStatus === "number" || (typeof rawStatus === "string" && /^\d{3}$/.test(rawStatus))
    ? Number(rawStatus)
    : undefined;
  const map = mapError ?? ((statusCode: number, type: string | undefined, _mode: AuthSnapshot["authMode"], options?: { requestId?: string | undefined }) =>
    new StudioError("UPSTREAM_BAD_REQUEST", `流式语音合成失败（HTTP ${statusCode}）。`, {
      status: statusCode,
      reason: `upstream HTTP ${statusCode}`,
      upstreamCode: type,
      requestId: options?.requestId,
    }));
  if (status !== undefined && status >= 400 && status <= 599) {
    return map(status, upstreamCode, authMode, {
      requestId,
      retryAfterSeconds: retryAfterSeconds(error["retry_after"]),
    });
  }
  const mappedStatus = upstreamCode === "invalid_api_key" || upstreamCode === "authentication_error"
    ? 401
    : upstreamCode === "content_policy_violation"
      ? 451
      : upstreamCode === "rate_limit_exceeded" || upstreamCode === "insufficient_quota"
        ? 429
        : upstreamCode === "server_error" || upstreamCode === "internal_error"
          ? 503
          : upstreamCode
            ? 400
            : undefined;
  if (mappedStatus !== undefined) return map(mappedStatus, upstreamCode, authMode, { requestId });
  return new StudioError("UPSTREAM_BAD_REQUEST", "流式语音合成失败。", {
    reason: "TTS stream error",
    requestId,
  });
}

interface SseBlock {
  data: string;
  event?: string;
  id?: string;
}

function parseSseBlock(block: string): SseBlock | undefined {
  const data: string[] = [];
  let event: string | undefined;
  let id: string | undefined;
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue;
    const separator = line.indexOf(":");
    const field = separator === -1 ? line : line.slice(0, separator);
    const value = separator === -1 ? "" : line.slice(separator + 1).trimStart();
    if (field === "data") data.push(value);
    else if (field === "event") event = value;
    else if (field === "id") id = value;
  }
  const payload = data.join("\n");
  return payload ? { data: payload, ...(event ? { event } : {}), ...(id ? { id } : {}) } : undefined;
}

async function* sseData(response: Response, signal?: AbortSignal): AsyncGenerator<SseBlock> {
  if (!response.body) throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS 返回了空 SSE 流。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const onAbort = () => { void reader.cancel().catch(() => undefined); };
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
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
        const parsed = parseSseBlock(block);
        if (parsed !== undefined) yield parsed;
      }
    }
    const trailing = parseSseBlock(buffer);
    if (trailing !== undefined) yield trailing;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function readTtsSse(options: {
  response: Response;
  auth: AuthSnapshot;
  requestId?: string;
  callbacks: TtsStreamCallbacks;
  candidateIndex: number;
  mapError?: TtsStreamErrorMapper;
  signal?: AbortSignal;
}): Promise<TtsStreamResult> {
  if (!(options.response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    await options.response.body?.cancel().catch(() => undefined);
    throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS 未返回 SSE 流。", {
      requestId: options.requestId,
    });
  }
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let sequence = 0;
  let sawDone = false;
  let doneAudio: Uint8Array | undefined;
  let requestId = options.requestId;
  for await (const block of sseData(options.response, options.signal)) {
    const data = block.data;
    if (data === "[DONE]") break;
    let event: Record<string, unknown>;
    try {
      const parsed = asRecord(JSON.parse(data));
      if (!parsed) continue;
      event = parsed;
      if (typeof event["type"] !== "string" && block.event) event["type"] = block.event;
      if (typeof event["event_id"] !== "string" && block.id) event["event_id"] = block.id;
    } catch {
      throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS SSE 流包含无效 JSON。", {
        requestId,
      });
    }
    if (event["type"] === "error" || event["type"] === "speech.audio.error") {
      throw streamError(event, options.auth.authMode, requestId, options.mapError);
    }
    const eventId = firstSafeRequestId(event["event_id"], event["request_id"]);
    if (eventId) requestId ??= eventId;
    if (event["type"] === "speech.audio.delta") {
      const chunk = decodeAudio(event["audio"], totalBytes);
      totalBytes += chunk.byteLength;
      chunks.push(chunk);
      sequence += 1;
      await options.callbacks.onAudio?.(chunk, options.candidateIndex, sequence);
    } else if (event["type"] === "response.subtitle") {
      const subtitle = parseSubtitle(event["data"]);
      if (subtitle) await options.callbacks.onSubtitle?.(subtitle, options.candidateIndex);
    } else if (event["type"] === "speech.audio.done") {
      sawDone = true;
      if (typeof event["audio"] === "string" && event["audio"]) {
        doneAudio = decodeAudio(event["audio"], 0);
      }
      break;
    }
  }
  if (!sawDone) {
    throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS SSE 流缺少 speech.audio.done，结果不完整。", {
      requestId,
    });
  }
  const bytes = doneAudio ?? Buffer.concat(chunks, totalBytes);
  if (!bytes.byteLength) throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS SSE 流未返回音频。");
  return { bytes, ...(requestId ? { requestId } : {}) };
}

export async function readTtsWebSocket(options: {
  url: string;
  apiKey: string;
  input: TtsInput;
  auth: AuthSnapshot;
  signal: AbortSignal;
  callbacks: TtsStreamCallbacks;
  candidateIndex: number;
  factory?: TtsWebSocketFactory;
  mapError?: TtsStreamErrorMapper;
}): Promise<TtsStreamResult> {
  const factory = options.factory ?? defaultTtsWebSocketFactory;
  return new Promise<TtsStreamResult>((resolve, reject) => {
    let socket: TtsWebSocketLike | undefined;
    let settled = false;
    let sessionId: string | undefined;
    let requestId: string | undefined;
    let connectionReady = false;
    let responseCreated = false;
    let sequence = 0;
    let totalBytes = 0;
    let doneAudio: Uint8Array | undefined;
    const chunks: Uint8Array[] = [];
    let queue = Promise.resolve();

    const cleanup = () => options.signal.removeEventListener("abort", onAbort);
    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      try { socket?.close(); } catch { /* Preserve the original result. */ }
      callback();
    };
    const fail = (error: unknown) => settle(() => reject(error));
    const failAfterQueue = (error: unknown) => {
      void queue.finally(() => fail(error));
    };
    const onAbort = () => fail(options.signal.reason ?? new DOMException("Aborted", "AbortError"));
    const send = (type: string, data?: Record<string, unknown>) => {
      if (!socket || socket.readyState !== 1) {
        throw new StudioError("UPSTREAM_UNAVAILABLE", "TTS WebSocket 连接不可用。");
      }
      socket.send(JSON.stringify({ type, ...(data ? { data } : {}) }));
    };

    if (options.signal.aborted) {
      onAbort();
      return;
    }
    options.signal.addEventListener("abort", onAbort, { once: true });
    try {
      socket = factory(options.url, {
        headers: { authorization: `Bearer ${options.apiKey}` },
        maxPayload: MAX_BASE64_LENGTH,
      });
    } catch (error) {
      fail(error);
      return;
    }

    socket.on("open", () => undefined);
    socket.on("error", failAfterQueue);
    socket.on("close", () => {
      void queue.finally(() => {
        if (!settled) {
          fail(new StudioError("UPSTREAM_UNAVAILABLE", "TTS WebSocket 在完成前关闭。", {
            retryable: true,
            reason: "TTS WebSocket closed before audio.done",
            requestId,
          }));
        }
      });
    });
    socket.on("unexpected-response", (_request: unknown, response: any) => {
      let body = "";
      response.on("data", (chunk: unknown) => {
        if (body.length < 65_536) body += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      });
      response.on("end", () => {
        let type: string | undefined;
        try {
          const parsed = asRecord(JSON.parse(body));
          const error = asRecord(parsed?.["error"]);
          type = safeStreamErrorType(error?.["type"] ?? parsed?.["type"]);
        } catch {
          type = undefined;
        }
        const statusCode = typeof response.statusCode === "number" ? response.statusCode : 502;
        const requestId = firstSafeRequestId(response.headers?.["x-request-id"]);
        fail(streamError({
          error: { status: statusCode, ...(type ? { type } : {}) },
          ...(requestId ? { request_id: requestId } : {}),
        }, options.auth.authMode, undefined, options.mapError));
      });
      response.resume();
    });
    socket.on("message", (raw: unknown) => {
      queue = queue.then(async () => {
        if (settled) return;
        let event: Record<string, unknown>;
        try {
          const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
          const parsed = asRecord(JSON.parse(text));
          if (!parsed) throw new Error("invalid event");
          event = parsed;
        } catch {
          throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 返回了无效事件。", { requestId });
        }
        const type = event["type"];
        const data = asRecord(event["data"]);
        if (type !== "tts.connection.done" && type !== "tts.response.created") {
          const eventId = firstSafeRequestId(event["event_id"], event["request_id"]);
          if (eventId) requestId ??= eventId;
        }
        if (type === "tts.response.error") {
          throw streamError(event, options.auth.authMode, requestId, options.mapError);
        }
        if (type === "tts.connection.done") {
          if (connectionReady) {
            throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 重复发送建联事件。", { requestId });
          }
          const value = data?.["session_id"];
          if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) {
            throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 建联事件缺少有效 session_id。");
          }
          sessionId = value;
          connectionReady = true;
          const create: Record<string, unknown> = {
            session_id: sessionId,
            voice_id: options.input.voice,
            response_format: options.input.responseFormat,
            sample_rate: options.input.sampleRate,
            speed_ratio: options.input.speed,
            volume_ratio: options.input.volume,
            text_normalization: options.input.textNormalization,
            mode: "sentence",
            markdown_filter: options.input.markdownFilter ?? false,
            timestamp: options.input.timestamp,
          };
          if (options.input.instruction !== undefined) create["instruction"] = options.input.instruction;
          if (options.input.pronunciationMap !== undefined) create["pronunciation_map"] = options.input.pronunciationMap;
          send("tts.create", create);
          return;
        }
        if (!sessionId || data?.["session_id"] !== sessionId) {
          throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 事件 session_id 不匹配。", { requestId });
        }
        if (type === "tts.response.created") {
          if (!connectionReady || responseCreated) {
            throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 会话事件顺序无效。", { requestId });
          }
          responseCreated = true;
          send("tts.text.delta", { session_id: sessionId, text: options.input.text });
          send("tts.text.flush", { session_id: sessionId });
          send("tts.text.done", { session_id: sessionId });
        } else if (type === "tts.response.audio.delta") {
          if (!responseCreated) {
            throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 在会话创建前返回音频。", { requestId });
          }
          const chunk = decodeAudio(data?.["audio"], totalBytes);
          totalBytes += chunk.byteLength;
          chunks.push(chunk);
          sequence += 1;
          await options.callbacks.onAudio?.(chunk, options.candidateIndex, sequence);
        } else if (type === "tts.response.subtitle") {
          if (!responseCreated) {
            throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 在会话创建前返回字幕。", { requestId });
          }
          const subtitle = parseSubtitle(data);
          if (subtitle) await options.callbacks.onSubtitle?.(subtitle, options.candidateIndex);
        } else if (type === "tts.response.audio.done") {
          if (!responseCreated) {
            throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 在会话创建前返回完成事件。", { requestId });
          }
          if (typeof data?.["audio"] === "string" && data["audio"]) {
            doneAudio = decodeAudio(data["audio"], 0);
          }
          const bytes = doneAudio ?? (chunks.length === 1 ? chunks[0] : undefined);
          if (!bytes?.byteLength) {
            throw new StudioError("UPSTREAM_INVALID_RESPONSE", "TTS WebSocket 完成事件缺少完整音频。", { requestId });
          }
          settle(() => resolve({ bytes, ...(requestId ? { requestId } : {}) }));
        }
      }).catch(fail);
    });
  });
}

export function ttsWebSocketUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/realtime/audio`;
  url.search = "";
  url.searchParams.set("model", TTS_MODEL);
  url.hash = "";
  return url.toString();
}
