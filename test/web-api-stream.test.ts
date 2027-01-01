import { afterEach, describe, expect, it, vi } from "vitest";
import { streamTts, type TtsStreamEvent } from "../web/src/api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("WebUI TTS stream client", () => {
  it("parses incremental events and returns the completion payload", async () => {
    const events: TtsStreamEvent[] = [];
    vi.stubGlobal("fetch", vi.fn(async () => new Response([
      'data: {"type":"audio","candidate_index":0,"sequence":1,"audio":"YQ=="}\n\n',
      'data: {"type":"complete","artifacts":[],"warnings":[]}\n\n',
    ].join(""), { status: 200, headers: { "content-type": "text/event-stream" } })));

    const result = await streamTts({ text: "测试", stream_format: "sse" }, (event) => { events.push(event); });

    expect(events.map((event) => event.type)).toEqual(["audio", "complete"]);
    expect(result).toMatchObject({ model: "stepaudio-3-tts", artifacts: [], warnings: [] });
  });

  it("preserves structured error details for non-2xx responses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      error: {
        code: "AUTH_EXPIRED",
        message: "登录态已过期",
        reason: "upstream HTTP 401",
        possible_causes: ["登录态过期"],
        solutions: ["重载会话"],
        request_id: "req-401",
        retryable: false,
      },
    }), { status: 401, headers: { "content-type": "application/json" } })));

    await expect(streamTts({ text: "测试" }, () => undefined)).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
      status: 401,
      reason: "upstream HTTP 401",
      possibleCauses: ["登录态过期"],
      solutions: ["重载会话"],
      requestId: "req-401",
      retryable: false,
    });
  });
});
