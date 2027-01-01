import { mkdtemp, readFile, rm } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Studio } from "../src/core/studio.js";
import type { TtsSubtitle } from "../src/shared/types.js";
import type { TtsWebSocketFactory, TtsWebSocketLike } from "../src/core/tts-stream.js";
import { studioErrorPayload } from "../src/core/errors.js";

const firstChunk = Buffer.from("first-audio-chunk");
const secondChunk = Buffer.from("second-audio-chunk");

function sseResponse(events: string[]): Response {
  const body = events.map((event) => `data: ${event}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream", "x-request-id": "req-sse-1" } });
}

class MockWebSocket implements TtsWebSocketLike {
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  #listeners = new Map<string, (...args: any[]) => void>();

  constructor(private readonly onSend: (event: Record<string, unknown>, socket: MockWebSocket) => void) {}

  on(event: "open" | "message" | "error" | "close" | "unexpected-response", listener: (...args: any[]) => void): void {
    this.#listeners.set(event, listener);
  }

  send(data: string): void {
    const event = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(event);
    queueMicrotask(() => this.onSend(event, this));
  }

  close(): void {
    this.readyState = 3;
    this.#listeners.get("close")?.();
  }

  emit(event: Record<string, unknown>): void {
    this.#listeners.get("message")?.(Buffer.from(JSON.stringify(event)));
  }

  unexpected(statusCode: number, body: string): void {
    const response = Object.assign(new EventEmitter(), {
      statusCode,
      resume: () => {
        queueMicrotask(() => {
          response.emit("data", Buffer.from(body));
          response.emit("end");
        });
      },
    });
    this.#listeners.get("unexpected-response")?.({}, response);
  }
}

describe("TTS upstream streaming", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-tts-stream-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function createStudio(fetchImpl: typeof fetch = vi.fn<typeof fetch>()) {
    const studio = new Studio({ home: path.join(root, "home"), env: { STEPFUN_API_KEY: "tts-stream-secret" }, fetchImpl });
    await studio.initialize();
    await studio.updateSettings({
      base_url: "https://api.stepfun.com/step_plan/v1",
      output_dir: path.join(root, "artifacts"),
    });
    return studio;
  }

  it("streams SSE audio and subtitles before saving the complete artifact", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse([
      JSON.stringify({ type: "speech.audio.delta", audio: firstChunk.toString("base64") }),
      JSON.stringify({
        type: "response.subtitle",
        event_id: "subtitle-event-1",
        data: {
          request_id: "sentence-1",
          text: "你好。",
          timestamp: 123,
          items: [{ text: "你", start_time: 0, end_time: 100 }, { text: "好。", start_time: 100, end_time: 200 }],
        },
      }),
      JSON.stringify({ type: "speech.audio.delta", audio: secondChunk.toString("base64") }),
      JSON.stringify({ type: "speech.audio.done", audio: "" }),
      "[DONE]",
    ]));
    const studio = await createStudio(fetchImpl);
    const audio: { sequence: number; chunk: Uint8Array }[] = [];
    const subtitles: TtsSubtitle[] = [];

    const results = await studio.synthesize({
      text: "你好。",
      stream_format: "sse",
      stream_transport: "sse",
      timestamp: true,
    }, undefined, {
      onAudio: (chunk, candidateIndex, sequence) => {
        expect(candidateIndex).toBe(0);
        audio.push({ sequence, chunk });
      },
      onSubtitle: (subtitle) => { subtitles.push(subtitle); },
    });

    expect(fetchImpl).toHaveBeenCalledWith("https://api.stepfun.com/step_plan/v1/audio/speech", expect.objectContaining({
      headers: expect.objectContaining({ accept: "text/event-stream" }),
    }));
    const request = fetchImpl.mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toMatchObject({ stream_format: "sse", timestamp: true, return_url: false });
    expect(audio.map((item) => item.sequence)).toEqual([1, 2]);
    expect(Buffer.concat(audio.map((item) => item.chunk))).toEqual(Buffer.concat([firstChunk, secondChunk]));
    expect(subtitles).toEqual([{
      requestId: "sentence-1",
      text: "你好。",
      timestamp: 123,
      items: [{ text: "你", startTime: 0, endTime: 100 }, { text: "好。", startTime: 100, endTime: 200 }],
    }]);
    expect(await readFile(results[0]!.artifact.path)).toEqual(Buffer.concat([firstChunk, secondChunk]));
    expect(JSON.stringify(results)).not.toContain("tts-stream-secret");
  });

  it("does not save an SSE result without speech.audio.done", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse([
      JSON.stringify({ type: "speech.audio.delta", audio: firstChunk.toString("base64") }),
      "[DONE]",
    ]));
    const studio = await createStudio(fetchImpl);

    await expect(studio.synthesize({ text: "不完整", stream_format: "sse" })).rejects.toMatchObject({
      code: "UPSTREAM_INVALID_RESPONSE",
    });
    expect(await studio.listArtifacts()).toHaveLength(0);
  });

  it("maps SSE error events without exposing the upstream message", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse([
      JSON.stringify({
        type: "error",
        event_id: "req-stream-error",
        error: { code: "503", message: "private-upstream-detail" },
      }),
    ]));
    const studio = await createStudio(fetchImpl);

    await expect(studio.synthesize({ text: "失败", stream_format: "sse" })).rejects.toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      status: 503,
      requestId: "req-stream-error",
    });
    const error = await studio.synthesize({ text: "失败", stream_format: "sse" }).catch((caught) => caught);
    expect(error.message).not.toContain("private-upstream-detail");
    expect(JSON.stringify(studioErrorPayload(error))).not.toContain("private-upstream-detail");
  });

  it("uses SSE event and id fields when JSON only contains the payload", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response([
      `event: speech.audio.delta\nid: evt-sse-1\ndata: ${JSON.stringify({ audio: firstChunk.toString("base64") })}\n\n`,
      `event: speech.audio.done\ndata: ${JSON.stringify({ audio: secondChunk.toString("base64") })}\n\n`,
      `event: speech.audio.delta\ndata: ${JSON.stringify({ audio: firstChunk.toString("base64") })}\n\n`,
    ].join(""), { status: 200, headers: { "content-type": "text/event-stream" } }));
    const studio = await createStudio(fetchImpl);

    const results = await studio.synthesize({ text: "事件字段", stream_format: "sse" });

    expect(await readFile(results[0]!.artifact.path)).toEqual(secondChunk);
    expect(results[0]!.artifact.requestId).toBe("evt-sse-1");
  });

  it("cancels the upstream SSE body and signal when a stream callback fails", async () => {
    let requestSignal: AbortSignal | null | undefined;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(
          `data: ${JSON.stringify({ type: "speech.audio.delta", audio: firstChunk.toString("base64") })}\n\n`,
        ));
      },
      cancel,
    });
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      requestSignal = init?.signal;
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    });
    const studio = await createStudio(fetchImpl);

    await expect(studio.synthesize({ text: "取消失败", stream_format: "sse" }, undefined, {
      onAudio: () => { throw new Error("local-write-failed"); },
    })).rejects.toMatchObject({ code: "INTERNAL", message: "音频流式转发失败，请稍后重试。" });

    expect(cancel).toHaveBeenCalled();
    expect(requestSignal?.aborted).toBe(true);
    expect(await studio.listArtifacts()).toHaveLength(0);
  });

  it("recognizes the documented SSE speech.audio.error event", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse([
      JSON.stringify({ type: "speech.audio.error", code: "429", type_detail: "ignored" }),
    ]));
    const studio = await createStudio(fetchImpl);

    await expect(studio.synthesize({ text: "限流", stream_format: "sse" })).rejects.toMatchObject({
      code: "UPSTREAM_RATE_LIMIT",
      status: 429,
      retryable: true,
    });
  });

  it("maps stream error types through the same safe HTTP categories", async () => {
    const cases = [
      { error: { type: "invalid_api_key" }, expected: "AUTH_EXPIRED" },
      { error: { type: "content_policy_violation" }, expected: "UPSTREAM_REJECTED" },
      { error: { code: "429", type: "insufficient_quota" }, expected: "UPSTREAM_QUOTA" },
      { error: { code: "private-token" }, expected: "UPSTREAM_BAD_REQUEST" },
    ] as const;
    for (const item of cases) {
      const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse([
        JSON.stringify({ type: "error", error: item.error }),
      ]));
      const studio = await createStudio(fetchImpl);
      const error = await studio.synthesize({ text: "错误映射", stream_format: "sse" }).catch((caught) => caught);
      expect(error.code).toBe(item.expected);
      expect(JSON.stringify(studioErrorPayload(error))).not.toContain("private-token");
    }
  });

  it("uses the WebSocket event lifecycle and saves authoritative done audio", async () => {
    const completeAudio = Buffer.concat([firstChunk, secondChunk, Buffer.from("done-marker")]);
    let factoryUrl = "";
    let factoryHeaders: Record<string, string> = {};
    let factoryMaxPayload = 0;
    let mockSocket: MockWebSocket | undefined;
    const factory: TtsWebSocketFactory = (url, options) => {
      factoryUrl = url;
      factoryHeaders = options.headers;
      factoryMaxPayload = options.maxPayload;
      const socket = new MockWebSocket((event, socket) => {
        if (event["type"] === "tts.create") {
          socket.emit({ type: "tts.response.created", data: { session_id: "session-1" } });
        } else if (event["type"] === "tts.text.delta") {
          socket.emit({ type: "tts.response.audio.delta", event_id: "ws-event-1", data: { session_id: "session-1", status: "unfinished", audio: firstChunk.toString("base64") } });
          socket.emit({ type: "tts.response.subtitle", data: { session_id: "session-1", request_id: "sentence-1", text: "你好。", items: [] } });
          socket.emit({ type: "tts.response.audio.delta", data: { session_id: "session-1", status: "finished", audio: secondChunk.toString("base64") } });
        } else if (event["type"] === "tts.text.done") {
          socket.emit({ type: "tts.response.audio.done", data: { session_id: "session-1", audio: completeAudio.toString("base64") } });
        }
      });
      mockSocket = socket;
      queueMicrotask(() => socket.emit({ type: "tts.connection.done", event_id: "ws-connection-1", data: { session_id: "session-1" } }));
      return socket;
    };
    const fetchImpl = vi.fn<typeof fetch>();
    const studio = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "tts-stream-secret" },
      fetchImpl,
      webSocketFactory: factory,
    });
    await studio.initialize();
    await studio.updateSettings({ base_url: "https://api.stepfun.com/step_plan/v1", output_dir: path.join(root, "artifacts") });
    const chunks: Uint8Array[] = [];
    const subtitles: TtsSubtitle[] = [];

    const results = await studio.synthesize({
      text: "你好。",
      stream_format: "sse",
      stream_transport: "websocket",
      timestamp: true,
      instruction: "温柔",
    }, undefined, {
      onAudio: (chunk) => { chunks.push(chunk); },
      onSubtitle: (subtitle) => { subtitles.push(subtitle); },
    });

    expect(factoryUrl).toBe("wss://api.stepfun.com/step_plan/v1/realtime/audio?model=stepaudio-3-tts");
    expect(factoryHeaders["authorization"]).toBe("Bearer tts-stream-secret");
    expect(factoryMaxPayload).toBe(140_000_000);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mockSocket?.sent).toEqual([
      {
        type: "tts.create",
        data: {
          session_id: "session-1",
          voice_id: "nuanxinlizi",
          response_format: "mp3",
          sample_rate: 24000,
          speed_ratio: 1,
          volume_ratio: 1,
          text_normalization: "standard",
          mode: "sentence",
          markdown_filter: false,
          timestamp: true,
          instruction: "温柔",
        },
      },
      { type: "tts.text.delta", data: { session_id: "session-1", text: "你好。" } },
      { type: "tts.text.flush", data: { session_id: "session-1" } },
      { type: "tts.text.done", data: { session_id: "session-1" } },
    ]);
    expect(chunks).toEqual([firstChunk, secondChunk]);
    expect(subtitles[0]).toMatchObject({ requestId: "sentence-1", text: "你好。" });
    expect(await readFile(results[0]!.artifact.path)).toEqual(completeAudio);
    expect(results[0]!.artifact.requestId).toBe("ws-event-1");
    expect(JSON.stringify(results)).not.toContain("tts-stream-secret");
  });

  it("drains a queued WebSocket audio.done before accepting an immediate close", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let callbackStarted = false;
    const factory: TtsWebSocketFactory = () => {
      const socket = new MockWebSocket((event, socket) => {
        if (event["type"] === "tts.create") {
          socket.emit({ type: "tts.response.created", data: { session_id: "session-1" } });
        } else if (event["type"] === "tts.text.delta") {
          socket.emit({ type: "tts.response.audio.delta", data: { session_id: "session-1", status: "finished", audio: firstChunk.toString("base64") } });
        } else if (event["type"] === "tts.text.done") {
          socket.emit({ type: "tts.response.audio.done", data: { session_id: "session-1", audio: firstChunk.toString("base64") } });
          socket.close();
        }
      });
      queueMicrotask(() => socket.emit({ type: "tts.connection.done", data: { session_id: "session-1" } }));
      return socket;
    };
    const studio = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "tts-stream-secret" },
      fetchImpl: vi.fn<typeof fetch>(),
      webSocketFactory: factory,
    });
    await studio.initialize();
    await studio.updateSettings({ base_url: "https://api.stepfun.com/step_plan/v1", output_dir: path.join(root, "artifacts") });

    const pending = studio.synthesize({ text: "竞态", stream_format: "sse", stream_transport: "websocket" }, undefined, {
      onAudio: async () => {
        callbackStarted = true;
        await gate;
      },
    });
    await vi.waitFor(() => expect(callbackStarted).toBe(true));
    release?.();
    const results = await pending;

    expect(await readFile(results[0]!.artifact.path)).toEqual(firstChunk);
  });

  it("maps WebSocket handshake HTTP errors instead of treating them as network failures", async () => {
    const factory: TtsWebSocketFactory = () => {
      const socket = new MockWebSocket(() => undefined);
      queueMicrotask(() => socket.unexpected(401, JSON.stringify({ error: { type: "invalid_api_key" } })));
      return socket;
    };
    const studio = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "tts-stream-secret" },
      fetchImpl: vi.fn<typeof fetch>(),
      webSocketFactory: factory,
    });
    await studio.initialize();
    await studio.updateSettings({ base_url: "https://api.stepfun.com/step_plan/v1", output_dir: path.join(root, "artifacts") });

    await expect(studio.synthesize({ text: "鉴权", stream_format: "sse", stream_transport: "websocket" })).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
      status: 401,
      retryable: false,
    });
  });
});
